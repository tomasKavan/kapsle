// Tests of `io.sh`, `setup-host.sh` and `setup-dut.sh` against test-rig/01 and /02.
//
// A script runs in a world of its own: RIG_ROOT is a temp folder with the files of the machine, and
// PATH holds only stand-ins and plain text tools. So nothing of the real machine is changed.
//
//   <world>/root       what the script sees as /
//   <world>/log        every call of a stand-in: name and arguments, separated by 0x1f
//   <world>/relays     <address>/<line> holds 0 or 1
//   <world>/duts       what a DUT answers over SSH

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

const NET = '10.99.7'; // an example, not the net of the rig
const LAN = '192.168.1';
const MAC = '02:00:00:00:00:07';

const CHIPS = [
  { component: 'MC.01', address: '0020' },
  { component: 'IE.01', address: '0021' },
  { component: 'IE.05', address: '0025' },
] as const;
/** Numbers of the gpiochips, in the order of CHIPS. Not in the order of the addresses. */
const NUMBERS = [4, 2, 3] as const;
/** test-rig/02 §2: GPIO of MC.01.DI.01 … .12 */
const INPUT_PINS = [4, 17, 27, 23, 22, 24, 11, 7, 8, 9, 25, 10] as const;

const two = (n: number): string => String(n).padStart(2, '0');
const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

const TMP = mkdtempSync(path.join(tmpdir(), 'rig-scripts-'));
after(() => {
  rmSync(TMP, { recursive: true, force: true });
});

// ---------------------------------------------------------------- stand-ins

function real(tool: string): string {
  const dir = ['/usr/bin', '/bin', '/usr/sbin', '/usr/local/bin'].find((d) =>
    existsSync(path.join(d, tool)),
  );
  assert.ok(dir, `the tests need ${tool}`);
  return path.join(dir, tool);
}

const TEXT_TOOLS =
  '[ awk basename bash cat chmod cmp column comm cp cut date diff dirname echo egrep env expr false find fold grep gzip head jq ln ls mkdir mktemp mv nl od paste printf readlink realpath rev rm rmdir sed seq sh sha256sum sort ssh-keygen stat tac tail tar tee test timeout touch tput tr true uniq wc xargs';

const AS_USER = String.raw`
while [ $# -gt 0 ]; do
  case "$1" in
    -u | --user) export STANDIN_USER=$2; shift 2 ;;
    --) shift; break ;;
    -*) shift ;;
    *) break ;;
  esac
done
exec "$@"`;

const APT = String.raw`
cmd=
for a in "$@"; do
  case "$a" in -*) continue ;; esac
  if [ -z "$cmd" ]; then cmd=$a; continue; fi
  case "$cmd" in
    install)
      echo "$a" >> "$STANDIN/installed"
      # The package brings this file.
      if [ "$a" = owserver ] && [ ! -e "$STANDIN/root/etc/owfs.conf" ]; then
        echo 'server: FAKE = DS18S20,DS2405' > "$STANDIN/root/etc/owfs.conf"
      fi ;;
    purge | remove) sed -i "/^$a$/d" "$STANDIN/installed" ;;
  esac
done`;

/** A chip is given as `gpiochip2`, `/dev/gpiochip2` or `2`. */
const FIND_CHIP = String.raw`
chip=$(basename "$chip")
case "$chip" in [0-9]*) chip=gpiochip$chip ;; esac
address=$(awk -v c="$chip" '$1 == c {print $4}' "$STANDIN/chips")
[ -n "$address" ] || { echo "stand-in: no chip $chip" >&2; exit 1; }`;

