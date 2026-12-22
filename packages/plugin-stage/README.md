# `@kapsle/plugin-stage`

Builds and stages plugin generations: the `npm` run, its checks and the lock; `sync` and `rollback`. Used by `main` and `driver-main`. Design: [04 §9.3](/docs/dev/design/kapsle/04-Plugins.md).

**Must not depend on:** anything of ours except `module-sdk`.
