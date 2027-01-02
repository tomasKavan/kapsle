// Nothing of the rig in a public issue: test-rig/03 §6. First the replacing itself, then every place
// of a Bug a value can come from. All values are examples, none is of the rig.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { FakeReportGitHub } from './fake-report-github.ts';
import type { AnalysedCause } from './rig-analysis.ts';
import { reportBugs } from './rig-bug.ts';
import { createRedact, unreadNames } from './rig-redact.ts';
import type { DutResult, Hidden, RigResults } from './rig-results.ts';

const SHA = '0123456789abcdef0123456789abcdef01234567';

const HIDE: Hidden = {
  addresses: ['192.0.2.2', '192.0.2.21', '2001:db8::3', '02:00:00:00:ab:02'],
  hostNames: ['dut-2', 'dut-2.example.net'],
  serialNumbers: ['1000000002'],
  unread: [],
};

const redact = (text: string, hide: Hidden = HIDE): string => createRedact(hide)(text);

function assertTexts(cases: readonly (readonly [string, string])[]): void {
  for (const [text, expected] of cases) assert.equal(redact(text), expected);
}

describe('what is replaced', () => {
  test('[test-rig/03 §6] an address: IPv4, IPv6 and MAC', () => {
    assertTexts([
      ['no login at root@192.0.2.2', 'no login at root@[address]'],
      ['ws://192.0.2.2:8401/ws', 'ws://[address]:8401/ws'],
      ['from 2001:db8::3 to us', 'from [address] to us'],
      ['link 02:00:00:00:ab:02 up', 'link [address] up'],
    ]);
  });

  test('[test-rig/03 §6] a host name', () => {
    assertTexts([['Jan 01 dut-2 kapsle[412]: ready', 'Jan 01 [host] kapsle[412]: ready']]);
  });

  test('[test-rig/03 §6] a serial number', () => {
    assertTexts([['serial 1000000002, SN1000000002', 'serial [serial], SN[serial]']]);
  });

  test('[test-rig/03 §6] in any letter case, and a MAC with -', () => {
    assertTexts([
      ['DUT-2 and Dut-2', '[host] and [host]'],
      ['2001:DB8::3 is up', '[address] is up'],
      ['02:00:00:00:AB:02', '[address]'],
      ['02-00-00-00-ab-02', '[address]'],
      ['02-00-00-00-AB-02', '[address]'],
    ]);
  });

  test('[test-rig/03 §6] a value that is a part of a longer one leaves no rest', () => {
    const reversed: Hidden = {
      ...HIDE,
      addresses: [...HIDE.addresses].reverse(),
      hostNames: [...HIDE.hostNames].reverse(),
    };
    for (const hide of [HIDE, reversed]) {
      assert.equal(redact('at 192.0.2.21 now', hide), 'at [address] now');
      assert.equal(redact('at dut-2.example.net now', hide), 'at [host] now');
    }
  });

  test('[test-rig/03 §6] the ROM id of a 1-Wire sensor, by its form', () => {
    assertTexts([
      ['w1 28-0000075a1b2c lost', 'w1 [sensor] lost'],
      ['read /28.5A1B2C750000/temperature', 'read /[sensor]/temperature'],
      ['adopt 285A1B2C750000F1 now', 'adopt [sensor] now'],
      ['adopt 285a1b2c750000f1 now', 'adopt [sensor] now'],
    ]);
  });

  test('[test-rig/03 §6] the ROM id as kapsle writes it: 14 hex digits, no separator', () => {
    assertTexts([
      ['sensor 2867C6697351FF is lost', 'sensor [sensor] is lost'],
      ['{"romId":"2867C6697351FF"}', '{"romId":"[sensor]"}'],
    ]);
  });

  test('[test-rig/03 §6] the ROM id as kapsle writes it, in lower and in mixed case', () => {
    assertTexts([
      ['sensor 2867c6697351ff is lost', 'sensor [sensor] is lost'],
      ['sensor 2867c6697351FF is lost', 'sensor [sensor] is lost'],
    ]);
  });

  test('[test-rig/03 §6] the ROM id as kapsle writes it, with only decimal digits', () => {
    assertTexts([['sensor 28112233445566 is lost', 'sensor [sensor] is lost']]);
  });

  test('[test-rig/03 §6] the ROM id in an address of kapsle: the rest of the address stays', () => {
    assertTexts([['read OW1:2867C6697351FF failed', 'read OW1:[sensor] failed']]);
  });

  test('[test-rig/03 §6] the ROM id in a tail of kapsle: the rest of the tail stays', () => {
    assertTexts([['read 2649A3F1000000.VDD failed', 'read [sensor].VDD failed']]);
  });

  test('[test-rig/03 §6] the ROM id in a key of kapsle: no digit of it stays', () => {
    // §6 does not say what becomes of the word before it, so the test does not either
    const text = redact('key adopted.2867C6697351FF written');

    assert.match(text, /^key .*\[sensor\] written$/);
    assert.doesNotMatch(text, /\d|C6|FF/i);
  });

  test('[test-rig/03 §6] an address that nobody listed, by its form', () => {
    assertTexts([
      ['gateway 198.51.100.7 is silent', 'gateway [address] is silent'],
      ['via fe80::1 and 2001:db8:0:0:0:0:0:9', 'via [address] and [address]'],
      ['neighbour 02:00:00:CD:EF:09', 'neighbour [address]'],
    ]);
  });
});

