#!/usr/bin/env bash
# Sets up the rig host: Raspberry Pi 4 + Unipi 1.1 (docs/dev/design/test-rig/01-Hardware.md §3).
#
#   sudo ./setup-host.sh setup <net>    everything but the runner, then reboot. <net>: first three
#                                       numbers of an own private /24 that your LAN does not use.
#                                       Prints the setup-dut.sh line of each DUT
#   sudo ./setup-host.sh check          what works, what does not: Host, MC.02, MC.03
#   sudo ./setup-host.sh runner         registers the GitHub runner; asks for the token
#
# Safe to run again.
set -euo pipefail

ROOT=${RIG_ROOT:-}     # only for tests: a folder that stands in for /
RIG_USER=rig
WORK=$ROOT/srv/rig
CONF=$ROOT/etc/kapsle-rig
RUNNER_DIR=$ROOT/opt/actions-runner
RUNNER_REPO=${RUNNER_REPO:-https://github.com/tomasKavan/kapsle-rig}
BOOT_CONFIG=$ROOT/boot/firmware/config.txt

say() { printf '\n== %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# The first three numbers of a private /24. The same function is in setup-dut.sh, which is copied
# to the DUT alone.
private_net() {
  [[ $1 =~ ^(10|172|192)\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$ ]] || return 1
  local a=${BASH_REMATCH[1]} b=${BASH_REMATCH[2]} c=${BASH_REMATCH[3]}
  ((b <= 255 && c <= 255)) || return 1
  case "$a" in 172) ((b >= 16 && b <= 31)) ;; 192) ((b == 168)) ;; esac
}

ip_number() {
  local a b c d
  IFS=. read -r a b c d <<< "$1"
  echo "$(((a << 24) + (b << 16) + (c << 8) + d))"
}

# Is there a route, not over the adapter of the rig, that shares addresses with <net>.0/24?
# A LAN may be wider than a /24.
net_in_use() { # net_in_use <net> <adapter>
  local routes to rest bits shift
  routes=$(ip -4 route show)
  while read -r to rest; do
    [[ $to =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+(/[0-9]+)?$ && " $rest " != *" dev $2 "* ]] || continue
    bits=24
    if [[ $to == */* ]] && ((${to#*/} < 24)); then bits=${to#*/}; fi
    shift=$((32 - bits))
    (($(ip_number "${to%/*}") >> shift != $(ip_number "$1.0") >> shift)) || return 0
  done <<< "$routes"
  return 1
}

require_host() {
  [ "$(id -u)" = 0 ] || die 'run with sudo'
  # shellcheck source=/dev/null
  . "$ROOT/etc/os-release"
  [ "${VERSION_CODENAME:-}" = trixie ] || die "needs Raspberry Pi OS based on Debian 13 (trixie), found ${VERSION_CODENAME:-?}"
  [ "$(dpkg --print-architecture)" = arm64 ] || die 'needs the 64-bit OS'
  grep -q 'Raspberry Pi 4' "$ROOT/proc/device-tree/model" || die 'not a Raspberry Pi 4'
}

# The network port that hangs on USB. The built-in one of a Pi 4 does not.
usb_nic() {
  local n found=()
  for n in "$ROOT"/sys/class/net/*; do
    [ -e "$n/device" ] || continue
    [ -d "$n/wireless" ] && continue
    case "$(readlink -f "$n/device")" in */usb[0-9]*/*) found+=("${n##*/}") ;; esac
  done
  [ "${#found[@]}" = 1 ] || die "expected one USB-Ethernet adapter, found ${#found[@]}: ${found[*]:-none}"
  echo "${found[0]}"
}

# ---------------------------------------------------------------- setup

