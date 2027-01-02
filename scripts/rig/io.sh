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
INPUTS=(4 17 27 23 22 24 11 7 8 9 25 10)   # GPIO of MC.01.DI.01 … .12 (test-rig/02 §2)
ANALOG_CHIP=1-0068                         # MCP3422; its driver names it by bus and address
DIVIDER=5.517                              # voltage divider before the ADC
PERIOD=2500000                             # ns, 400 Hz

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# Prints the gpiochip of a component. All relay chips have the same label, so the I2C address decides.
relay_chip() {
  local address d
  case "$1" in MC.01) address=20 ;; IE.01) address=21 ;; IE.05) address=25 ;; esac
  for d in "$ROOT/sys/bus/i2c/devices/1-00$address"/gpiochip*; do
    [ -d "$d" ] || die "the relay chip of $1 (0x$address) does not answer"
    echo "${d##*/}"
    return
  done
}

relay() {
  local c component number value
  [[ ${1:-} =~ ^(MC\.01|IE\.01|IE\.05)\.RO\.0([1-8])$ ]] ||
    die 'relay: MC.01.RO.01-.08, IE.01.RO.01-.08 or IE.05.RO.01-.08'
  component=${BASH_REMATCH[1]} number=${BASH_REMATCH[2]}
  case "${2:-}" in on) value=1 ;; off) value=0 ;; *) die 'on or off' ;; esac
  c=$(relay_chip "$component")
  gpioset -c "$c" -t0 "$((8 - number))=$value"     # relay 1 is GP7, relay 8 is GP0
}

inputs() {
  local c i line values up=''
  c=$(gpiodetect | awk '$2 == "[pinctrl-bcm2711]" {print $1}')
  [ -n "$c" ] || die 'GPIO chip not found'
  while true; do
    # The optocoupler pulls the pin low, so a lit input reads 1 here.
    line=$(gpioget -c "$c" --bias=pull-up --active-low --numeric "${INPUTS[@]}")
    read -ra values <<< "$line"
    printf '%s' "$up"
    for i in "${!values[@]}"; do printf 'MC.01.DI.%02d %s\n' "$((i + 1))" "${values[i]}"; done
    up=$'\033['${#values[@]}A     # back to the first line
    sleep 0.2
  done
}

analog_in() {
  local d f
  for d in "$ROOT"/sys/bus/iio/devices/iio:device*; do
    [ "$(cat "$d/name")" = "$ANALOG_CHIP" ] || continue
    for f in 0 1; do
      awk -v n="$((f + 1))" -v r="$(cat "$d/in_voltage${f}_raw")" -v s="$(cat "$d/in_voltage${f}_scale")" -v k="$DIVIDER" \
        'BEGIN {printf "MC.01.AI.%02d: %.3f V\n", n, r * s * k}'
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
  echo "MC.01.AO.01: $1 V"
}

# A chip that does not answer must not keep the other parts on.
reset() {
  local c component failed=0
  for component in MC.01 IE.01 IE.05; do
    if c=$(relay_chip "$component") && gpioset -c "$c" -t0 0=0 1=0 2=0 3=0 4=0 5=0 6=0 7=0; then
      echo "$component.RO.01-.08: off"
    else
      failed=1
    fi
  done
  analog_out 0
  return "$failed"
}

case "${1:-}" in
  relay) relay "${@:2}" ;;
  inputs) inputs ;;
  analog-in) analog_in ;;
  analog-out) analog_out "${@:2}" ;;
  reset) reset ;;
  *) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