describe('what stays', () => {
  for (const text of [
    SHA,
    SHA.slice(0, 7),
    '9f2c'.repeat(16),
    '2027-01-01T20:45:08.189Z',
    '2027-01-01T20:45:08+0100',
    '20:45:08',
    'Suspects: #312, #318.',
    'MC.02.RO.21 → MC.01.DI.01: stays 0',
    'rig06-extension-lost',
    '[14 §10] a rising edge arrives',
    'kapsle 0.1.0',
    // one digit less and one more than a ROM id
    '2867C6697351F',
    '2867C6697351FF0',
    // a time in milliseconds
    '1798836308189',
  ]) {
    test(`[test-rig/03 §6] ${text}`, () => {
      assert.equal(redact(text), text);
    });
  }
});

describe('a name that could not be read', () => {
  const unreadOf = (...unread: readonly string[]): readonly string[] =>
    unreadNames({ ...HIDE, unread });

  test('[test-rig/03 §6] a host name or a serial number is named, an address is not', () => {
    assert.deepEqual(unreadOf('IP addresses of MC.02', 'MAC addresses of MC.02'), []);
    assert.deepEqual(
      unreadOf('IP addresses of MC.02', 'host name of MC.02', 'serial number of MC.02'),
      ['host name of MC.02', 'serial number of MC.02'],
    );
  });

  test('[test-rig/03 §6] the error message behind it is left out', () => {
    const names = unreadOf('addresses, host name and serial number of the host: EIO at rig-host');

    assert.notDeepEqual(names, []);
    assert.doesNotMatch(names.join('\n'), /EIO|rig-host/);
  });
});

// ---------------------------------------------------------------- the places of a Bug

/** One text for each place of a Bug that comes from outside. */
interface Texts {
  readonly message: string;
  readonly log: string;
  readonly dutProblem: string;
  readonly reset: string;
  readonly title: string;
  readonly evidence: string;
  readonly analysis: string;
  readonly recommendation: string;
}
const PLACES = [
  'message',
  'log',
  'dutProblem',
  'reset',
  'title',
  'evidence',
  'analysis',
  'recommendation',
] as const satisfies readonly (keyof Texts)[];

const PLAIN: Texts = {
  message: 'got false',
  log: 'a log line',
  dutProblem: 'no answer',
  reset: 'no answer',
  title: 'The line is lost',
  evidence: 'a log line',
  analysis: 'The line is lost.',
  recommendation: 'A, because it is short.',
};

const FILE = 'rig06-extension-lost.test.ts';
/** The places of the Analyst; the others are tested without it. */
const OF_ANALYST: readonly (keyof Texts)[] = ['title', 'evidence', 'analysis', 'recommendation'];

interface World {
  readonly hide?: Hidden;
  readonly withAnalyst: boolean;
  /** An open Bug that gets the text as a comment. */
  readonly openBug?: boolean;
}

/** All that was written for a run with these texts. */
async function postedFor(texts: Texts, world: World): Promise<string> {
  const { hide = HIDE, withAnalyst, openBug = false } = world;
  const unread = { ok: false, reason: 'not read' } as const;
  const dutOf = (dut: DutResult['dut']): DutResult => ({
    dut,
    files: [],
    notRun: [],
    journal: { ok: true, value: `${dut}/journal.log` },
    configCheck: unread,
    versions: { kapsle: unread, kapsleUnipi: unread, node: unread, debian: unread },
  });
  const attempt = {
    green: false,
    failedTests: [{ title: 'a case', message: texts.message }],
  } as const;
  const results: RigResults = {
    commit: { sha: SHA, onMain: true },
    checksum: 'c'.repeat(64),
    suite: 'full',
    duts: ['MC.02', 'MC.03'],
    result: 'red',
    problems: [`last reset: ${texts.reset}`],
    selfCheck: { ok: true },
    runs: [
      {
        ...dutOf('MC.02'),
        files: [{ file: FILE, result: 'always', attempts: [attempt, attempt] }],
      },
      { ...dutOf('MC.03'), problem: texts.dutProblem },
    ],
    hide,
  };
  const cause: AnalysedCause = {
    title: texts.title,
    failures: [
      { dut: 'MC.02', file: FILE },
      { dut: 'MC.03', file: null },
    ],
    evidence: texts.evidence,
    analysis: texts.analysis,
    recommendation: texts.recommendation,
    openBug: null,
  };
  const github = new FakeReportGitHub();
  github.addCommits(SHA);
  if (openBug) {
    for (const [number, line] of [
      [500, 'rig06-extension-lost'],
      [501, 'MC.03'],
      [502, 'MC.03 rig06-extension-lost'],
    ] as const) {
      const body = `<!-- rig-cause: ${line} -->\n`;
      github.addIssue(number, { type: 'Bug', labels: ['rig'], body });
    }
  }

  const problems = await reportBugs(
    {
      results,
      journals: new Map([
        ['MC.02', { ok: true, value: `${texts.log}\n` }],
        ['MC.03', { ok: true, value: 'nothing\n' }],
      ]),
      lastGreen: { kind: 'none' },
      analysis: withAnalyst ? { causes: [cause] } : undefined,
    },
    github,
  );

  assert.deepEqual(problems, []);
  assert.ok(github.writes.length > 0, 'nothing was written');
  assert.ok(
    github.writes.every(({ op }) => op === (openBug ? 'comment' : 'createBug')),
    github.writes.map(({ op }) => op).join(),
  );
  return github.writes
    .map((call) => {
      if (call.op === 'createBug') return `${call.bug.title}\n${call.bug.body}`;
      return call.op === 'comment' ? call.body : '';
    })
    .join('\n');
}