const HOST_COMMANDS: Readonly<Record<string, string>> = {
  'apt-get': APT,
  apt: APT,
  sudo: AS_USER,
  runuser: AS_USER,
  blkid: 'echo /dev/sda1',
  mountpoint: '[ ! -e "$STANDIN/unmounted" ]',
  curl: String.raw`
while [ $# -gt 0 ]; do
  if [ "$1" = -o ]; then echo stand-in > "$2"; fi
  shift
done`,
  dpkg: String.raw`
case "$1" in
  --print-architecture) echo arm64 ;;
  *) for a in "$@"; do :; done; grep -qx "$a" "$STANDIN/installed" ;;
esac`,
  'dpkg-query': 'for a in "$@"; do :; done; grep -qx "$a" "$STANDIN/installed"',
  getent: 'echo "$2:x:1001:1001::$STANDIN/root/home/$2:/bin/bash"',
  // One write, as the real one does into a pipe: a reader may stop at the first match.
  gpiodetect: String.raw`
out=$(while read -r chip label lines _; do echo "$chip [$label] ($lines lines)"; done < "$STANDIN/chips")
echo "$out"`,
  gpioget: String.raw`
chip= bias= low=0 numeric= lines=
while [ $# -gt 0 ]; do
  case "$1" in
    -c | --chip) chip=$2; shift ;;
    --chip=*) chip=$(echo "$1" | cut -d= -f2) ;;
    -b | --bias) bias=$2; shift ;;
    --bias=*) bias=$(echo "$1" | cut -d= -f2) ;;
    -l | --active-low) low=1 ;;
    --numeric) numeric=1 ;;
    -*) ;;
    *) lines="$lines $1" ;;
  esac
  shift
done
${FIND_CHIP}
[ "$address" = - ] || { echo 'stand-in: not the chip of the inputs' >&2; exit 1; }
out=
for l in $lines; do
  # A lit optocoupler pulls the pin low. Without a pull-up the pin is never high.
  level=0
  if [ "$bias" = pull-up ] && ! grep -qx "$l" "$STANDIN/lit"; then level=1; fi
  value=$((level ^ low))
  if [ -z "$numeric" ]; then
    if [ "$value" = 1 ]; then value="\"$l\"=active"; else value="\"$l\"=inactive"; fi
  fi
  out="$out $value"
done
echo $out`,
  gpioset: String.raw`
chip= returns= lines=
while [ $# -gt 0 ]; do
  case "$1" in
    -c | --chip) chip=$2; shift ;;
    --chip=*) chip=$(echo "$1" | cut -d= -f2) ;;
    -t0 | --toggle=0 | -z | --daemonize) returns=1 ;;
    -t | --toggle) returns=1; shift ;;
    -b | -d | -p | -C) shift ;;
    -*) ;;
    *) lines="$lines $1" ;;
  esac
  shift
done
${FIND_CHIP}
[ -n "$returns" ] || { echo 'stand-in: gpioset 2 would not return' >&2; exit 1; }
for l in $lines; do
  line=$STANDIN/relays/$address/$(echo "$l" | cut -d= -f1)
  [ -e "$line" ] || { echo "stand-in: no line $l" >&2; exit 1; }
  case "$(echo "$l" | cut -d= -f2)" in
    1 | on | active | true) echo 1 > "$line" ;;
    0 | off | inactive | false) echo 0 > "$line" ;;
    *) exit 1 ;;
  esac
done`,
  id: String.raw`
case "$1" in
  -u) if [ -n "$2" ]; then echo 1001; else echo 0; fi ;;
  -un) echo root ;;
  *) echo 'uid=1001(rig)' ;;
esac`,
  // Only root may give a file away.
  install: String.raw`
n=$#
while [ "$n" -gt 0 ]; do
  case "$1" in
    -o | -g) shift 2; n=$((n - 2)) ;;
    *) set -- "$@" "$1"; shift; n=$((n - 1)) ;;
  esac
done
exec ${real('install')} "$@"`,
  ip: String.raw`
case " $* " in
  *" route "*" default "*) grep '^default' "$STANDIN/routes" ;;
  *" route "*) cat "$STANDIN/routes" ;;
  *" addr "* | *" address "* | *" a "*) cat "$STANDIN/addresses" ;;
esac`,
  nmcli: String.raw`
name= last=
for a in "$@"; do
  if [ "$last" = con-name ]; then name=$a; fi
  last=$a
done
case " $* " in
  *" add "*) touch "$STANDIN/nm/$name" ;;
  *" delete "*) rm "$STANDIN/nm/$last" 2>/dev/null || exit 10 ;;
  *" show "*)
    case "$last" in
      show | -*) echo '00000000-0000-4000-8000-000000000001:802-3-ethernet' ;;
      *) [ -e "$STANDIN/nm/$last" ] || exit 10 ;;
    esac ;;
esac`,
  owdir: String.raw`printf '/28.000000000001\n/28.000000000002\n/bus.0\n'`,
  // Takes the part of the kernel, which makes the folder after a write to `export`.
  sleep: String.raw`
pwm=$STANDIN/root/sys/class/pwm/pwmchip0
if [ -s "$pwm/export" ] && [ ! -d "$pwm/pwm0" ]; then
  mkdir "$pwm/pwm0"
  for f in period duty_cycle enable; do echo 0 > "$pwm/pwm0/$f"; done
fi
if [ -e "$STANDIN/stop-at-sleep" ]; then kill -TERM "$PPID"; fi`,
  // The real ssh reads the configuration; the DUT behind it is a folder.
  ssh: String.raw`
fail() { echo "stand-in: ssh: $*" >&2; exit 255; }
[ "$STANDIN_USER" = rig ] || fail 'only the user rig has the key'
config=$(${real('ssh')} -F "$STANDIN/root/home/rig/.ssh/config" -G "$@") || fail 'bad configuration'
get() { echo "$config" | awk -v k="$1" '$1 == k {print $2; exit}'; }
[ "$(get user)" = root ] || fail 'the key is for root'
case "$(get stricthostkeychecking)" in ask | true | yes) fail 'unknown host key' ;; esac
case "$(get hostname)" in
  ${NET}.2) export STANDIN_DUT=$STANDIN/duts/MC.02 ;;
  ${NET}.3) export STANDIN_DUT=$STANDIN/duts/MC.03 ;;
  *) fail "no host $(get hostname)" ;;
esac
[ -e "$STANDIN_DUT/answers" ] || fail 'timeout'
while [ $# -gt 0 ]; do
  case "$1" in
    -[oFiplE]) shift 2 ;;
    -*) shift ;;
    *) break ;;
  esac
done
shift
PATH=$STANDIN_DUT/bin:${path.join(TMP, 'bin-dut')} exec bash -c "$*"`,
  systemctl: String.raw`
for a in "$@"; do :; done
case "$1" in
  is-active)
    case "$a" in actions.runner*) exit 0 ;; esac
    grep -qx "$(basename "$a" .service)" "$STANDIN/active" || exit 3 ;;
  list-units) echo 'actions.runner.rig.service loaded active running' ;;
esac`,
};

/** Commands that only have to succeed. */
const SILENT =
  'chgrp chown clear groupadd hostnamectl loginctl modprobe mount nft ping poweroff reboot sshd sync sysctl udevadm update-initramfs useradd usermod';

const DUT_COMMANDS: Readonly<Record<string, string>> = {
  curl: '',
  dpkg: 'for a in "$@"; do :; done; grep -qx "$a" "$STANDIN_DUT/installed"',
  'dpkg-query': 'for a in "$@"; do :; done; grep -qx "$a" "$STANDIN_DUT/installed"',
  // Neither the LAN nor the host answers a DUT (test-rig/01 §2.5).
  ping: 'exit 1',
  ss: String.raw`printf 'LISTEN 0 5 0.0.0.0:502 0.0.0.0:* \n'`,
  systemctl: '',
};

function writeCommand(dir: string, name: string, body: string): void {
  const log = String.raw`(IFS=$'\x1f'; printf '%s\n' "${name}"$'\x1f'"$*") >> "$STANDIN/log"`;
  writeFileSync(path.join(dir, name), `#!/bin/bash\n${log}\n${body}\n`);
  chmodSync(path.join(dir, name), 0o755);
}

function writeBin(dir: string, commands: Readonly<Record<string, string>>): void {
  mkdirSync(dir);
  for (const tool of TEXT_TOOLS.split(' ')) {
    if (existsSync(path.join('/usr/bin', tool))) {
      symlinkSync(path.join('/usr/bin', tool), path.join(dir, tool));
    }
  }
  symlinkSync(process.execPath, path.join(dir, 'node'));
  for (const [name, body] of Object.entries(commands)) writeCommand(dir, name, body);
}

writeBin(path.join(TMP, 'bin'), {
  ...Object.fromEntries(SILENT.split(' ').map((name) => [name, ''])),
  ...HOST_COMMANDS,
});
writeBin(path.join(TMP, 'bin-dut'), DUT_COMMANDS);

// ---------------------------------------------------------------- worlds

interface Result {
  readonly status: number | null;
  readonly stdout: string;
  /** For the message of a failed assertion. */
  readonly all: string;
}

class World {
  readonly dir: string = mkdtempSync(path.join(TMP, 'world-'));

  constructor() {
    for (const d of ['root/tmp', 'root/root', 'root/home/rig', 'nm', 'relays', 'duts']) {
      mkdirSync(path.join(this.dir, d), { recursive: true });
    }
    for (const f of ['log', 'installed', 'active', 'lit', 'chips', 'addresses']) this.state(f, '');
    this.state('routes', `default via ${LAN}.1 dev eth0 proto dhcp\n${LAN}.0/24 dev eth0\n`);
  }

