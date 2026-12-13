# `@kapsle/testing` bootstrap (Coder, with Tomas)

## Done
- `packages/testing` scaffolded like the other packages: private, placeholder export, `dependencies` = `module-sdk`, `devDependencies` = `client`, `driver-kit`, `modbus-kit` (the type-only edges that are on disk). Root `tsconfig.json` references it; `node_modules/@kapsle/testing` linked by hand and `package-lock.json` updated with `npm install --package-lock-only`.
- `.dependency-cruiser.cjs`: `testing` in `WORKSPACE_DEPS`; new `TYPE_ONLY_DEPS` (client, driver-kit, driver-main, line-kit, modbus-kit) with rule `type-only-testing` and a manifest check (devDependencies, never dependencies); rule `testing-only-from-tests`; every package but `simulator`, `rig` and `testing` may import `testing`.
- Checked with probe files (removed again): runtime import of driver-kit from testing fails, `import type` passes; non-test source importing testing fails; a test file in `main` passes; a test file in `simulator` fails.
- build, lint, layering exit 0; `npm test` exits 0 (no tests yet).

## Open — design problem found, not fixed (docs are not the coder's)
- basics/03 §1.1.6 says type-only imports keep the package graph free of cycles. True for dependency-cruiser, not for TypeScript project references: `testing` needs `references` to the packages whose types it imports, and those packages' tests (inside their composite build) need a reference to `testing` — `tsc -b` refuses a cycle. First hits: `module-sdk` tests using `FakeClock`, `driver-kit` tests if `FakeRemoteLink` imports driver-kit types.
- Proposed fix for Tomas: test files leave the composite builds (`exclude` in each package tsconfig) and are typechecked in one root project, `tsconfig.test.json`, `noEmit`, after the build; eslint's type-aware config follows it.