const KINDS = [
  ['address', '192.0.2.2', '[address]'],
  ['IPv6 address', '2001:db8::3', '[address]'],
  ['MAC address', '02:00:00:00:ab:02', '[address]'],
  ['host name', 'dut-2', '[host]'],
  ['serial number', '1000000002', '[serial]'],
  ['sensor', '28-0000075a1b2c', '[sensor]'],
  ['sensor as kapsle writes it', '2867C6697351FF', '[sensor]'],
] as const;

describe('every place of a Bug', () => {
  for (const place of PLACES) {
    test(`[test-rig/03 §6] ${place}: no kind of private value is posted`, async () => {
      for (const [kind, value, placeholder] of KINDS) {
        const texts = { ...PLAIN, [place]: `it is ${value} here` };

        const posted = await postedFor(texts, { withAnalyst: OF_ANALYST.includes(place) });

        assert.ok(!posted.includes(value), `the ${kind} is posted:\n${posted}`);
        assert.ok(posted.includes(placeholder), `${kind}: no ${placeholder} in\n${posted}`);
      }
    });
  }

  for (const withAnalyst of [true, false]) {
    test(`[test-rig/03 §6] the comment on an open Bug, ${withAnalyst ? 'with' : 'without'} the Analyst`, async () => {
      const all = KINDS.map(([, value]) => value).join(' and ');
      const texts: Texts = {
        message: all,
        log: all,
        dutProblem: all,
        reset: all,
        title: all,
        evidence: all,
        analysis: all,
        recommendation: all,
      };

      const posted = await postedFor(texts, { withAnalyst, openBug: true });

      for (const [kind, value, placeholder] of KINDS) {
        assert.ok(!posted.includes(value), `the ${kind} is posted:\n${posted}`);
        assert.ok(posted.includes(placeholder), `${kind}: no ${placeholder}`);
      }
    });
  }

  test('[test-rig/03 §6] a long text is replaced before it is cut, so no half of a value stays', async () => {
    const values = '192.0.2.21 dut-2.example.net ';
    // wherever the cut is, one of the shifts puts it inside a value
    for (let shift = 0; shift < values.length; shift++) {
      const long = '.'.repeat(shift) + values.repeat(3_000);
      const texts = { ...PLAIN, message: long, log: long, evidence: long, analysis: long };
      for (const withAnalyst of [true, false]) {
        const posted = await postedFor(texts, { withAnalyst });

        assert.doesNotMatch(posted, /192|dut-|example/);
      }
    }
  });
});

describe('a Bug when a name could not be read', () => {
  const MARK = 'PRIVATE-TEXT';
  const marked: Texts = {
    message: MARK,
    log: MARK,
    dutProblem: MARK,
    reset: MARK,
    title: MARK,
    evidence: MARK,
    analysis: MARK,
    recommendation: MARK,
  };

  for (const unread of ['host name of MC.03', 'serial number of MC.03']) {
    for (const openBug of [false, true]) {
      test(`[test-rig/03 §6] ${unread}: no text from outside is in the ${openBug ? 'comment' : 'Bug'}, which says why`, async () => {
        const hide = { ...HIDE, unread: [unread] };
        for (const withAnalyst of [true, false]) {
          const posted = await postedFor(marked, { hide, withAnalyst, openBug });

          assert.ok(!posted.includes(MARK), posted);
          assert.ok(posted.includes(unread), posted);
          assert.match(posted, /`rig06-extension-lost` on MC\.02 — always \(2 of 2\)/);
        }
      });
    }
  }

  test('[test-rig/03 §6] an address that could not be read hides nothing else', async () => {
    const hide = { ...HIDE, unread: ['IP addresses of MC.03'] };

    const posted = await postedFor({ ...PLAIN, message: MARK }, { hide, withAnalyst: false });

    assert.ok(posted.includes(MARK), posted);
  });
});
