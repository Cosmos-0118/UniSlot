# UniSlot Desktop

Native Windows desktop application for UniSlot: **Tauri 2 + React 19 + Tailwind CSS 4**, backed by a **Rust** scheduling/workflow core and a self-contained **.NET 10 Google OR-Tools CP-SAT** sidecar prover.

For user workflows, scheduling rules, and solver internals, see [../docs/getting-started.md](../docs/getting-started.md) and [../docs/solver-architecture.md](../docs/solver-architecture.md).

---

## Installing and updating

Users need nothing beyond 64-bit Windows 10 or 11: the setup carries the app, the solver with its .NET and Visual C++ runtimes, and the WebView2 bootstrapper (a PC that lacks the WebView2 runtime needs internet during setup to download it).

The installed app checks this repository's GitHub releases at start-up and every six hours (also **Check for updates** in the sidebar). It downloads the new `UniSlot_<version>_x64-setup.exe`, verifies the SHA-256 GitHub lists for it, installs it and reopens. To ship an update, raise the version in `tauri.conf.json`, `package.json` and `Cargo.toml`, then push a `v<version>` tag.

## Build prerequisites

- **Windows 10 / 11 (x64)** with WebView2 Runtime
- **Rust** toolchain (`x86_64-pc-windows-msvc`)
- **.NET 10 SDK** (for building the self-contained `unislot-solver.exe` sidecar)
- **Node.js 22+**

---

## Develop & build

Run all commands from `desktop/`:

```powershell
npm install
npm run app:dev       # publishes unislot-solver.exe sidecar, then starts Tauri with hot reload
npm run app:build     # publishes sidecar + builds release binary and NSIS installer
```

### Output artifacts

- **Windows installer (NSIS)**: `src-tauri/target/release/bundle/nsis/UniSlot_1.0.1_x64-setup.exe`
- **Portable executable**: `src-tauri/target/release/unislot.exe` *(keep `unislot-solver.exe` alongside it)*
- **Optional MSI bundle**: `npx tauri build --bundles msi` *(requires the Windows "VBScript" optional feature)*

---

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start Vite frontend dev server only (`http://localhost:1420`) |
| `npm run build` | Type-check (`tsc --noEmit`) and build frontend assets (`dist/`) |
| `npm run sidecar` | Publish self-contained .NET 10 CP-SAT sidecar to `src-tauri/binaries/` |
| `npm run app:dev` | Build sidecar and launch `tauri dev` |
| `npm run app:build` | Build sidecar and package production installer via `tauri build` |
| `npm test` | Run Rust unit and integration tests (`cargo test`) |

---

## Testing

```powershell
npm run sidecar       # required once, and after editing solver-sidecar/
cargo test --release --manifest-path src-tauri/Cargo.toml -- --nocapture
```

`tests/real_data.rs` benchmarks against a local real-world snapshot when present (`UNISLOT_REAL_SNAPSHOT` overrides the path) and skips automatically if absent.

---

## Architecture overview

| Directory | Role |
| --- | --- |
| `src/` | React 19 UI: Import & Issue Browser, live `SearchNetwork` Solve panel, Timetable, Clashes, Students, Late & Rectify, History timeline, Nomenclature editor, Export modal, 23 themes |
| `src-tauri/src/domain/` | Core data types (`snapshot.json` v2 parity with CLI), section splitting (`>64` → `≤60`), program nomenclature |
| `src-tauri/src/excel/` | `.xlsx` ingestion & audit (`calamine`) and formatted workbook exports (`rust_xlsxwriter`) |
| `src-tauri/src/solver/` | 4-stage pipeline: `kernel.rs` (peeling/components), `anneal.rs` (`rayon` warm-start), `cpsat.rs` (sidecar bridge), `balance.rs` (load smoothing), `audit.rs` (hard-constraint verifier) |
| `src-tauri/src/workflow/` | Solve, late enrollment, rectify, surgical edits, selective restore, persistent non-destructive version history (`%APPDATA%\in.edu.srmist.unislot\history`) |
| `solver-sidecar/` | Self-contained .NET 10 C# Google OR-Tools CP-SAT exact prover (`Program.cs`) communicating via stdin/stdout NDJSON |