  state(file: string, content: string): void {
    writeFileSync(path.join(this.dir, file), content);
  }

  at(file: string): string {
    return path.join(this.dir, 'root', file);
  }

  write(file: string, content: string): void {
    mkdirSync(path.dirname(this.at(file)), { recursive: true });
    writeFileSync(this.at(file), content);
  }

  read(file: string): string {
    return readFileSync(this.at(file), 'utf8');
  }

  folder(file: string): void {
    mkdirSync(this.at(file), { recursive: true });
  }

  link(file: string, target: string): void {
    mkdirSync(path.dirname(this.at(file)), { recursive: true });
    symlinkSync(target, this.at(file));
  }

  run(script: string, args: readonly string[], input = '', timeout = 20_000): Result {
    const r = spawnSync(real('bash'), [path.join(import.meta.dirname, script), ...args], {
      cwd: this.at('tmp'),
      encoding: 'utf8',
      env: {
        HOME: this.at('root'),
        LC_ALL: 'C',
        PATH: path.join(TMP, 'bin'),
        RIG_ROOT: path.join(this.dir, 'root'),
        STANDIN: this.dir,
        STANDIN_USER: 'root',
        TERM: 'dumb',
      },
      input,
      timeout,
    });
    const end = `exit ${String(r.status)} ${r.signal ?? ''} ${r.error?.message ?? ''}`;
    return { status: r.status, stdout: r.stdout, all: `${r.stdout}\n${r.stderr}\n${end}` };
  }

  /** Calls of the stand-ins: `['nmcli', 'connection', 'add', …]`. */
  calls(): string[][] {
    return readFileSync(path.join(this.dir, 'log'), 'utf8')
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => l.split('\x1f'));
  }

  /** Calls that change the machine in a way `files()` does not show. */
  changes(): string[][] {
    const always = ['apt', 'apt-get', 'hostnamectl', 'mount', 'useradd', 'usermod'];
    return this.calls().filter(
      ([name = '', ...args]) =>
        always.includes(name) ||
        (name === 'nmcli' && args.some((a) => ['add', 'modify', 'delete'].includes(a))) ||
        (name === 'systemctl' && !(args[0] ?? '').startsWith('is-')),
    );
  }

  /** Every file below `root` with its mode and content. */
  files(): Record<string, string> {
    const out: Record<string, string> = {};
    // Not `readdirSync` with `recursive`: it may follow the links below /sys, and they make loops.
    const walk = (folder: string): void => {
      for (const entry of readdirSync(this.at(folder)).sort()) {
        const name = path.join(folder, entry);
        const stat = lstatSync(this.at(name));
        out[name] = stat.mode.toString(8);
        if (stat.isSymbolicLink()) out[name] += ` -> ${readlinkSync(this.at(name))}`;
        else if (stat.isDirectory()) walk(name);
        else out[name] += ` ${this.read(name)}`;
      }
    };
    walk('.');
    return out;
  }

  installed(): string[] {
    return readFileSync(path.join(this.dir, 'installed'), 'utf8').split('\n');
  }
}

function assertOk(r: Result): void {
  assert.equal(r.status, 0, r.all);
}

/** Exit code 1, and the machine is as it was. */
function assertRefused(world: World, script: string, args: readonly string[]): void {
  const before = world.files();
  const r = world.run(script, args);
  const what = `${script} ${JSON.stringify(args)}\n${r.all}`;
  assert.equal(r.status, 1, what);
  assert.deepEqual(world.files(), before, what);
  assert.deepEqual(world.changes(), [], what);
}

// ---------------------------------------------------------------- the host

/** The chips of the board, as the kernel shows them. A chip that is left out does not answer. */
function addChips(world: World, numbers: readonly number[], missing?: string): void {
  let chips = 'gpiochip0 pinctrl-bcm2711 58 -\n';
  world.write('dev/gpiochip0', '');
  CHIPS.forEach(({ address }, i) => {
    if (address === missing) return;
    const chip = `gpiochip${String(numbers[i])}`;
    const device = `sys/devices/platform/soc/fe804000.i2c/i2c-1/1-${address}`;
    chips += `${chip} mcp23008 8 ${address}\n`;
    world.write(`dev/${chip}`, '');
    world.write(`${device}/name`, 'mcp23008\n');
    world.folder(`${device}/${chip}`);
    // The old interface counts in another way.
    world.write(`${device}/gpio/gpiochip${String(600 - i * 8)}/label`, 'mcp23008\n');
    world.link(`sys/bus/i2c/devices/1-${address}`, `../../../../${device}`);
    world.link(`sys/bus/gpio/devices/${chip}`, `../../../../${device}/${chip}`);
    mkdirSync(path.join(world.dir, 'relays', address));
    for (const line of range(0, 7)) world.state(`relays/${address}/${String(line)}`, '0\n');
  });
  // In the order of the numbers, as `gpiodetect` prints them.
  world.state('chips', chips.trimEnd().split('\n').sort().join('\n') + '\n');
}

function addAnalog(world: World, raw: readonly [number, number] = [400, 900]): void {
  world.write('sys/bus/iio/devices/iio:device0/name', 'other\n');
  world.write('sys/bus/iio/devices/iio:device1/name', 'mcp3422\n');
  raw.forEach((value, i) => {
    const channel = `sys/bus/iio/devices/iio:device1/in_voltage${String(i)}`;
    world.write(`${channel}_raw`, `${String(value)}\n`);
    world.write(`${channel}_scale`, '0.001000000\n');
  });
}

const PWM = 'sys/class/pwm/pwmchip0';

function addPwm(world: World): void {
  world.write(`${PWM}/export`, '');
  for (const f of ['period', 'duty_cycle', 'enable']) world.write(`${PWM}/pwm0/${f}`, '0\n');
}

function ioWorld(numbers: readonly number[] = NUMBERS, missing?: string): World {
  const world = new World();
  addChips(world, numbers, missing);
  addAnalog(world);
  addPwm(world);
  return world;
}

/** `{ 'MC.01.RO.01': '0', … }`, with the order of test-rig/02 §2: relay 1 is GP7, relay 8 is GP0. */
function relays(world: World): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { component, address } of CHIPS) {
    for (const n of range(1, 8)) {
      const file = path.join(world.dir, 'relays', address, String(8 - n));
      if (existsSync(file)) out[`${component}.RO.${two(n)}`] = readFileSync(file, 'utf8').trim();
    }
  }
  return out;
}

