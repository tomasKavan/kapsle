# Runs

## 1. Two repositories

`kapsle` is public. A runner attached to a public repository can be reached from a fork's PR, which may change the workflow. So the runner belongs to a private repository, `kapsle-rig`.

| `kapsle` (public) | `kapsle-rig` (private) |
|---|---|
| code, rig tests, scripts (`scripts/rig`) | `rig.yml`, the runner, the secrets, run logs |
| issues, label `needs-rig`, commit status `rig` | |

`rig.yml` stays thin: it checks out `kapsle` and calls `scripts/rig`.

**GitHub App `kapsle-rig`**, installed on `kapsle` only: Issues and Commit statuses write; Contents, Pull requests and Actions read. No other App may write commit statuses. The agent workflows do not start on its events ([`07-CI`](../basics/07-CI.md) §4).

## 2. Starting a run

By the maintainer only. No schedule, no trigger from `kapsle`.

```bash
gh workflow run rig.yml -R tomasKavan/kapsle-rig -f ref=main -f suite=full
gh workflow run rig.yml -R tomasKavan/kapsle-rig -f ref=fix/87-stale-frame -f suite=rig05,rig06 -f dut=MC.02
```

`ref` is a commit or a branch of `kapsle`. `dut` is `MC.02`, `MC.03` or, by default, both. One run at a time.

| `suite` | Runs |
|---|---|
| `full` | every file of each DUT ([`02-Library`](02-Library.md) §4) |
| `soak` | the long run ([`02-Library`](02-Library.md) §4.4); the job needs a time limit of its own, the default is 6 hours |
| file names | these files, after `rig01` |

## 3. Jobs

```text
build    GitHub-hosted   takes the release files of the commit from the workflow `main`;
                         packs the rig tests with their node_modules, as one archive
rig      host            reset → self-check → for each DUT: use, clean, tests → reset
report   GitHub-hosted   §4
```

- For a branch, `build` makes the files itself: `main` has none. Such a run sets no status.
- The host builds nothing and runs no `npm`: it unpacks the archive.
- The status holds the checksum of the files ([`08-Release`](../basics/08-Release.md) §3).
- The job `rig` gets no secret of an App and no Claude token. The code it runs cannot reach them.
- Cleaning a DUT:
  ```bash
  apt-get purge -y kapsle kapsle-unipi
  rm -rf /etc/kapsle /var/lib/kapsle /usr/lib/kapsle
  ```
- A failure on one DUT does not stop the tests of the other.
- `rig01` then installs the two packages with `apt-get install ./*.deb`.
- The archive for `report`: test results, self-check, and for each DUT the journal of `kapsle`, `kapsle config check` and the versions.
- The last step is `reset`, also after a failure. A run that died is cleaned by the reset of the next one.

## 4. Results

| Result | Commit status `rig` | `needs-rig` | Bug |
|---|---|---|---|
| full run of both DUTs, a commit on `main`, green | `success` | removed, §5 | no |
| the same, red | `failure` | stays | yes, §6 |
| part of the suite, one DUT, `soak`, or another branch | none | stays | only when the commit is on `main` |
| rig broken | none | stays | no; the run is red |

## 5. `needs-rig`

The label marks a Task whose change must be seen on hardware. It triggers nothing and does not block the merge.

```text
set       by the Planner or the maintainer, when the Task touches
          driver-onboard, unipi, driver-modbus-io, modbus-kit, line-kit,
          driver-onewire, driver-dali or the Debian packages
kept      after the Task is closed
removed   by a green full run of both DUTs on `main` that contains the Task's merge commit,
          with the comment "Verified on the rig, <sha>"
```

```bash
gh issue list -R tomasKavan/kapsle --state closed --label needs-rig   # not yet seen on hardware
```

## 6. Bug

The **Analyst** ([`AGENTS.md`](/AGENTS.md)) reads the archive, the design and the changes since the last commit with a green `rig` status. It writes the text; `scripts/rig` creates the issue.

```markdown
## Failed
`rig06-extension-lost` on MC.02 — always (2 of 2)
Commit abc1234 · last green def5678
Expected: `$unreachable` holds IE.02 · Got: empty after 30 s

## Evidence
the log lines that matter

## Analysis
What happens and why. Suspects: #312, #318.

## Recommendation
A) … · B) …  — A, because …
```

- One Bug per cause, not per test. At most 5 per run; the rest is listed in the last one.
- An open Bug with the same cause gets a comment instead.
- Label `rig`. `Dev process` stays empty, which means `Manual`: agents do nothing until the maintainer releases it.
- The issue is public. `scripts/rig` replaces the addresses, host names and serial numbers of the rig before it posts.
- If the Analyst fails, the Bug is opened with the first two sections only.

## 7. Release gate

`release` prepares only a commit whose status `rig` is `success`, and only the files with the checksum in that status ([`08-Release`](../basics/08-Release.md) §3–§4).

- The status covers the full run. Soak and the checks by hand ([`02-Library`](02-Library.md) §4.4–§4.5) are the maintainer's to confirm before he tags. A fix after the soak repeats the full run; he decides about the soak.
- A prerelease has no such gate.

If the rig itself is broken, the maintainer may set the status by hand and says why:

```bash
gh api -X POST repos/tomasKavan/kapsle/statuses/<sha> -f context=rig -f state=success \
  -f description='by hand: relay board broken, rig02-rig05 checked · files <checksum>'
```
