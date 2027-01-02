// The form of the Analyst's answer: docs/dev/design/test-rig/03-Runs.md §6.
//
//   node scripts/rig/analysis-schema.ts
//
// Prints the JSON schema of `AnalysisFile` (`rig-analysis.ts`) as one line, for `--json-schema` of
// Claude Code. It holds no single quote, since `agent-run` puts it between two.
import { z } from 'zod';

import { AnalysisFile } from './rig-analysis.ts';

// draft-7: the version most validators know without a setting
const schema = JSON.stringify(z.toJSONSchema(AnalysisFile, { target: 'draft-7' }));
if (schema.includes("'")) throw new Error(`the schema holds a single quote: ${schema}`);
process.stdout.write(`${schema}\n`);