function setAllRelays(world: World, value: '0' | '1'): void {
  for (const { address } of CHIPS) {
    if (!existsSync(path.join(world.dir, 'relays', address))) continue;
    for (const line of range(0, 7)) {
      world.state(`relays/${address}/${String(line)}`, `${value}\n`);
    }
  }
}

function assertRelaysOf(component: string, numbers: readonly number[] = NUMBERS): void {
  const world = ioWorld(numbers);
  for (const n of range(1, 8)) {
    const name = `${component}.RO.${two(n)}`;
    for (const [state, value, others] of [
      ['on', '1', '0'],
      ['off', '0', '1'],
    ] as const) {
      setAllRelays(world, others);
      const expected = { ...relays(world), [name]: value };
      const r = world.run('io.sh', ['relay', name, state]);
      assertOk(r);
      assert.deepEqual(relays(world), expected, `relay ${name} ${state}\n${r.all}`);
    }
  }
}

describe('io.sh', () => {
  for (const { component, address } of CHIPS) {
    test(`[test-rig/02 §2] relay ${component}.RO.01-.08 moves GP7 … GP0 of the chip 0x${address.slice(2)} and no other line`, () => {
      assertRelaysOf(component);
    });
  }

  test('[test-rig/02 §2] a relay chip is found by its address, whatever its gpiochip number is', () => {
    for (const numbers of [
      [1, 2, 3],
      [3, 1, 2],
      [12, 11, 10],
    ]) {
      const world = ioWorld(numbers);
      for (const { component } of CHIPS) {
        setAllRelays(world, '0');
        const name = `${component}.RO.03`;
        const expected = { ...relays(world), [name]: '1' };
        const r = world.run('io.sh', ['relay', name, 'on']);
        assertOk(r);
        assert.deepEqual(relays(world), expected, `${numbers.join()} ${name}`);
      }
    }
  });

  test('[test-rig/02 §2] the chip of the relay does not answer: an error, and no other chip moves', () => {
    for (const { component, address } of CHIPS) {
      const world = ioWorld(NUMBERS, address);
      const before = relays(world);
      const r = world.run('io.sh', ['relay', `${component}.RO.01`, 'on']);
      assert.equal(r.status, 1, r.all);
      assert.deepEqual(relays(world), before);
    }
  });

  test('[test-rig/01 §1.1] any other relay name is refused and moves nothing', () => {
    const world = ioWorld();
    const before = relays(world);
    for (const name of [
      '1',
      'MC.01.RO.1',
      'MC.01.RO.00',
      'MC.01.RO.09',
      'IE.02.RO.01',
      'IE.03.RO.01',
      'MC.02.RO.21',
      'MC.01.DI.01',
      'MC.01.RO.08.NC',
      'mc.01.ro.01',
      'MC-01-RO-01',
      '',
    ]) {
      assertRefused(world, 'io.sh', ['relay', name, 'on']);
      assert.deepEqual(relays(world), before, `relay '${name}'`);
    }
  });

  test('[test-rig/01 §3.3] a state other than on or off is refused and moves nothing', () => {
    const world = ioWorld();
    const before = relays(world);
    for (const state of [['1'], ['ON'], ['toggle'], [''], []]) {
      assertRefused(world, 'io.sh', ['relay', 'MC.01.RO.01', ...state]);
      assert.deepEqual(relays(world), before, `state '${state.join()}'`);
    }
  });

  test('[test-rig/02 §2] inputs shows MC.01.DI.01-.12, each from its own GPIO, lit is 1', () => {
    const names = range(1, 12).map((n) => `MC.01.DI.${two(n)}`);
    const world = ioWorld();
    world.state('stop-at-sleep', '');
    const show = (lit: readonly number[]): Record<string, string | undefined> => {
      world.state('lit', lit.map((pin) => `${String(pin)}\n`).join(''));
      const r = world.run('io.sh', ['inputs'], '', 5_000);
      // Names and values may be pairs or two rows: the order is the same.
      const words = r.stdout.split(/[^\w.]+/);
      const shown = [...new Set(words.filter((w) => /^MC\.01\.DI\.\d\d$/.test(w)))];
      const values = words.filter((w) => /^[01]$/.test(w));
      assert.deepEqual([...shown].sort(), names, r.all);
      return Object.fromEntries(shown.map((name, i) => [name, values[i]]));
    };
    const expected = (isLit: (i: number) => boolean): Record<string, string> =>
      Object.fromEntries(names.map((name, i) => [name, isLit(i) ? '1' : '0']));

    assert.deepEqual(
      show([]),
      expected(() => false),
    );
    assert.deepEqual(
      show(INPUT_PINS),
      expected(() => true),
    );
    INPUT_PINS.forEach((pin, i) => {
      assert.deepEqual(
        show([pin]),
        expected((k) => k === i),
        `GPIO ${String(pin)}`,
      );
    });
  });

  test('[test-rig/02 §2] analog-in shows MC.01.AI.01 and .02 in volts, each from its own channel', () => {
    const volts = (raw: readonly [number, number]): readonly [number, number] => {
      const world = ioWorld();
      addAnalog(world, raw);
      const r = world.run('io.sh', ['analog-in']);
      assertOk(r);
      const value = (name: string): number => {
        const line = r.stdout.split('\n').find((l) => l.includes(name)) ?? '';
        const shown = /(\d+(?:\.\d+)?) ?V\b/.exec(line.replace(name, ''))?.[1];
        assert.ok(shown, `no volts of ${name}\n${r.all}`);
        return Number(shown);
      };
      return [value('MC.01.AI.01'), value('MC.01.AI.02')];
    };
    // No exact volts: the divider of the board is in no design document.
    const [first, second] = volts([400, 900]);
    const [firstDoubled, secondSame] = volts([800, 900]);
    assert.ok(first > 0 && second > 0);
    assert.ok(Math.abs(firstDoubled - 2 * first) < 0.02, `${String(first)} V doubled`);
    assert.equal(secondSame, second);
  });

  test('[test-rig/02 §2] analog-out sets the duty cycle at 400 Hz and names MC.01.AO.01', () => {
    for (const exported of [true, false]) {
      for (const [volts, duty] of [
        ['10', '2500000'],
        ['5', '1250000'],
        ['2.5', '625000'],
        ['0', '0'],
      ] as const) {
        const world = ioWorld();
        if (!exported) rmSync(world.at(`${PWM}/pwm0`), { recursive: true });
        const r = world.run('io.sh', ['analog-out', volts]);
        assertOk(r);
        assert.equal(world.read(`${PWM}/pwm0/period`).trim(), '2500000'); // ns, 400 Hz
        assert.equal(world.read(`${PWM}/pwm0/duty_cycle`).trim(), duty, `${volts} V`);
        if (volts !== '0') assert.equal(world.read(`${PWM}/pwm0/enable`).trim(), '1');
        assert.match(r.stdout, /MC\.01\.AO\.01/);
      }
    }
  });

  test('[test-rig/01 §3.1] analog-out refuses anything but 0-10 and leaves the output', () => {
    const world = ioWorld();
    for (const args of [['10.1'], ['11'], ['-1'], ['five'], ['5V'], [''], []]) {
      assertRefused(world, 'io.sh', ['analog-out', ...args]);
    }
  });

  test('[test-rig/01 §3.3] reset turns off the relays of all three chips and sets the analog output to 0', () => {
    const world = ioWorld();
    setAllRelays(world, '1');
    world.write(`${PWM}/pwm0/period`, '2500000\n');
    world.write(`${PWM}/pwm0/duty_cycle`, '2500000\n');
    world.write(`${PWM}/pwm0/enable`, '1\n');
    const r = world.run('io.sh', ['reset']);
    assertOk(r);
    const state = relays(world);
    assert.equal(Object.keys(state).length, 24);
    assert.deepEqual(
      Object.entries(state).filter(([, value]) => value !== '0'),
      [],
    );
    assert.equal(world.read(`${PWM}/pwm0/duty_cycle`).trim(), '0');
  });
});

