# `fixtures/handwritten/`

Small hand-built cases: a malformed frame, a config file exercising one validation error, a
definition that must be rejected.

Editable, unlike [`captured/`](../captured/README.md) —
and therefore the place where an agent can quietly weaken a test. So: **every fixture here carries a
comment saying why it exists**, ideally naming the finding or issue it came from. A fixture nobody
can justify is a fixture nobody can safely change.

Prefer captured data whenever it can express the case. Hand-built data asserts what
we believe; captured data asserts what the hardware did.

See [Testing §3](/docs/dev/design/basics/03-Testing.md#3-fixtures).
