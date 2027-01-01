#!/usr/bin/env bash
# Moves the I/O of the rig host by hand, to test the wiring (test-rig/01 §3).
#
#   ./io.sh relay <name> on|off    MC.01.RO.01-.08, IE.01.RO.01-.08, IE.05.RO.01-.08
#   ./io.sh inputs                 MC.01.DI.01-.12, live, until Ctrl+C
#   ./io.sh analog-in              volts at MC.01.AI.01 and .02, not calibrated
#   ./io.sh analog-out <0-10>      volts at MC.01.AO.01
#   ./io.sh reset                  all relays off, MC.01.AO.01 at 0
set -euo pipefail

ROOT=${RIG_ROOT:-}                         # only for tests: a folder that stands in for /
INPUTS=(4 17 27 23 22 24 11 7 8 9 25 10)   # I01 … I12
DIVIDER=5.517                              # voltage divider before the ADC
PERIOD=2500000                             # ns, 400 Hz

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
# A stub. 70, so that it does not pass for a refusal, which is 1.
todo() { printf 'NotImplemented: %s\n' "$*" >&2; exit 70; }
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
  for d in "$ROOT"/sys/bus/iio/devices/iio:device*; do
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
  local p=$ROOT/sys/class/pwm/pwmchip0 duty
  [[ ${1:-} =~ ^[0-9]+([.][0-9]+)?$ ]] || die 'volts, 0-10'
  duty=$(awk -v v="$1" -v p="$PERIOD" 'BEGIN {if (v > 10) exit 1; printf "%d", v / 10 * p}') || die 'volts, 0-10'
  if [ ! -d "$p/pwm0" ]; then echo 0 > "$p/export"; sleep 0.5; fi
  [ "$(cat "$p/pwm0/period")" = "$PERIOD" ] || echo "$PERIOD" > "$p/pwm0/period"
  echo "$duty" > "$p/pwm0/duty_cycle"
  echo 1 > "$p/pwm0/enable"
}

case "${1:-}" in
  relay | inputs | analog-in | analog-out | reset) todo "$1" ;;
  *) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
