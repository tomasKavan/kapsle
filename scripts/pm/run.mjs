// The Project manager. Run by the workflow `pm` (07-CI.md §1).
//
//   node scripts/pm/run.mjs run               read the issues, decide, act
//   node scripts/pm/run.mjs restart <issue>   `needs-human` was removed: start the stage again
//
// Environment: GITHUB_REPOSITORY, GH_TOKEN (the token of `kapsle-agent`),
// PM_DRY_RUN=true to print the actions without doing them.

import { plan, restart } from './core.mjs';
import { execute, loadSnapshot, makeApi } from './github.mjs';

async function main() {
  const [mode, arg] = process.argv.slice(2);
  const api = makeApi({ repo: process.env.GITHUB_REPOSITORY, token: process.env.GH_TOKEN });
  const dry = process.env.PM_DRY_RUN === 'true';
  const issues = await loadSnapshot(api);

  let actions;
  if (mode === 'run') {
    actions = plan(issues);
  } else if (mode === 'restart' && arg) {
    const task = issues.find((i) => i.number === Number(arg));
    actions =
      task && task.type === 'Task' && !task.labels.includes('needs-human') ? restart(task) : [];
  } else {
    console.error('usage: run.mjs run | restart <issue>');
    process.exit(2);
  }

  console.log(`${issues.length} issues, ${actions.length} actions${dry ? ' (dry run)' : ''}`);
  let failed = 0;
  for (const a of actions) {
    try {
      console.log(dry ? JSON.stringify(a) : await execute(api, a, issues));
    } catch (error) {
      failed++;
      console.error(`::error title=pm::${JSON.stringify(a)}: ${error.message}`);
    }
  }
  process.exit(failed === 0 ? 0 : 1);
}

await main();
