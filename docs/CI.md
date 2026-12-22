# CI/CD

## What runs when

| Trigger | What runs |
| --- | --- |
| Pull request to `main` | Only the jobs the changed files need (below) |
| Push to `main`, manual run | Everything |
| Tag `v1.2.3` | Version check, everything with fresh sidecar and app builds, then the GitHub release |

A newer push to a pull request cancels its older run.

| Changed files | CLI | Python | Frontend | Core tests | Installer |
| --- | :-: | :-: | :-: | :-: | :-: |
| `*.md`, `docs/`, `LICENSE`, `.gitignore` | | | | | |
| `src/`, `cli/`, `tests/`, root Node config | ✓ | | | | |
| `solver/cpsat/` | ✓ | ✓ | | | |
| `desktop/src/`, Vite and TS config | | | ✓ | | |
| `desktop/package*.json` | | | ✓ | | ✓ |
| `src-tauri/{src,tests,assets}/` | | | | ✓ | |
| Cargo, Tauri config, capabilities, sidecar | | | | ✓ | ✓ |
| Icons | | | | | ✓ |
| `ci.yml`, `scripts/ci/`, anything unlisted | ✓ | ✓ | ✓ | ✓ | ✓ |

The rules live in [`scripts/ci/plan.mjs`](../scripts/ci/plan.mjs), tested by `tests/ci/plan.test.ts`.
An ordinary source change skips the installer on the pull request; the push to `main` builds it.

## Where it runs

```
plan ─┬─ CLI            (Linux)
      ├─ Python solver  (Linux)
      ├─ Frontend       (Linux)
      └─ Solver sidecar (Windows) ─┬─ Core tests (Windows)
                                   └─ Installer  (Windows)
                                                         → CI result
```

Each job has its own machine. The sidecar is built once, cached by its sources, and handed to both
Windows jobs. Rust and package downloads are cached too.

## Setup on GitHub

In branch protection for `main`, require the **CI result** check only. Skipped jobs are normal.

## Releasing

Set the same version in `desktop/src-tauri/tauri.conf.json`, `desktop/src-tauri/Cargo.toml` (and
`Cargo.lock`) and `desktop/package.json` (and its lock), merge to `main`, then:

```sh
git tag v1.0.0
git push origin v1.0.0
```

The release gets the setup `.exe` and `SHA256SUMS.txt`, with a build provenance attestation.
The installer is not code-signed, so Windows SmartScreen warns on first run.