// ---------------------------------------------------------------- setup-host.sh

const BOOT = 'boot/firmware/config.txt';
const SSH_CONFIG = 'home/rig/.ssh/config';

/** Not private, not three numbers, or not numbers of an address. */
const BAD_NETS = [
  '',
  '10.99',
  '10.99.7.0',
  '10.99.7.0/24',
  'a.b.c',
  '8.8.8',
  '172.32.1',
  '192.1.2',
  '10.99.256',
];

function addNic(world: World, name: string, device: string, mac: string): void {
  world.write(`${device}/net/${name}/address`, `${mac}\n`);
  world.link(`${device}/net/${name}/device`, `../../../${path.basename(device)}`);
  world.link(`sys/class/net/${name}`, `../../../${device}/net/${name}`);
}

const USB_NIC = 'sys/devices/platform/scb/fd500000.pcie/usb2/2-1/2-1:1.0';

/** A Raspberry Pi with the board, before the first `setup`. */
function hostWorld(): World {
  const world = ioWorld();
  world.write('etc/os-release', 'VERSION_ID="13"\nVERSION_CODENAME=trixie\n');
  world.write('proc/device-tree/model', 'Raspberry Pi 4 Model B Rev 1.5\0');
  world.write('proc/sys/net/ipv4/ip_forward', '0\n');
  world.write(BOOT, 'dtparam=audio=on\n\n[cm4]\notg_mode=1\n');
  world.write('etc/fstab', 'PARTUUID=0-2 / ext4 defaults,noatime 0 1\n');
  world.write('etc/hosts', '127.0.0.1 localhost\n');
  world.write('etc/nftables.conf', '#!/usr/sbin/nft -f\nflush ruleset\n');
  for (const d of ['apt/sources.list.d', 'systemd/network', 'sysctl.d', 'ssh/ssh_config.d']) {
    world.folder(`etc/${d}`);
  }
  world.folder('srv');
  world.folder('opt');
  world.folder('sys/class/net/lo');
  addNic(world, 'eth0', 'sys/devices/platform/scb/fd580000.ethernet', '02:00:00:00:00:01');
  addNic(world, 'eth1', USB_NIC, MAC);
  return world;
}

/** What the start after `setup` changes. */
function reboot(world: World): void {
  rmSync(world.at('sys/class/net/eth1'));
  renameSync(world.at(`${USB_NIC}/net/eth1`), world.at(`${USB_NIC}/net/rig0`));
  world.link('sys/class/net/rig0', `../../../${USB_NIC}/net/rig0`);
  world.write('proc/sys/net/ipv4/ip_forward', '1\n');
  appendFileSync(path.join(world.dir, 'routes'), `${NET}.0/24 dev rig0 src ${NET}.1\n`);
  world.state('addresses', `3: rig0: <UP>\n    inet ${NET}.1/24 scope global rig0\n`);
  world.state('active', 'nftables\nNetworkManager\n');
}

function setUpHost(): { readonly world: World; readonly stdout: string } {
  const world = hostWorld();
  const r = world.run('setup-host.sh', ['setup', NET]);
  assertOk(r);
  return { world, stdout: r.stdout };
}

/** Lines of the boot config that a Raspberry Pi 4 obeys. */
function bootLines(world: World): string[] {
  let section = 'all';
  const out: string[] = [];
  for (const line of world.read(BOOT).split('\n')) {
    const header = /^\[(.+)\]$/.exec(line)?.[1];
    if (header !== undefined) section = header;
    else if (['all', 'pi4'].includes(section)) out.push(line.trim());
  }
  return out;
}

/** The rules of the chain with this hook, without its `type` line. */
function chain(world: World, hook: string): { readonly head: string; readonly rules: string[] } {
  const chains: string[][] = [];
  for (const line of world.read('etc/nftables.conf').split('\n')) {
    if (/^\s*chain /.test(line)) chains.push([]);
    else if (line.trim() !== '' && line.trim() !== '}') chains.at(-1)?.push(line.trim());
  }
  const found = chains.find((c) => c.some((l) => l.includes(`hook ${hook} `)));
  assert.ok(found, `no chain with the hook ${hook}`);
  return {
    head: found.find((l) => l.includes('hook ')) ?? '',
    rules: found.filter((l) => !l.includes('hook ')),
  };
}

const FROM_RIG = /\biif(name)? "?rig0\b/;

