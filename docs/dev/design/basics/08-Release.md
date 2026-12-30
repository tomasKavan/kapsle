# Release

How a version gets from `main` to users. The rig run is in [`test-rig/03`](../test-rig/03-Runs.md), the content of the packages in [`01-Package`](01-Package.md) §3.

## 1. Overview

```text
1 maintainer  npm run release:version 0.1.0 → PR → merge
2 main        builds the release files                       the only build
3 rig         full run of these files → status `rig` with their checksum
4 maintainer  soak, checks by hand, tag v0.1.0
5 release     checks → npm: staged · GitHub release: draft   nothing public yet
6 maintainer  npm run release:finish 0.1.0                   public
```

- **What is published is what the rig tested.** Nothing is built after step 2.
- **Only the maintainer makes something public.** CI prepares.
- **A published version is never replaced.** A mistake is fixed by the next version (§7).

## 2. Version

One version for everything: all npm packages, both Debian packages, the tag.

```bash
npm run release:version 0.1.0            # scripts/release/version.mjs
npm run release:version 0.1.0-next.1     # a prerelease
```

- It writes the version to every `package.json`, to the dependencies between them and to the lock file.
- It refuses a version that is smaller than the pending changesets ask for ([`04-Git`](04-Git.md) §3).
- A final version moves the changesets into `CHANGELOG.md` and deletes them. A prerelease leaves them.
- The result is a PR, `chore(ci): release 0.1.0`.

## 3. Release files

The workflow `main` builds them for every commit and keeps them 90 days as the artifact `release-files`:

```text
kapsle-0.1.0.tgz              kapsle_0.1.0_all.deb
kapsle-unipi-0.1.0.tgz        kapsle-unipi_0.1.0_all.deb
kapsle-client-0.1.0.tgz       SHA256SUMS
kapsle-ui-sdk-0.1.0.tgz
```

A prerelease is `0.1.0~next.1` in the Debian packages: apt sorts `-next.1` after `0.1.0`, and `~next.1` before it.

**The checksum of a build** is the SHA-256 of its `SHA256SUMS`. The rig writes it into the commit status:

```text
context rig · success · "full run green · files 9f2c…"
```

A new run of `main` for the same commit makes new files, so the rig has to run again.

Published are `kapsle`, `@kapsle/unipi`, `@kapsle/client` and `@kapsle/ui-sdk` (01 §1.1). Every other package has `"private": true`, so it cannot be published by mistake. A published one names its `license` and a `repository.url` that is exactly this repository; npm refuses the upload otherwise. Every `.tgz` and `.deb` holds the text of the license.

## 4. Workflow `release`

Started by a tag `v*`. Only the maintainer can create one: a tag ruleset, since the agents' App may write to the repository.

| Job | Does |
|---|---|
| `check` | the tag is on `main` and equals the version in the files · status `rig` is `success`, set by the App `kapsle-rig` or the maintainer · its checksum is the one of `release-files` |
| `npm` | `npm stage publish <file> --tag latest` for each `.tgz` |
| `github` | a draft release with all files and the section of `CHANGELOG.md` |

- **npm login** is trusted publishing: `id-token: write`, no stored token. Each package trusts this repository, the file `release.yml` and the environment `npm`, for staging only. npm adds the provenance.
- A job that fails can run again. Nothing is public yet; a staged package can be rejected.

**Prerelease:** the version has a suffix, `v0.1.0-next.1`. The same workflow, with npm tag `next`, a GitHub prerelease and the apt suite `next`. The status `rig` is not needed, the files still come from `main`.

## 5. Making it public

On the maintainer's computer, with his logins for `npm` and `gh`:

```bash
npm run release:finish 0.1.0             # scripts/release/finish.mjs
```

1. Downloads the staged packages and compares them with `SHA256SUMS`.
2. Opens the staged packages on npmjs.com; the maintainer approves them with 2FA.
3. Publishes the draft release. Releases are immutable: afterwards neither the files nor the tag can change.
4. Starts `publish` in `kapsle-apt` (§6).
5. Waits until npm and the apt repository show the version, and says so.

It may run again at any point; what is done is skipped.

## 6. The apt repository

A public repository of its own, `kapsle-apt`, served by GitHub Pages at `https://apt.kapsle.dev`. The Pages site of this repository is the observer page.

```text
kapsle-apt: publish (manual)
  take the .deb files from the GitHub releases of kapsle, the last 5 and the last 3 prereleases
  gh release verify-asset for each
  index them, sign, deploy
```

- **The signing key exists only here,** as a secret of the environment `apt`, and offline with the maintainer. No agent and no App of `kapsle` has access to this repository.
- Every run builds the whole site from the releases. There is no state to lose.
- Suites: `stable`, `next`. `next` also holds the stable versions.
- The key is RSA 4096 and does not expire. To change it, `kapsle.asc` holds both keys and both sign for half a year.
- The address is ours, so the files can move to another host. Pages allows 1 GB and about 100 GB of traffic a month.

A user adds it once:

```bash
sudo curl -fsSLo /etc/apt/keyrings/kapsle.asc https://apt.kapsle.dev/kapsle.asc
sudo tee /etc/apt/sources.list.d/kapsle.sources <<'EOF'
Types: deb
URIs: https://apt.kapsle.dev
Suites: stable
Components: main
Signed-By: /etc/apt/keyrings/kapsle.asc
EOF
sudo apt update && sudo apt install kapsle kapsle-unipi
```

Node 24 comes from the NodeSource repository (01 §3.3.1), which the user adds the same way.

## 7. When something is wrong

| Found | Then |
|---|---|
| before the tag | fix on `main`, new files, new rig run |
| after the tag, before `finish` | reject the staged packages, delete the draft; the version is skipped |
| after `finish` | fix, next patch version. Until then `npm deprecate`, and the version goes into `withdrawn.txt` of `kapsle-apt`, whose next run leaves it out |

## 8. To check with the first prerelease

`0.1.0-next.1` is the rehearsal of everything above. It answers:

- Does `npm stage publish` take `--tag next` with trusted publishing?
- A new trusted publisher expires after 2 days without a successful publish: is staging enough, or does it need the approval?
- Can the packages be approved together on npmjs.com, or one by one?
