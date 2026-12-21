// Gate `pr-body`: the PR body has the sections of docs/dev/design/basics/04-Git.md §2.2.
//
//   node scripts/ci/pr-body.mjs            reads PR_BODY and CHANGED_FILES (newline separated)
//
// Always required: What (ending in `Closes #N` or `Refs #N`), How verified, Checklist.
// Coverage matrix: when a file under packages/ changed. Dependencies: when a package.json changed.

/** @param {string} body @param {string[]} changedFiles @returns {string[]} problems */
export function checkPrBody(body, changedFiles) {
  const problems = [];
  const sections = new Map();
  let current = null;
  for (const line of body.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      current = heading[1];
      sections.set(current, []);
    } else if (current) {
      sections.get(current).push(line);
    }
  }
  const text = (name) => (sections.get(name) ?? []).join('\n').trim();

  const required = ['What', 'How verified', 'Checklist'];
  if (changedFiles.some((f) => f.startsWith('packages/'))) required.push('Coverage matrix');
  if (changedFiles.some((f) => /(^|\/)package\.json$/.test(f))) required.push('Dependencies');

  for (const name of required) {
    if (!sections.has(name)) problems.push(`missing section "## ${name}"`);
    else if (text(name) === '') problems.push(`section "## ${name}" is empty`);
  }
  if (sections.has('What') && !/\b(Closes|Refs) #\d+\s*$/.test(text('What'))) {
    problems.push('section "## What" must end with `Closes #<task>` (or `Refs #<issue>`)');
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = (process.env.CHANGED_FILES ?? '').split('\n').filter(Boolean);
  const problems = checkPrBody(process.env.PR_BODY ?? '', files);
  for (const p of problems) console.error(`::error title=pr-body::${p}`);
  process.exit(problems.length === 0 ? 0 : 1);
}
