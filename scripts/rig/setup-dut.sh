#!/usr/bin/env bash
# Sets up the DUT: Patron M527 on a fresh Unipi Base OS 13
# (docs/dev/design/test-rig/01-Hardware.md §3).
#
#   sudo ./setup-dut.sh <net> '<public key of the host>'
#
# setup-host.sh prints this line. Run it while the DUT is still in your LAN. The static address is
# used after the next start: then the cable goes into the USB-Ethernet adapter of the host.
# Afterwards only the host can log in, as root, with its key. Safe to run again.
set -euo pipefail

DNS=(9.9.9.9 1.1.1.1)     # public: the DUT cannot reach a DNS server in the LAN

say() { printf '\n== %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

NET=${1:-}
KEY=${2:-}
[ "$(id -u)" = 0 ] || die 'run with sudo'
[[ $NET =~ ^(10|172|192)\.[0-9]{1,3}\.[0-9]{1,3}$ ]] || die 'first argument: first three numbers of the rig /24'
ssh-keygen -l -f /dev/stdin <<< "$KEY" >/dev/null 2>&1 || die 'second argument is not a public key'
[ -e /run/unipi-plc ] || [ -e /run/unipi ] || die 'this is not a Unipi controller'
# shellcheck source=/dev/null
. /etc/os-release
case "${VERSION_ID:-}" in 12|13) ;; *) die "needs Debian 12 or 13, found ${VERSION_ID:-?}" ;; esac

say 'Packages'
export DEBIAN_FRONTEND=noninteractive
apt-get update
if dpkg -s evok >/dev/null 2>&1; then apt-get purge -y evok; fi
apt-get install -y ca-certificates curl owserver ow-shell
install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://deb.nodesource.com/gpgkey/nsolid.gpg.key -o /etc/apt/keyrings/nodesource.asc
echo 'deb [signed-by=/etc/apt/keyrings/nodesource.asc] https://deb.nodesource.com/node_24.x nodistro main' \
  > /etc/apt/sources.list.d/nodesource.list
apt-get update
apt-get install -y nodejs
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || die "nodejs is $(node -v), needs 24"
# A run must not change under the test.
systemctl disable --now apt-daily.timer apt-daily-upgrade.timer 2>/dev/null || true

say '1-Wire'
# For the wiring test, before kapsle-unipi brings its own configuration (basics/01 §3.3.2).
compgen -G '/sys/bus/w1/devices/w1_bus_master*' >/dev/null || die 'the kernel has no 1-Wire master (driver ds2482)'
[ -e /etc/owfs.conf.before-rig ] || cp /etc/owfs.conf /etc/owfs.conf.before-rig
cat > /etc/owfs.conf <<'EOF'
! server: server = localhost:4304
server: port = localhost:4304
server: w1
EOF
systemctl enable owserver.service
systemctl restart owserver.service
sleep 3
echo "Sensors: $(owdir 2>/dev/null | grep -E '^/28\.' | tr '\n' ' ' || true)"

say 'SSH: root, with the key of the host only'
install -d -m 0700 /root/.ssh
echo "$KEY" > /root/.ssh/authorized_keys
chmod 0600 /root/.ssh/authorized_keys
printf 'PermitRootLogin prohibit-password\nPasswordAuthentication no\nKbdInteractiveAuthentication no\n' \
  > /etc/ssh/sshd_config.d/00-rig.conf
sshd -t

say "Static address $NET.2, from the next start"
NIC=$(ip -4 route show default | awk '{for (i=1;i<NF;i++) if ($i=="dev") {print $(i+1); exit}}')
[ -n "$NIC" ] || die 'no default route: is the DUT in the LAN?'
if systemctl is-active --quiet NetworkManager; then
  # Changed, not deleted: on a second run this profile carries the SSH session.
  nmcli connection show rig >/dev/null 2>&1 ||
    nmcli connection add type ethernet con-name rig ifname "$NIC" autoconnect no
  nmcli connection modify rig \
    ipv4.method manual ipv4.addresses "$NET.2/24" ipv4.gateway "$NET.1" ipv4.dns "${DNS[*]}" ipv6.method disabled
  # The old profiles stay, but do not start by themselves.
  nmcli -t -f UUID,TYPE connection show | awk -F: '$2 ~ /ethernet/ {print $1}' |
    while read -r uuid; do nmcli connection modify "$uuid" connection.autoconnect no; done
  nmcli connection modify rig connection.autoconnect yes connection.autoconnect-priority 100
elif systemctl is-active --quiet systemd-networkd; then
  printf '[Match]\nName=%s\n\n[Network]\nAddress=%s.2/24\nGateway=%s.1\nDNS=%s\nLinkLocalAddressing=no\nIPv6AcceptRA=no\n' \
    "$NIC" "$NET" "$NET" "${DNS[*]}" > /etc/systemd/network/00-rig.network
elif [ -f /etc/network/interfaces ]; then
  [ -e /etc/network/interfaces.before-rig ] || cp /etc/network/interfaces /etc/network/interfaces.before-rig
  if grep -rqsE "iface +$NIC" /etc/network/interfaces.d; then die "move the $NIC file out of /etc/network/interfaces.d first"; fi
  printf 'auto lo\niface lo inet loopback\n\nauto %s\niface %s inet static\n  address %s.2/24\n  gateway %s.1\n' \
    "$NIC" "$NIC" "$NET" "$NET" > /etc/network/interfaces
else
  die 'no known network service'
fi
if ! systemctl is-active --quiet systemd-resolved && ! systemctl is-active --quiet NetworkManager; then
  rm -f /etc/resolv.conf
  printf 'nameserver %s\n' "${DNS[@]}" > /etc/resolv.conf
fi

hostnamectl set-hostname rig-dut
grep -q rig-dut /etc/hosts || echo '127.0.1.1 rig-dut' >> /etc/hosts

say 'Done'
echo 'Now: sudo poweroff, move the cable to the USB-Ethernet adapter of the host, power on.'
echo 'Then on the host: sudo ./setup-host.sh check'
