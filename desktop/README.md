# UniSlot Desktop

Windows app: Tauri 2 + React, a Rust core, and a self-contained .NET CP-SAT prover.
Specification: [../docs/WINDOWS-APP-SPEC.md](../docs/WINDOWS-APP-SPEC.md).

## Build

Needs Rust (MSVC), .NET 10 SDK, Node and WebView2.

```sh
npm install
npm run app:dev     # publish the solver, then run the app with hot reload
npm run app:build   # publish the solver, then build the installer
```

Installer: `src-tauri/target/release/bundle/nsis/UniSlot_1.0.0_x64-setup.exe`.
Without installing: `src-tauri/target/release/unislot.exe` (keep `unislot-solver.exe` beside it).

An MSI (`npx tauri build --bundles msi`) additionally needs the Windows "VBScript" optional feature.

## Test

```sh
npm run sidecar     # once, and after editing solver-sidecar/
cargo test --release --manifest-path src-tauri/Cargo.toml -- --nocapture
```

`tests/real_data.rs` benchmarks the real college workbook and is skipped when that file is absent
(`UNISLOT_REAL_SNAPSHOT` overrides the path). It prints aggregate numbers only.
