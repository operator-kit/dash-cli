# Project workflow

This document describes the intended branch, CI, and release workflow for
maintainers of `dashcli`.

## Branch model

The project uses a two-branch integration model:

- `develop` is the active development branch.
- `main` is the release branch.

Create feature and fix branches from `develop`, then open pull requests back
into `develop`. Squash-merge those pull requests once CI is green.

When `develop` is ready to release, open a release pull request from `develop`
to `main`. Merge release PRs with a merge commit so the release boundary remains
visible in history.

This repository now has both `main` and `develop`. Keep `develop` as the
default development target for feature and fix work. If the GitHub default
branch still points at `main`, update that repository setting before enforcing
branch rules.

## CI

CI lives in `.github/workflows/ci.yml`.

It runs on:

- every pull request
- pushes to `develop`
- pushes to `main`
- manual `workflow_dispatch` runs

For code changes, CI runs:

```sh
npm ci
npm run typecheck
npm run build
npm test
npm run test:coverage
npm pack --dry-run
npm run test:e2e
npm run test:shells
```

When those pass, the `shells` job runs `npm test` and the shell integration tests
on GitHub's macOS and Windows machines, using the packed tarball. Both are free
for public repositories.

`npm pack --dry-run` is part of CI to show what would be published. The `files`
list in `package.json` limits the package to `dist`, plus the README, LICENSE and
`package.json` that npm always includes. `prepack` rebuilds `dist` first, so a
stale build cannot be published.

All runtime libraries are bundled into `dist/index.js`, so they belong in
`devDependencies`. Anything in `dependencies` would be downloaded by users and
never loaded.

`npm run test:e2e` packs the repository, installs the tarball globally in a clean
Docker image, and exercises the installed `dashcli` binary against an isolated `$HOME`. The e2e suite focuses
on command-line routes that do not launch the TUI, including shortcut CRUD,
direct trigger execution, setup, and uninstall behavior. CI runs it on Node 20,
22 and the pinned 24 release, matching the `engines` range.

CI reads the Node.js version from `.nvmrc`. Keep that file pinned to an exact
version so npm lockfile behavior does not drift as new Node patch releases ship.

## Tests

Vitest is configured in `vitest.config.mjs` for tests under `src/**/*.test.ts`
and `src/**/*.test.tsx`.

The initial test suite has been added, so `npm test`, `npm run test:coverage`,
and `npm run test:watch` should fail when no tests are found. Do not reintroduce
Vitest's `--passWithNoTests` flag unless there is a deliberate, documented
reason.

Coverage should include all source files under `src/**/*.{ts,tsx}`, not only
files imported by tests. Keep test files and local test helpers such as
`src/test/**` excluded from coverage.

## End-to-end tests

Run Docker e2e tests locally with:

```sh
npm run test:e2e
```

The Docker flow builds and packs with the Node.js version pinned in the e2e
Dockerfile, then installs the tarball in a second image and verifies the real
`dashcli` entrypoint. Set the `NODE_VERSION` build argument to install and run it
on another version. It sets `HOME=/tmp/dash-home` inside the container so config files,
shortcuts, history, debug logs, shell profile edits, and `last-command` writes
cannot touch the host machine.

The e2e suite intentionally avoids full TUI navigation. TUI behavior is covered
primarily by Ink component tests, while Docker e2e covers CLI command behavior
and the shell-facing side effects that are difficult to validate with unit
tests alone.

## Shell integration tests

`npm run test:shells` covers the functions that `dashcli --setup` adds to a
shell profile. It installs the packed tarball in a container, runs setup, then
loads the resulting profile in real bash, zsh and PowerShell 7 shells. The tests
check that the shell changes directory, that arguments survive, that the project
picker works in a pseudo-terminal, and that setup and uninstall leave the rest of
the profile alone.

These tests record behaviour that already works across platforms. Treat a failure
as a regression in the change, not as a reason to update the test.

The container recreates npm's Windows folder layout for PowerShell, but it is
still Linux. CI also runs these tests on macOS (bash 3.2, zsh and PowerShell 7) and
Windows. To try Windows changes before pushing, use the VM below. CI doesn't cover
WSL, so run `npm run test:wsl` before a release.