describe('setup-host.sh setup', () => {
  test('[test-rig/02 §2] loads the three relay chips without their interrupt line, the analog chip and the PWM', () => {
    const { world } = setUpHost();
    const overlays = bootLines(world)
      .filter((l) => l.startsWith('dtoverlay='))
      .map((l) => l.slice('dtoverlay='.length).split(','));
    const relayChips = overlays.filter(([name]) => name === 'mcp23017');
    assert.deepEqual(
      relayChips.map((o) => o.find((p) => p.startsWith('addr='))).sort(),
      ['addr=0x20', 'addr=0x21', 'addr=0x25'],
      world.read(BOOT),
    );
    for (const chip of relayChips) {
      assert.ok(chip.includes('mcp23008') && chip.includes('noints'), chip.join());
    }
    assert.ok(overlays.some(([name, ...p]) => name === 'mcp342x' && p.includes('mcp3422')));
    assert.ok(overlays.some(([name, ...p]) => name === 'pwm' && p.includes('pin=18')));
  });

  test('[test-rig/01 §3] a second run, after the restart, changes neither the boot config nor the SSH config', () => {
    const { world } = setUpHost();
    const boot = world.read(BOOT);
    const ssh = world.read(SSH_CONFIG);
    reboot(world);
    assertOk(world.run('setup-host.sh', ['setup', NET]));
    assert.equal(world.read(BOOT), boot);
    assert.equal(world.read(SSH_CONFIG), ssh);
  });

  test('[test-rig/01 §3.1] prints one setup-dut.sh line for MC.02 and one for MC.03, with <net> and the key', () => {
    const { world, stdout } = setUpHost();
    const key = world.read('home/rig/.ssh/id_ed25519.pub').trim();
    const lines = [...stdout.matchAll(/setup-dut\.sh (\S+) (\S+) '([^']*)'/g)];
    assert.deepEqual(
      lines.map((m) => m.slice(1)),
      [
        ['MC.02', NET, key],
        ['MC.03', NET, key],
      ],
      stdout,
    );
  });

  test('[test-rig/01 §2.5] the user rig reaches <net>.2 and <net>.3 as root and takes a new host key', () => {
    const { world } = setUpHost();
    for (const host of [`${NET}.2`, `${NET}.3`]) {
      const r = spawnSync(real('ssh'), ['-F', world.at(SSH_CONFIG), '-G', host], {
        encoding: 'utf8',
        timeout: 20_000,
      });
      assert.equal(r.status, 0, r.stderr);
      const lines = r.stdout.split('\n');
      assert.ok(lines.includes(`hostname ${host}`), r.stdout);
      assert.ok(lines.includes('user root'), `${host}: not root`);
      assert.ok(lines.includes('stricthostkeychecking accept-new'), `${host}: asks for the key`);
    }
  });

  test('[test-rig/01 §2.5] rig0 gets its name by the MAC address, <net>.1/24 and no IPv6', () => {
    const { world } = setUpHost();
    const links = readdirSync(world.at('etc/systemd/network'))
      .filter((f) => f.endsWith('.link'))
      .map((f) => world.read(`etc/systemd/network/${f}`).split('\n'));
    assert.ok(
      links.some((l) => l.includes(`MACAddress=${MAC}`) && l.includes('Name=rig0')),
      JSON.stringify(links),
    );
    const settings = nmSettings(world, 'rig0');
    assert.equal(settings.get('ipv4.method'), 'manual');
    assert.equal(settings.get('ipv4.addresses'), `${NET}.1/24`);
    assert.equal(settings.get('ipv6.method'), 'disabled');
  });

  test('[test-rig/01 §2.5] the firewall keeps the DUTs away from the LAN and the host and routes them to the internet', () => {
    const { world } = setUpHost();

    const forward = chain(world, 'forward');
    assert.match(forward.head, /policy drop/);
    const isPrivateDrop = (rule: string): boolean =>
      FROM_RIG.test(rule) &&
      rule.endsWith('drop') &&
      ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16'].every((r) =>
        rule.includes(r),
      );
    const drop = forward.rules.findIndex(isPrivateDrop);
    const accept = forward.rules.findIndex((r) => FROM_RIG.test(r) && r.endsWith('accept'));
    assert.ok(drop >= 0 && accept > drop, forward.rules.join('\n'));

    const fromRig = chain(world, 'input').rules.filter((r) => FROM_RIG.test(r));
    assert.match(fromRig.at(-1) ?? '', /^iif(name)? "?rig0"? drop$/);
    for (const rule of fromRig.slice(0, -1)) assert.match(rule, /established/);

    const nat = chain(world, 'postrouting').rules;
    assert.ok(
      nat.some((r) => r.includes(`ip saddr ${NET}.0/24`) && r.endsWith('masquerade')),
      nat.join('\n'),
    );
  });

  test('[test-rig/01 §3.1] a <net> that is missing or no private /24 is refused, nothing changes', () => {
    const world = hostWorld();
    assertRefused(world, 'setup-host.sh', ['setup']);
    for (const net of BAD_NETS) assertRefused(world, 'setup-host.sh', ['setup', net]);
  });

  test('[test-rig/01 §3] a <net> that the LAN uses is refused, nothing changes', () => {
    assertRefused(hostWorld(), 'setup-host.sh', ['setup', LAN]);
  });
});

// ---------------------------------------------------------------- setup-host.sh check

interface Dut {
  readonly answers?: boolean;
  readonly sensors?: number;
  readonly mbpoll?: boolean;
}

function addDut(world: World, name: 'MC.02' | 'MC.03', dut: Dut): void {
  const dir = path.join(world.dir, 'duts', name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.join(dir, 'bin'), { recursive: true });
  if (dut.answers !== false) writeFileSync(path.join(dir, 'answers'), '');
  const installed = ['nodejs'];
  if (dut.sensors !== undefined) {
    installed.push('owserver', 'ow-shell');
    const list = range(1, dut.sensors).map((n) => `/28.0000000000${two(n)}`);
    writeCommand(path.join(dir, 'bin'), 'owdir', `printf '%s\\n' ${list.join(' ')} /bus.0`);
  }
  if (dut.mbpoll === true) {
    installed.push('mbpoll');
    writeCommand(path.join(dir, 'bin'), 'mbpoll', 'echo "mbpoll 1.5.2"');
  }
  writeFileSync(path.join(dir, 'installed'), installed.join('\n') + '\n');
}

/** The rig when everything works. MC.03 has neither sensors nor `mbpoll`. */
function rigWorld(): World {
  const { world } = setUpHost();
  reboot(world);
  addDut(world, 'MC.02', { sensors: 2, mbpoll: true });
  addDut(world, 'MC.03', {});
  return world;
}

interface Part {
  readonly ok: string[];
  readonly fail: string[];
}

interface Check {
  readonly status: number | null;
  readonly all: string;
  readonly names: readonly string[];
  part(name: 'Host' | 'MC.02' | 'MC.03'): Part;
}

function check(world: World): Check {
  const r = world.run('setup-host.sh', ['check']);
  const parts = new Map<string, Part>();
  let current: Part | undefined;
  for (const line of r.stdout.split('\n')) {
    const title = /^== (Host|MC\.\d\d|.*)/.exec(line)?.[1];
    if (title !== undefined) {
      current = { ok: [], fail: [] };
      parts.set(title, current);
    }
    const result = /^\s+(ok|FAIL)\s+(.*)$/.exec(line);
    if (result) current?.[result[1] === 'ok' ? 'ok' : 'fail'].push(result[2] ?? '');
  }
  return {
    status: r.status,
    all: r.all,
    names: [...parts.keys()],
    part: (name) => {
      const part = parts.get(name);
      assert.ok(part, `no part ${name}\n${r.all}`);
      return part;
    },
  };
}

