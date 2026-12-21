# Fixtures

Two directories, two different rules about who may edit them.

| Directory | Origin | Editable |
|---|---|---|
| [`captured/`](captured/README.md) | recorded from real hardware | **no** — measurements |
| [`handwritten/`](handwritten/README.md) | small hand-built cases | yes, with a comment saying why the case exists |

**`captured/` is read-only — [Testing §3](/docs/dev/design/basics/03-Testing.md#3-fixtures).** If a test fails
against it, the code is wrong. Formatting never touches it ([`.prettierignore`](../.prettierignore)).