## Windows test VM

`npm run test:windows` runs the same shell tests in Windows PowerShell 5.1,
PowerShell 7 and Git Bash, inside a local Windows Server VM. It needs Linux with
KVM, `qemu-system-x86_64`, `genisoimage` and Docker. Build the VM once:

```sh
export DASH_WINDOWS_VM_DIR=/path/with/space  # default: ~/.cache/dash-windows-vm
e2e/windows/vm.sh build
```

Building downloads about 6 GB and accepts Microsoft's evaluation terms for Windows
Server 2025. The evaluation lasts 180 days. To renew it, delete `base.qcow2` and
build again.

Each test run boots a throwaway copy of the disk, so runs always start clean. Test
runs have no network access apart from SSH, which only listens on `127.0.0.1`. Use
`e2e/windows/vm.sh shell` to open a PowerShell prompt in a throwaway copy.

### WSL

`npm run test:wsl` runs the shell tests in bash, zsh and PowerShell 7 inside Ubuntu,
in WSL 2 on the same VM. Add WSL to the VM once:

```sh
e2e/windows/vm.sh build-wsl
```

This downloads about 750 MB and keeps a second disk, `wsl.qcow2`, that builds on
`base.qcow2`. After rebuilding the base disk, delete it and build it again. The
computer must allow nested virtualization, which
`/sys/module/kvm_*/parameters/nested` shows.

### Safety

On Windows the tests overwrite the user's shell profiles and Dash settings. They
refuse to start unless `DASH_TEST_DISPOSABLE=1` is set, so only set it on a
machine that can be thrown away.

## Testing without touching your machine

`npm run test:docker` runs the type check, unit, e2e and shell tests in
containers. Use it if you have Dash installed locally, because a linked install
runs this repository's `dist/index.js`.

## Docs-only changes

CI should always start, even for documentation-only changes. Workflow-level path
filters can leave required checks pending on GitHub, so the workflow performs an
internal changed-file check instead.

When every changed file is Markdown (`*.md`), CI exits successfully without
running the test commands. If any non-Markdown file changed, the full checks run.

## CI security

The CI workflow should stay conservative:

- use `npm ci`, not `npm install`. The exceptions are the packed tarball and
  `node-pty`, a Windows test tool with a pinned version and no install scripts
- commit `package-lock.json`
- use `permissions: contents: read` by default
- do not use `pull_request_target` for test workflows
- pin GitHub Actions to full commit SHAs

When updating pinned actions, resolve the release tag to its commit SHA and
update the comment beside the `uses:` line.

## Release process

Publishing a GitHub release publishes the package to npm, through
`.github/workflows/npm-publish.yml`.

1. Open a release pull request from `develop` to `main`. Set the version with
   `npm version <version> --no-git-tag-version`, rebuild `dist`, and include
   release notes.
2. Wait for CI to pass, then merge with a merge commit.
3. Create a GitHub release from `main` with the tag `v<version>`, such as `v1.0.1`.

The workflow then:

- stops if the tag doesn't match the version in `package.json`, or if a stable
  version isn't on `main`
- packs the package once, installs it and runs it
- runs all of CI, including macOS and Windows
- publishes that same file, unless the version is already on npm

### Beta releases

Use a version such as `1.1.0-beta.1` and a tag such as `v1.1.0-beta.1`. Betas can
come from any branch. Tick "Set as a pre-release" on GitHub. They are published
under npm's `beta` tag, so only people who ask for them get them:

```sh
npm install -g @operatorkit/dashcli@beta
```

### npm setup

The workflow uses npm trusted publishing, not a stored `NPM_TOKEN`. npm only
accepts a trusted publisher for a package that already exists, so the first version
has to be published by hand.

After that, someone who can publish the package sets it up once, with npm 11.15 or
newer and two-factor authentication:

```sh
npm trust github @operatorkit/dashcli --file npm-publish.yml --repo operator-kit/dashcli --allow-publish
```

Do this shortly before a release, because npm drops a new setup that isn't used
within two days. If the workflow file is renamed, set it up again.

Keep the `publish` job free of checkouts, installs and caching. It is the only job
that can publish, so nothing else should run in it.
