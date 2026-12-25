---
'@kapsle/main': patch
---

Add the runner that hosts an instance in a worker thread or a child process (`createRunnerFactory`, `Runner`, `createWorkerHandle`, `WorkerHandle`) and `FakeWorkerHandle` in `@kapsle/main/testing`. A crashed or hung instance is terminated, and a crashed one has its links closed and its socket path freed.
