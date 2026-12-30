// The program `dist/autogen.js` (14 §4). Importing it runs it; tests import `run-autogen.js`.
import { nodeAutogenSystem } from './node-autogen-system.js';
import { runAutogen } from './run-autogen.js';

process.exitCode = await runAutogen(process.argv.slice(2), nodeAutogenSystem());
