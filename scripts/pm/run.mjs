// The Project manager. Run by the workflow `pm` (07-CI.md §1).
//
//   node scripts/pm/run.mjs run               read the issues, decide, act
//   node scripts/pm/run.mjs restart <issue>   `needs-human` was removed: start the stage again
//   node scripts/pm/run.mjs role <stage>      print the role of a stage
//   node scripts/pm/run.mjs gate <issue>      exit 1 unless a stage job may work on the Task
//   node scripts/pm/run.mjs count fix <issue> <test> | count suite|coverage <issue>   the Coder's report of a fix, a suite run or a coverage return
//   node scripts/pm/run.mjs set-stage <issue> <stage>   set the `Stage` field (the stage jobs' last act)
//
// Environment: GITHUB_REPOSITORY, GH_TOKEN (the token of `kapsle-agent`),
// PM_DRY_RUN=true to print the actions without doing them.

import { ROLE_OF, STAGES, plan, restart, whyNotStage } from './core.mjs';
import { execute, loadChain, loadSnapshot, makeApi, recordCount } from './github.mjs';

async function main() {
  const [mode, arg, arg2] = process.argv.slice(2);
  if (mode === 'role') {
    if (!ROLE_OF[arg]) process.exit(2);
    console.log(ROLE_OF[arg]);
    return;
  }
  const api = makeApi({ repo: process.env.GITHUB_REPOSITORY, token: process.env.GH_TOKEN });
  const dry = process.env.PM_DRY_RUN === 'true';
  if (mode === 'count') {
    // count fix <issue> <test> | count suite|coverage <issue>: the Coder's report (06-Pipeline §4)
    const [, kind, issue, test] = process.argv.slice(2);
    if (!['fix', 'suite', 'coverage'].includes(kind) || !issue || (kind === 'fix' && !test))
      process.exit(2);
    const { message, stop } = await recordCount(api, Number(issue), kind, test);
    console.log(message);
    process.exit(stop ? 3 : 0);
  }
  if (mode === 'gate') {
    const why = whyNotStage(Number(arg), await loadChain(api, Number(arg)));
    if (why) console.error(`::error title=gate::${why}`);
    process.exit(why ? 1 : 0);
  }
  if (mode === 'set-stage') {
    if (!STAGES.includes(arg2)) {
      console.error(`stage must be one of ${STAGES.join(', ')}`);
      process.exit(2);
    }
    console.log(await execute(api, { type: 'setStage', issue: Number(arg), stage: arg2 }, []));
    return;
  }

  let issues;
  let actions;
  if (mode === 'run') {
    issues = await loadSnapshot(api);
    actions = plan(issues);
  } else if (mode === 'restart' && arg) {
    issues = await loadChain(api, Number(arg));
    const task = issues.find((i) => i.number === Number(arg));
    actions =
      task && task.type === 'Task' && !task.labels.includes('needs-human') ? restart(task) : [];
  } else {
    console.error(
      'usage: run.mjs run | restart <n> | role <stage> | gate <n> | set-stage <n> <stage>',
    );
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
