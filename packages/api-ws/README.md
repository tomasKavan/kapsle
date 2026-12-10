# `@kapsle/api-ws`

Our own WS and HTTP surface.

A stateless translator: it holds no state and caches no readings. Its **public schema names no driver
type**, so a new driver adds data and never schema. Serves the `ui` at `/` when `ui: true`, which
is why its reserved route prefixes are chosen once and then fixed.

**Must not depend on:** any driver, `main`, `modbus`, `hw-definitions`.
