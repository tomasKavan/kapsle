// Gate `api-freeze` (docs/dev/design/basics/06-Pipeline.md §3, 07-CI.md §2).
//
//   node scripts/ci/api-freeze.mjs update             regenerate packages/<pkg>/api/<pkg>.api.md,
//                                                     and <pkg>-<subpath>.api.md per other export
//   node scripts/ci/api-freeze.mjs check              fail when a committed report differs
//   node scripts/ci/api-freeze.mjs rule <base> <head> fail when a PR changes or removes a report
//                                                     entry without a closed Design issue named
//                                                     in PR_BODY as `API-Change: #<issue>`
//
// `update` and `check` need the packages built (`npm run build`): the report is made from
// the declarations in `dist/`.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');

/** Lines a diff removes from an API report: a changed entry shows up as a removal. */
export function removedApiLines(diff) {
  return diff.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---'));
}

/** @returns {number|null} the issue named as `API-Change: #<issue>` */
export function parseApiChange(body) {
  const m = /^\s*API-Change:\s*#(\d+)\s*$/im.exec(body ?? '');
  return m ? Number(m[1]) : null;
}

/** @param issue the GitHub REST issue, or null when it does not exist */
export function checkApiChangeIssue(number, issue) {
  if (!issue) return [`API-Change: #${number} does not exist`];
  const problems = [];
  if (issue.type?.name !== 'Design') problems.push(`#${number} is not a Design issue`);
  if (issue.state !== 'closed') problems.push(`#${number} is not closed`);
  return problems;
}

function packages() {
  return readdirSync(path.join(ROOT, 'packages'), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
}

/**
 * One report per entry point of a package's `exports`.
 *
 * @returns {{report: string, types: string}[]} `.` → `<name>`, `./testing` → `<name>-testing`
 */
export function entryPoints(name, exports) {
  if (!exports) return [{ report: name, types: './dist/index.d.ts' }];
  return Object.entries(exports).map(([subpath, target]) => ({
    report: [name, ...subpath.split('/').slice(1)].join('-'),
    types: target.types,
  }));
}

async function runExtractor(update) {
  const { Extractor, ExtractorConfig } = await import('@microsoft/api-extractor');
  const failed = [];
  for (const name of packages()) {
    const projectFolder = path.join(ROOT, 'packages', name);
    const packageJsonFullPath = path.join(projectFolder, 'package.json');
    const { exports } = JSON.parse(readFileSync(packageJsonFullPath, 'utf8'));
    for (const { report, types } of entryPoints(name, exports)) {
      const config = ExtractorConfig.prepare({
        configObject: {
          projectFolder,
          mainEntryPointFilePath: path.join(projectFolder, types),
          compiler: { tsconfigFilePath: '<projectFolder>/tsconfig.json' },
          apiReport: {
            enabled: true,
            reportFileName: report,
            reportFolder: '<projectFolder>/api/',
            reportTempFolder: '<projectFolder>/api/temp/',
          },
          docModel: { enabled: false },
          dtsRollup: { enabled: false },
          tsdocMetadata: { enabled: false },
        },
        configObjectFullPath: path.join(projectFolder, 'api-extractor.json'),
        packageJsonFullPath,
      });
      const result = Extractor.invoke(config, { localBuild: update, showVerboseMessages: false });
      if (!result.succeeded) failed.push(report);
    }
  }
  return failed;
}

function gh(...args) {
  return execFileSync('gh', args, { encoding: 'utf8' });
}

function rule(base, head) {
  const diff = execFileSync(
    'git',
    ['diff', '--unified=0', base, head, '--', 'packages/*/api/*.api.md'],
    { encoding: 'utf8' },
  );
  if (removedApiLines(diff).length === 0) return [];
  const number = parseApiChange(process.env.PR_BODY);
  if (number === null) {
    return [
      'the PR changes or removes an API report entry: name a closed Design issue as `API-Change: #<issue>`',
    ];
  }
  let issue = null;
  try {
    issue = JSON.parse(gh('api', `repos/${process.env.GITHUB_REPOSITORY}/issues/${number}`));
  } catch {
    // A missing issue is reported below.
  }
  return checkApiChangeIssue(number, issue);
}

async function main() {
  const [mode, base, head] = process.argv.slice(2);
  let problems = [];
  if (mode === 'update' || mode === 'check') {
    const failed = await runExtractor(mode === 'update');
    problems = failed.map((n) =>
      mode === 'check'
        ? `${n}: the API report differs from the code — run \`npm run api:update\` and commit it`
        : `${n}: api-extractor failed`,
    );
  } else if (mode === 'rule' && base && head) {
    problems = rule(base, head);
  } else {
    console.error('usage: api-freeze.mjs update | check | rule <base> <head>');
    process.exit(2);
  }
  for (const p of problems) console.error(`::error title=api-freeze::${p}`);
  process.exit(problems.length === 0 ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
