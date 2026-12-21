// Conventional Commits, scoped to a package (docs/dev/design/basics/04-Git.md §1.4).
import { readdirSync } from 'node:fs';

const packages = readdirSync(new URL('./packages', import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [2, 'always', [...packages, 'deps', 'docs', 'ci']],
    'subject-case': [0],
    'body-max-line-length': [0],
  },
};
