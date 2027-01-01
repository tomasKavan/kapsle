// The form of the Analyst's answer: docs/dev/design/test-rig/03-Runs.md §6.
//
//   node scripts/rig/analysis-schema.ts
//
// Prints the JSON schema of `AnalysisFile` (`rig-analysis.ts`) as one line, for `--json-schema` of
// Claude Code. It holds no single quote, since `agent-run` puts it between two.

process.stderr.write('NotImplemented: analysis-schema\n');
process.exitCode = 1;