packages() {
  say 'Packages'
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y ca-certificates curl jq git gpiod i2c-tools nftables libicu76
  install -d -m 0755 "$ROOT/etc/apt/keyrings"
  curl -fsSL https://deb.nodesource.com/gpgkey/nsolid.gpg.key -o "$ROOT/etc/apt/keyrings/nodesource.asc"
  echo 'deb [signed-by=/etc/apt/keyrings/nodesource.asc] https://deb.nodesource.com/node_24.x nodistro main' \
    > "$ROOT/etc/apt/sources.list.d/nodesource.list"
  apt-get update
  apt-get install -y nodejs
  [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || die "nodejs is $(node -v), needs 24"
}

user_and_folders() {
  say 'User and folders'
  id "$RIG_USER" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$RIG_USER"
  usermod -aG gpio,i2c "$RIG_USER"
  install -d -m 0755 "$WORK"
  if blkid -L rigwork >/dev/null; then
    grep -q "LABEL=rigwork" "$ROOT/etc/fstab" || echo "LABEL=rigwork $WORK ext4 noatime,nofail 0 2" >> "$ROOT/etc/fstab"
    systemctl daemon-reload
    mountpoint -q "$WORK" || mount "$WORK"
  else
    echo "No partition labelled rigwork: $WORK stays on the SD card."
  fi
  chown "$RIG_USER:$RIG_USER" "$WORK"
  install -d -m 0750 -o root -g "$RIG_USER" "$CONF"
}

boot_config() {
  say 'Unipi 1.1 chips'
  [ -e "$BOOT_CONFIG.before-rig" ] || cp "$BOOT_CONFIG" "$BOOT_CONFIG.before-rig"
  sed -i '/^# BEGIN rig$/,/^# END rig$/d' "$BOOT_CONFIG"
  # Relay chips: MC.01 0x20, IE.01 0x21, IE.05 0x25.
  # noints: a relay chip would otherwise take GPIO 4, which is MC.01.DI.01.
  # SPI off: MC.01.DI.07-.12 use its pins. Audio off: it shares the PWM of the analog output.
  cat >> "$BOOT_CONFIG" <<'EOF'
# BEGIN rig
[all]
dtparam=i2c_arm=on
dtparam=spi=off
dtparam=audio=off
dtoverlay=mcp23017,mcp23008,addr=0x20,noints
dtoverlay=mcp23017,mcp23008,addr=0x21,noints
dtoverlay=mcp23017,mcp23008,addr=0x25,noints
dtoverlay=mcp342x,mcp3422
dtoverlay=pwm,pin=18,func=2
# END rig
EOF
  if grep -qE '^dtoverlay=w1-gpio' "$BOOT_CONFIG"; then
    die "remove the w1-gpio overlay from $BOOT_CONFIG: it takes the pin of MC.01.DI.01"
  fi
}

network() {
  local net=$1 nic=$2 mac
  say "Network rig0: host $net.1, MC.02 $net.2, MC.03 $net.3"
  mac=$(cat "$ROOT/sys/class/net/$nic/address")

  printf '[Match]\nMACAddress=%s\n\n[Link]\nName=rig0\n' "$mac" > "$ROOT/etc/systemd/network/10-rig0.link"
  if command -v update-initramfs >/dev/null; then update-initramfs -u; fi

  nmcli connection delete rig0 2>/dev/null || true
  nmcli connection add type ethernet con-name rig0 ifname rig0 \
    ipv4.method manual ipv4.addresses "$net.1/24" ipv4.never-default yes \
    ipv6.method disabled connection.autoconnect yes

  echo 'net.ipv4.ip_forward = 1' > "$ROOT/etc/sysctl.d/90-rig.conf"
  [ -e "$ROOT/etc/nftables.conf.before-rig" ] || cp "$ROOT/etc/nftables.conf" "$ROOT/etc/nftables.conf.before-rig"
  firewall "$net" > "$ROOT/etc/nftables.conf"
  nft -c -f "$ROOT/etc/nftables.conf"
  systemctl enable nftables

  printf 'RIG_NET=%s\n' "$net" > "$CONF/net"
}

# A DUT runs code under test: internet yes, LAN and host no.
firewall() {
  cat <<EOF
#!/usr/sbin/nft -f
flush ruleset

table inet rig {
  chain input {
    type filter hook input priority filter; policy accept;
    iifname "rig0" ct state established,related accept
    iifname "rig0" drop
  }
  chain forward {
    type filter hook forward priority filter; policy drop;
    iifname "rig0" ip daddr { 10.0.0.0/8, 100.64.0.0/10, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16 } drop
    iifname "rig0" oifname != "rig0" meta nfproto ipv4 accept
    oifname "rig0" ct state established,related accept
  }
  chain postrouting {
    type nat hook postrouting priority srcnat; policy accept;
    ip saddr $1.0/24 oifname != "rig0" masquerade
  }
}
EOF
}

ssh_key() {
  local net=$1 home
  say 'SSH key for the DUTs'
  home=$(getent passwd "$RIG_USER" | cut -d: -f6)
  install -d -m 0700 -o "$RIG_USER" -g "$RIG_USER" "$home/.ssh"
  [ -f "$home/.ssh/id_ed25519" ] ||
    sudo -u "$RIG_USER" ssh-keygen -q -t ed25519 -N '' -C rig-host -f "$home/.ssh/id_ed25519"
  printf 'Host %s.2 %s.3\n  User root\n  StrictHostKeyChecking accept-new\n  ConnectTimeout 5\n' "$net" "$net" > "$home/.ssh/config"
  chown "$RIG_USER:$RIG_USER" "$home/.ssh/config"
  cp "$home/.ssh/id_ed25519.pub" "$CONF/dut-key.pub"
}

setup() {
  local net=${1:-} nic key name
  private_net "$net" || die 'usage: setup <net>, the first three numbers of a private /24'
  nic=$(usb_nic)
  if net_in_use "$net" "$nic"; then die "$net.0/24 is already in use on this host"; fi
  packages
  user_and_folders
  boot_config
  network "$net" "$nic"
  ssh_key "$net"
  say 'Done. On each DUT, its line:'
  key=$(cat "$CONF/dut-key.pub")
  for name in MC.02 MC.03; do echo "  sudo ./setup-dut.sh $name $net '$key'"; done
  echo
  echo 'Now: sudo reboot, then: sudo ./setup-host.sh check'
}

# ---------------------------------------------------------------- check

FAILED=0
ok() { # ok <text> <command…>
  local text=$1; shift
  if "$@" >/dev/null 2>&1; then printf '  ok    %s\n' "$text"; else printf '  FAIL  %s\n' "$text"; FAILED=1; fi
}
# The SSD is optional. Once set up, it must be mounted: otherwise runs fill the SD card unnoticed.
work_folder() {
  if grep -q '^LABEL=rigwork' "$ROOT/etc/fstab"; then
    ok 'work folder is on the SSD' mountpoint -q "$WORK"
  else
    printf '  note  %s\n' 'work folder is on the SD card, no SSD set up'
  fi
}
dut() { sudo -u "$RIG_USER" ssh -o BatchMode=yes "$@"; } # dut <address> <command>
# The driver adds the gpiochip only when the chip answers.
relay_chip() { compgen -G "$ROOT/sys/bus/i2c/devices/1-00$1/gpiochip*"; }
# The driver of the MCP3422 names it by bus and address.
iio_has() { grep -qx "$1" "$ROOT"/sys/bus/iio/devices/iio:device*/name; }
two_sensors() { [ "$(dut "$1" owdir | grep -cE '^/28\.')" -ge 2 ]; }
node_24() { [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ]; }

check() {
  local net gw
  # shellcheck source=/dev/null
  . "$CONF/net"; net=$RIG_NET
  gw=$(ip -4 route show default | awk '{print $3; exit}')

  say 'Host'
  ok 'relay chip of MC.01 (0x20)' relay_chip 20
  ok 'relay chip of IE.01 (0x21)' relay_chip 21
  ok 'relay chip of IE.05 (0x25)' relay_chip 25
  ok 'analog inputs (MCP3422)' iio_has 1-0068
  ok 'analog output (PWM)' test -d "$ROOT/sys/class/pwm/pwmchip0"
  ok "rig0 has $net.1" bash -c "ip -4 addr show rig0 | grep -q '$net\\.1/24'"
  ok 'firewall loaded' nft list table inet rig
  ok 'routing on' grep -qx 1 "$ROOT/proc/sys/net/ipv4/ip_forward"
  ok 'node 24 or newer' node_24
  work_folder
  ok 'runner service' bash -c 'systemctl is-active --quiet "actions.runner.*"'

  check_dut MC.02 "$net.2" "$net.1" "$gw"
  ok 'owserver sees two DS18B20' two_sensors "$net.2"
  ok 'mbpoll is installed' dut "$net.2" 'command -v mbpoll'
  check_dut MC.03 "$net.3" "$net.1" "$gw"
  exit "$FAILED"
}

check_dut() { # check_dut <name> <address> <host> <gateway of the LAN>
  local to=$2
  say "$1"
  ok 'answers over SSH' dut "$to" true
  ok 'reaches the internet' dut "$to" 'curl -fsS -m 10 -o /dev/null https://deb.debian.org'
  # The "!" runs on the DUT: without SSH these must fail, not pass.
  ok 'does not reach the LAN' dut "$to" "! ping -c1 -W2 $4"
  ok 'does not reach the host' dut "$to" "! ping -c1 -W2 $3"
  # shellcheck disable=SC2016
  ok 'node 24 or newer' dut "$to" 'test "$(node -p "process.versions.node.split(\".\")[0]")" -ge 24'
  ok 'evok is not installed' dut "$to" '! dpkg -s evok'
  ok 'Modbus TCP server of the board, port 502' dut "$to" 'ss -ltn | grep -q ":502 "'
}

# ---------------------------------------------------------------- runner

runner() {
  local token asset url digest
  [ -f "$RUNNER_DIR/.runner" ] && die "already registered in $RUNNER_DIR"
  echo "Token: $RUNNER_REPO → Settings → Actions → Runners → New self-hosted runner"
  read -rsp 'Token: ' token; echo
  [ -n "$token" ] || die 'no token'

  say 'Download'
  asset=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest |
    jq -c '[.assets[] | select(.name | test("^actions-runner-linux-arm64-[0-9.]+\\.tar\\.gz$"))][0]')
  url=$(jq -r .browser_download_url <<< "$asset")
  digest=$(jq -r '.digest // ""' <<< "$asset")
  install -d -o "$RIG_USER" -g "$RIG_USER" "$RUNNER_DIR"
  curl -fL "$url" -o "$ROOT/tmp/runner.tar.gz"
  [[ $digest == sha256:* ]] || die 'the release has no checksum'
  echo "${digest#sha256:}  $ROOT/tmp/runner.tar.gz" | sha256sum -c -
  tar -xzf "$ROOT/tmp/runner.tar.gz" -C "$RUNNER_DIR"
  rm "$ROOT/tmp/runner.tar.gz"
  chown -R "$RIG_USER:$RIG_USER" "$RUNNER_DIR"

  say 'Register'
  cd "$RUNNER_DIR"
  sudo -u "$RIG_USER" ./config.sh --unattended --replace --url "$RUNNER_REPO" --token "$token" \
    --name rig-host --labels rig --work "$WORK/work"
  ./svc.sh install "$RIG_USER"
  ./svc.sh start
}

require_host
case "${1:-}" in
  setup) setup "${2:-}" ;;
  check) check ;;
  runner) runner ;;
  *) die 'usage: setup <net> | check | runner' ;;
esac
