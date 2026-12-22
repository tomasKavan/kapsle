// Gate `design-refs` (docs/dev/design/basics/06-Pipeline.md §2, 07-CI.md §2).
//
//   node scripts/ci/design-refs.mjs
//
// A test title starts with the design section it covers, e.g. `it('[13 §7] a malformed path …')`.
//   1. every cited section exists as a heading in docs/dev/design/kapsle
//   2. every "Testing" section of the step's design docs is cited by a test
//
// The step's docs are the `Design:` line of the Task the PR closes (05-Planning §6). With no
// such Task or line, only check 1 runs. The Task body is read with `gh`, from PR_BODY; when the
// read fails, the gate fails.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DESIGN = path.join(ROOT, 'docs/dev/design/kapsle');

/** `13-Line-kit.md` → `13`; `21-01-Lights.md` → `21-01`. */
export const docId = (file) => /^(\d+(?:-\d+)*)-[A-Za-z]/.exec(path.basename(file))?.[1] ?? null;

/** @returns {{section: string, title: string}[]} numbered headings: `## 7. Testing`, `### 7.1 Foo` */
export function headings(markdown) {
  const out = [];
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (/^```/.test(line)) fenced = !fenced;
    const m = !fenced && /^#{2,6}\s+(\d+(?:\.\d+)*)\.?\s+(.*?)\s*$/.exec(line);
    if (m) out.push({ section: m[1], title: m[2] });
  }
  return out;
}

/** @returns {{doc: string, section: string}[]} `[13 §7]`, `[21-01 §3.2]` */
export function citations(source) {
  return [...source.matchAll(/\[(\d+(?:-\d+)*) §(\d+(?:\.\d+)*)\]/g)].map((m) => ({
    doc: m[1],
    section: m[2],
  }));
}

/** @returns {string[]} doc ids named on the `Design:` line of a Task body */
export function designDocs(taskBody) {
  const line = /^\s*(?:Parent:.*·\s*)?Design:\s*(.+)$/im.exec(taskBody ?? '')?.[1] ?? '';
  const ids = line
    .split(/[,;]/)
    .map((item) => /^\s*(\d+(?:-\d+)*)\b/.exec(item)?.[1])
    .filter(Boolean);
  return [...new Set(ids)];
}

const covers = (cited, section) => cited === section || cited.startsWith(`${section}.`);

/**
 * @param {Map<string, {section: string, title: string}[]>} docs  doc id → headings
 * @param {{doc: string, section: string}[]} cited  every citation in the tests
 * @param {string[]|null} stepDocs
 */
export function checkDesignRefs(docs, cited, stepDocs) {
  const problems = [];
  for (const c of cited) {
    const hs = docs.get(c.doc);
    if (!hs) problems.push(`[${c.doc} §${c.section}]: no design document ${c.doc}`);
    else if (!hs.some((h) => h.section === c.section)) {
      problems.push(`[${c.doc} §${c.section}]: document ${c.doc} has no section ${c.section}`);
    }
  }
  for (const id of stepDocs ?? []) {
    const hs = docs.get(id);
    if (!hs) {
      problems.push(`step design document ${id} does not exist`);
      continue;
    }
    for (const h of hs.filter((h) => /\btesting\b/i.test(h.title))) {
      if (!cited.some((c) => c.doc === id && covers(c.section, h.section))) {
        problems.push(`${id} §${h.section} (${h.title}) is cited by no test`);
      }
    }
  }
  return problems;
}

function walk(dir, match) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && match(e.name))
    .map((e) => path.join(e.parentPath, e.name))
    .filter((f) => !f.includes('node_modules') && !f.includes(`${path.sep}dist${path.sep}`));
}

function readIssue(repo, number) {
  return JSON.parse(
    execFileSync('gh', ['api', `repos/${repo}/issues/${number}`], { encoding: 'utf8' }),
  );
}

/**
 * @returns {string[]|null} the step's doc ids, or null when the PR names none
 * @throws when the Task cannot be read
 */
export function stepDocsFromPr(prBody, repo, getIssue = readIssue) {
  const number = /\bCloses #(\d+)/i.exec(prBody ?? '')?.[1];
  if (!number || !repo) return null;
  const ids = designDocs(getIssue(repo, number).body);
  return ids.length > 0 ? ids : null;
}

function main() {
  const docs = new Map();
  for (const f of walk(DESIGN, (n) => n.endsWith('.md'))) {
    const id = docId(f);
    if (id) docs.set(id, headings(readFileSync(f, 'utf8')));
  }
  const testFiles = [
    ...walk(path.join(ROOT, 'packages'), (n) => n.endsWith('.test.ts')),
    ...walk(path.join(ROOT, 'tests'), (n) => n.endsWith('.test.ts')),
  ];
  const cited = testFiles.flatMap((f) => citations(readFileSync(f, 'utf8')));
  const problems = [];
  let stepDocs = null;
  try {
    stepDocs = stepDocsFromPr(process.env.PR_BODY, process.env.GITHUB_REPOSITORY);
  } catch (error) {
    problems.push(`cannot read the Task, its Testing sections are unchecked: ${error.message}`);
  }
  problems.push(...checkDesignRefs(docs, cited, stepDocs));
  for (const p of problems) console.error(`::error title=design-refs::${p}`);
  process.exit(problems.length === 0 ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
