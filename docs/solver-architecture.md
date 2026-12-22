# Solver Architecture

UniSlot provides two implementations of the exact same scheduling problem and snapshot schema:

- **Desktop engine (`desktop/`)**: Rust core + self-contained .NET 10 Google OR-Tools CP-SAT sidecar (`unislot-solver.exe`).
- **CLI engine (`src/` + `solver/cpsat/`)**: TypeScript orchestrator + Python Google OR-Tools CP-SAT worker (`solve.py`).

Both target the same `red-first-v1` lexicographic objective and emit compatible `snapshot.json` and `summary.json` artifacts.

---

## 1. The 4-stage Desktop solver pipeline

Located in `desktop/src-tauri/src/solver/` and `desktop/solver-sidecar/Program.cs`:

```mermaid
flowchart LR
    S0[Canonical Roster] --> S1[Stage 1: Kernelize<br/>kernel.rs]
    S1 --> S2[Stage 2: Parallel Anneal<br/>anneal.rs]
    S2 --> S3[Stage 3: CP-SAT Prove<br/>cpsat.rs + Program.cs]
    S3 --> S4[Stage 4: Balance & Audit<br/>balance.rs + audit.rs]
```

### Stage 1 — Student grouping & exact graph kernelization (`kernel.rs`)
1. **Student grouping**: Students taking the exact same set of courses are collapsed into a single weighted `Group(courses, weight)`. A 2,000-student roster typically compresses into a few hundred unique course sets.
2. **Unavoidable clash extraction**: Students whose enrolled course count exceeds their available weekday domain contribute directly to `guaranteed_red` before search starts.
3. **Degree peeling & connected components**: Courses with fewer conflicting neighbors than their available weekday count can always be colored clash-free after the core is solved. UniSlot iteratively peels these unconstrained courses (recording an exact reconstruction stack) and splits the remaining core into independent connected components — one decomposition for Phase 1 (RED students) and one for Phase 2 (clash pair weight).

### Stage 2 — Parallel simulated annealing warm-start (`anneal.rs`)
- Runs multi-chain simulated annealing in Rust across CPU threads using `rayon` on the kernelized core, strictly enforcing faculty non-collision moves.
- Produces a high-quality starting assignment in milliseconds, which is passed to CP-SAT as a **warm-start hint** and streamed to the UI to render the live conflict graph (`SearchNetwork`).

### Stage 3 — Two-phase exact CP-SAT prover (`cpsat.rs` + `Program.cs`)
The Rust backend spawns `unislot-solver.exe` (a self-contained .NET 10 binary embedding Google OR-Tools CP-SAT), sends a single JSON request on stdin, and streams NDJSON progress events (`phase`, `incumbent`, `component_done`, `result`) on stdout. Closing stdin immediately terminates the sidecar on cancellation.

- **Phase 1 (Minimum unique RED students)**: Solves each connected component in the RED core using one-hot weekday variables `x[c, d]`, faculty `AllDifferent` / mutex constraints, symmetry-breaking chains on equivalent weekdays, and clique lower-bound cuts. Produces `phase1` objective and lower bound per component.
- **Phase 2 (Minimum clash pair weight)**: Fixes each component's RED student count to the exact Phase 1 optimum (when proven) and minimizes weighted colliding course pairs.
- If the sidecar is unavailable or hits a time limit on a component, UniSlot preserves the best feasible assignment found across CP-SAT and the annealer and records exact proof flags rather than silently claiming optimality.

### Stage 4 — Weekday balancing & hard-constraint audit (`balance.rs`, `audit.rs`)
1. **Peeled-course completion**: Places peeled courses in reverse peeling order onto clash-free weekdays that minimize weekday load deviation.
2. **Load polishing**: Applies clash-preserving weekday permutations and safe single-course moves to smooth daily attendance across Monday–Friday (or Monday–Saturday).
3. **Hard-constraint audit**: Independently verifies zero faculty collisions, valid weekday domains, complete student coverage, section caps, and exact RED/clash counts before committing the snapshot.

---

## 2. Proof certificates

Every solve records structured proof metadata in `summary.json` and `snapshot.json`:

| Field | Meaning |
| --- | --- |
| `red_proven` | `true` iff CP-SAT closed the integer gap (`objective == bound`) on **every** Phase 1 component. Certifies no timetable exists with fewer unique RED students. |
| `clash_proven` | `true` iff `red_proven` is `true` and CP-SAT closed the integer gap on every Phase 2 component. Certifies minimum clash pair weight among RED-optimal timetables. |
| `balance_proven` | `true` when weekday balance optimality was also certified. |
| `red_bound` | Proven global lower bound on unique RED students (`guaranteed_red + sum(phase1 bounds)`). |
| `clash_bound` | Proven lower bound on clash pair weight conditional on the Phase 1 RED optimum. |

> [!NOTE]
> CP-SAT returning status `OPTIMAL` is only accepted as a proof when the integer incumbent-to-bound gap is strictly zero. Any time-limited or gap-escaped run leaves the corresponding `*_proven` flag `false`.

---

## 3. CLI Python solver (`solver/cpsat/solve.py`)

The Node.js CLI delegates solving to `solver/cpsat/solve.py` over JSON IPC (`src/modules/scheduling/solver/cpsatBridge.ts`). It implements the same `red-first-v1` objective hierarchy and adds CLI-specific controls:

- **Warm-start & portfolio racing**: Supports parallel annealing warm starts and multi-worker CP-SAT portfolios (`--workers`, `--portfolio`).
- **Escape hatches**: Supports `--time-limit`, `--absolute-gap`, and `--prove-plateau` for rapid iteration, or `--prove` to disable escapes and pursue a full optimality certificate.
- **Cross-device reproducibility**: Every CLI run records a compact **reproduction token** (`seed/workers/portfolio/sat`, e.g. `42/8/0/0`) in `summary.json` and `snapshot.json`. Re-running with the same token on the same enrollment workbook reproduces the exact solver configuration.