/** Exit code 1, and only this part has a FAIL. */
function assertFailsOnlyIn(c: Check, name: 'Host' | 'MC.02' | 'MC.03'): void {
  assert.equal(c.status, 1, c.all);
  for (const other of ['Host', 'MC.02', 'MC.03'] as const) {
    if (other === name) assert.notEqual(c.part(other).fail.length, 0, `${other}\n${c.all}`);
    else assert.deepEqual(c.part(other).fail, [], `${other}\n${c.all}`);
  }
}

describe('setup-host.sh check', () => {
  test('[test-rig/01 §3.1] has the parts Host, MC.02 and MC.03; when all is well every line is ok', () => {
    const c = check(rigWorld());
    assert.deepEqual(c.names, ['Host', 'MC.02', 'MC.03'], c.all);
    for (const name of ['Host', 'MC.02', 'MC.03'] as const) {
      assert.notEqual(c.part(name).ok.length, 0, name);
      assert.deepEqual(c.part(name).fail, [], c.all);
    }
    assert.equal(c.status, 0, c.all);
  });

  test('[test-rig/01 §3.1] no SSD set up: a note about the SD card, and no FAIL', () => {
    const world = rigWorld();
    world.write('etc/fstab', 'PARTUUID=0-2 / ext4 defaults,noatime 0 1\n');
    world.state('unmounted', '');
    const c = check(world);
    assert.equal(c.status, 0, c.all);
    assert.match(c.all, /^\s+note\s+.*SD card/m);
  });

  test('[test-rig/01 §3.1] the SSD is set up but not mounted: FAIL in Host', () => {
    const world = rigWorld();
    world.state('unmounted', '');
    const c = check(world);
    assertFailsOnlyIn(c, 'Host');
    assert.equal(c.part('Host').fail.length, 1, c.all);
    assert.match(c.part('Host').fail.join(), /SSD/);
  });

  for (const { component, address } of CHIPS) {
    test(`[test-rig/02 §2] the relay chip of ${component} does not answer: FAIL in Host`, () => {
      const world = rigWorld();
      rmSync(world.at('sys/bus/i2c'), { recursive: true });
      rmSync(world.at('sys/bus/gpio'), { recursive: true });
      rmSync(world.at('sys/devices/platform/soc'), { recursive: true });
      rmSync(world.at('dev'), { recursive: true });
      rmSync(path.join(world.dir, 'relays'), { recursive: true });
      mkdirSync(path.join(world.dir, 'relays'));
      addChips(world, NUMBERS, address);
      assertFailsOnlyIn(check(world), 'Host');
    });
  }

  for (const name of ['MC.02', 'MC.03'] as const) {
    test(`[test-rig/01 §3.2] ${name} does not answer: FAIL only in its part, and nothing there is ok`, () => {
      const world = rigWorld();
      rmSync(path.join(world.dir, 'duts', name, 'answers'));
      const c = check(world);
      assertFailsOnlyIn(c, name);
      assert.deepEqual(c.part(name).ok, [], c.all);
    });
  }

  test('[test-rig/01 §3.3] one sensor only: FAIL in MC.02; MC.03 has no line about sensors', () => {
    const world = rigWorld();
    addDut(world, 'MC.02', { sensors: 1, mbpoll: true });
    const c = check(world);
    assertFailsOnlyIn(c, 'MC.02');
    assert.equal(c.part('MC.02').fail.length, 1, c.all);
    const about = /sensor|DS18B20|1-wire|owserver/i;
    assert.match(c.part('MC.02').fail.join(), about);
    assert.doesNotMatch(c.part('MC.03').ok.join(), about);
  });

  test('[test-rig/02 §3] mbpoll is missing: FAIL in MC.02; MC.03 has no line about it', () => {
    const world = rigWorld();
    addDut(world, 'MC.02', { sensors: 2, mbpoll: false });
    const c = check(world);
    assertFailsOnlyIn(c, 'MC.02');
    assert.equal(c.part('MC.02').fail.length, 1, c.all);
    assert.match(c.part('MC.02').fail.join(), /mbpoll/);
    assert.doesNotMatch(c.part('MC.03').ok.join(), /mbpoll/);
  });
});

describe('setup-host.sh runner', () => {
  test('[test-rig/01 §3.4] asks for the token of the repository and refuses an empty one', () => {
    const world = hostWorld();
    const before = world.files();
    const r = world.run('setup-host.sh', ['runner'], '\n');
    assert.equal(r.status, 1, r.all);
    assert.match(r.stdout, /token/i);
    assert.match(r.stdout, /kapsle-rig/);
    assert.deepEqual(world.files(), before);
  });
});

// ---------------------------------------------------------------- setup-dut.sh

/** A public key of the right form. Nobody has its private part. */
function publicKey(fill: number): string {
  const field = (data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, data]);
  };
  const blob = Buffer.concat([field(Buffer.from('ssh-ed25519')), field(Buffer.alloc(32, fill))]);
  return `ssh-ed25519 ${blob.toString('base64')} rig-host`;
}

const KEY = publicKey(7);
const DUTS = [
  { dut: 'MC.02', address: `${NET}.2` },
  { dut: 'MC.03', address: `${NET}.3` },
] as const;
const NETWORKS = ['NetworkManager', 'systemd-networkd', 'ifupdown'] as const;
type Network = (typeof NETWORKS)[number];

/** A fresh Unipi Base OS. Only MC.02 gets a 1-Wire master, so MC.03 has to do without. */
function dutWorld(dut: string, network: Network = 'NetworkManager'): World {
  const world = new World();
  world.write('etc/os-release', 'VERSION_ID="13"\nVERSION_CODENAME=trixie\n');
  world.write('etc/hosts', '127.0.0.1 localhost\n');
  world.write('etc/resolv.conf', `nameserver ${LAN}.1\n`);
  // sshd takes the first value it reads.
  world.write('etc/ssh/sshd_config.d/50-image.conf', 'PasswordAuthentication yes\n');
  world.write('root/.ssh/authorized_keys', `${publicKey(9)}\n`);
  for (const d of ['apt/sources.list.d', 'systemd/network', 'network/interfaces.d']) {
    world.folder(`etc/${d}`);
  }
  world.folder('run/unipi-plc');
  world.folder('sys/bus/w1/devices');
  if (dut === 'MC.02') world.folder('sys/bus/w1/devices/w1_bus_master1');
  if (network === 'ifupdown') {
    world.write('etc/network/interfaces', 'auto eth0\niface eth0 inet dhcp\n');
  }
  const active = {
    NetworkManager: 'NetworkManager\n',
    'systemd-networkd': 'systemd-networkd\nsystemd-resolved\n',
    ifupdown: '',
  };
  world.state('active', active[network]);
  return world;
}

