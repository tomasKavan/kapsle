#!/usr/bin/env bash
# Moves the I/O of the rig host by hand, to test the wiring (test-rig/01 §3).
#
#   ./io.sh relay <1-8> on|off     RO1-RO4 cut something when on: DUT, xS51, sensor B, DALI supply
#   ./io.sh inputs                 I01-I12, live, until Ctrl+C
#   ./io.sh analog-in              volts at AI1 and AI2, not calibrated
#   ./io.sh analog-out <0-10>      volts at AO
#   ./io.sh reset                  all relays off, AO 0
set -euo pipefail

INPUTS=(4 17 27 23 22 24 11 7 8 9 25 10)   # I01 … I12
DIVIDER=5.517                              # voltage divider before the ADC
PERIOD=2500000                             # ns, 400 Hz

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
chip() { gpiodetect | awk -v l="[$1]" '$2 == l {print $1; exit}'; }

relay() {
  local c; c=$(chip mcp23008)
  [ -n "$c" ] || die 'relay chip not found'
  [[ ${1:-} =~ ^[1-8]$ ]] || die 'relay 1-8'
  case "${2:-}" in on) v=1 ;; off) v=0 ;; *) die 'on or off' ;; esac
  gpioset -c "$c" -t0 "$((8 - $1))=$v"     # relay 1 is GP7, relay 8 is GP0
}

inputs() {
  local c; c=$(chip pinctrl-bcm2711)
  [ -n "$c" ] || die 'GPIO chip not found'
  echo 'I01 I02 I03 I04 I05 I06 I07 I08 I09 I10 I11 I12'
  while true; do
    # The optocoupler pulls the pin low, so a lit input reads 1 here.
    gpioget -c "$c" --bias=pull-up --active-low --numeric "${INPUTS[@]}" | sed 's/ /   /g; s/^/ /' | tr '\n' '\r'
    sleep 0.2
  done
}

analog_in() {
  local d f
  for d in /sys/bus/iio/devices/iio:device*; do
    [ "$(cat "$d/name")" = mcp3422 ] || continue
    for f in 0 1; do
      awk -v n="$((f + 1))" -v r="$(cat "$d/in_voltage${f}_raw")" -v s="$(cat "$d/in_voltage${f}_scale")" -v k="$DIVIDER" \
        'BEGIN {printf "ADC channel %d: %.3f V\n", n, r * s * k}'
    done
    return
  done
  die 'analog chip not found'
}

analog_out() {
  local p=/sys/class/pwm/pwmchip0 duty
  [[ ${1:-} =~ ^[0-9]+([.][0-9]+)?$ ]] || die 'volts, 0-10'
  duty=$(awk -v v="$1" -v p="$PERIOD" 'BEGIN {if (v > 10) exit 1; printf "%d", v / 10 * p}') || die 'volts, 0-10'
  if [ ! -d "$p/pwm0" ]; then echo 0 > "$p/export"; sleep 0.5; fi
  [ "$(cat "$p/pwm0/period")" = "$PERIOD" ] || echo "$PERIOD" > "$p/pwm0/period"
  echo "$duty" > "$p/pwm0/duty_cycle"
  echo 1 > "$p/pwm0/enable"
}

case "${1:-}" in
  relay) relay "${2:-}" "${3:-}" ;;
  inputs) inputs ;;
  analog-in) analog_in ;;
  analog-out) analog_out "${2:-}" ;;
  reset) for n in 1 2 3 4 5 6 7 8; do relay "$n" off; done; analog_out 0 ;;
  *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