/** The last value of each `ipv4.…` and `ipv6.…` setting that `nmcli` got for this connection. */
function nmSettings(world: World, connection: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, ...args] of world.calls()) {
    if (name !== 'nmcli' || !args.includes(connection)) continue;
    args.forEach((arg, i) => {
      if (/^ipv[46]\./.test(arg)) out.set(arg, args[i + 1] ?? '');
    });
  }
  return out;
}

interface Address {
  readonly address: string | undefined;
  readonly gateway: string | undefined;
  readonly dns: readonly string[];
}

function staticAddress(world: World, network: Network): Address {
  const words = (s: string | undefined): string[] => (s ?? '').split(/[\s,]+/).filter(Boolean);
  switch (network) {
    case 'NetworkManager': {
      const settings = nmSettings(world, 'rig');
      return {
        address: settings.get('ipv4.addresses'),
        gateway: settings.get('ipv4.gateway'),
        dns: words(settings.get('ipv4.dns')),
      };
    }
    case 'systemd-networkd': {
      const text = readdirSync(world.at('etc/systemd/network'))
        .filter((f) => f.endsWith('.network'))
        .map((f) => world.read(`etc/systemd/network/${f}`))
        .join('\n');
      return {
        address: /^Address=(.*)$/m.exec(text)?.[1],
        gateway: /^Gateway=(.*)$/m.exec(text)?.[1],
        dns: [...text.matchAll(/^DNS=(.*)$/gm)].flatMap((m) => words(m[1])),
      };
    }
    case 'ifupdown': {
      const text = world.read('etc/network/interfaces');
      assert.doesNotMatch(text, /inet dhcp/);
      return {
        address: /^\s*address (\S+)$/m.exec(text)?.[1],
        gateway: /^\s*gateway (\S+)$/m.exec(text)?.[1],
        dns: [...world.read('etc/resolv.conf').matchAll(/^nameserver (\S+)$/gm)].flatMap((m) =>
          words(m[1]),
        ),
      };
    }
  }
}

function setUpDut(dut: string, network?: Network): World {
  const world = dutWorld(dut, network);
  assertOk(world.run('setup-dut.sh', [dut, NET, KEY]));
  return world;
}

describe('setup-dut.sh', () => {
  for (const { dut, address } of DUTS) {
    for (const network of NETWORKS) {
      test(`[test-rig/01 §3.2] ${dut} gets <net>.${address.slice(-1)}, the gateway <net>.1 and public DNS with ${network}`, () => {
        const found = staticAddress(setUpDut(dut, network), network);
        assert.equal(found.address, `${address}/24`);
        assert.equal(found.gateway, `${NET}.1`);
        assert.notEqual(found.dns.length, 0);
        for (const server of found.dns) {
          assert.doesNotMatch(server, /^(10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168)\./);
        }
      });
    }
  }

  test('[test-rig/02 §3] MC.02 gets mbpoll, MC.03 does not', () => {
    assert.ok(setUpDut('MC.02').installed().includes('mbpoll'));
    assert.ok(!setUpDut('MC.03').installed().includes('mbpoll'));
  });

  test('[test-rig/01 §3.2] MC.02 runs owserver over the kernel (w1); MC.03 needs no 1-Wire and gets none', () => {
    const first = setUpDut('MC.02');
    assert.ok(first.installed().includes('owserver'));
    assert.match(first.read('etc/owfs.conf'), /^server: w1$/m);
    assert.doesNotMatch(first.read('etc/owfs.conf'), /FAKE/);
    const touches = (world: World): boolean =>
      world.calls().some(([name, ...args]) => name === 'systemctl' && /owserver/.test(args.join()));
    assert.ok(touches(first));

    const second = setUpDut('MC.03');
    assert.ok(!second.installed().includes('owserver'));
    assert.ok(!existsSync(second.at('etc/owfs.conf')));
    assert.ok(!touches(second));
  });

  test('[test-rig/01 §3.2] another name, or none, is refused and nothing changes', () => {
    const world = dutWorld('MC.02');
    for (const name of ['MC.01', 'MC.04', 'IE.02', 'mc.02', 'MC-02', 'MC.02.RO.21', '']) {
      assertRefused(world, 'setup-dut.sh', [name, NET, KEY]);
    }
    assertRefused(world, 'setup-dut.sh', [NET, KEY]);
    assertRefused(world, 'setup-dut.sh', []);
  });

  test('[test-rig/01 §3.2] a bad <net> or a bad key is refused and nothing changes', () => {
    const world = dutWorld('MC.02');
    for (const net of BAD_NETS) assertRefused(world, 'setup-dut.sh', ['MC.02', net, KEY]);
    for (const key of ['', 'key', 'ssh-ed25519 AAAA rig-host']) {
      assertRefused(world, 'setup-dut.sh', ['MC.02', NET, key]);
    }
    assertRefused(world, 'setup-dut.sh', ['MC.02', NET]);
  });

  test('[test-rig/01 §3.2] only the key of the host logs in, as root, and no password', () => {
    for (const { dut } of DUTS) {
      const world = setUpDut(dut);
      assert.equal(world.read('root/.ssh/authorized_keys').trim(), KEY);
      const sshd = new Map<string, string>();
      for (const file of readdirSync(world.at('etc/ssh/sshd_config.d')).sort()) {
        for (const line of world.read(`etc/ssh/sshd_config.d/${file}`).split('\n')) {
          const [key = '', value = ''] = line.trim().toLowerCase().split(/\s+/);
          if (!sshd.has(key)) sshd.set(key, value);
        }
      }
      assert.equal(sshd.get('passwordauthentication'), 'no');
      assert.equal(sshd.get('kbdinteractiveauthentication'), 'no');
      assert.match(sshd.get('permitrootlogin') ?? '', /^(prohibit-password|without-password)$/);
    }
  });

  for (const { dut } of DUTS) {
    test(`[test-rig/01 §3] a second run on ${dut} gives the same files`, () => {
      for (const network of NETWORKS) {
        const world = setUpDut(dut, network);
        const files = world.files();
        const address = staticAddress(world, network);
        assertOk(world.run('setup-dut.sh', [dut, NET, KEY]));
        assert.deepEqual(world.files(), files, network);
        assert.deepEqual(staticAddress(world, network), address);
      }
    });
  }
});
