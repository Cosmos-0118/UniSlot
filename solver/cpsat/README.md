# UniSlot Python CP-SAT Solver

Python worker package (`solve.py`) using **Google OR-Tools CP-SAT**, invoked over JSON stdin/stdout by the UniSlot Node.js CLI (`src/modules/scheduling/solver/cpsatBridge.ts`).

For the full scheduling specification and solver pipeline, see [../../docs/scheduling-rules.md](../../docs/scheduling-rules.md) and [../../docs/solver-architecture.md](../../docs/solver-architecture.md).

---

## Setup

From the repository root:

```bash
npm run setup:cpsat
npm run unislot -- doctor
```

This creates an isolated virtual environment at `solver/cpsat/.venv` using Python 3.11–3.13 (preferring 3.12) and installs `requirements.txt` (`ortools` and transitive dependencies).

---

## Objective & proof guarantees (`red-first-v1`)

`solve.py` optimizes three objectives in strict lexicographic order while enforcing all hard constraints (weekday domains, faculty non-collision, pinned days):

1. **Unique RED students** — minimize students with two or more courses on the same weekday (each student counted once).
2. **Weighted clash pairs** — minimize total colliding `(student, course A, course B)` pairs among RED-optimal solutions.
3. **Weekday balance & parallel excess** — smooth daily attendance across active weekdays.

### Proof metadata

- `proven_optimal` is `true` only when CP-SAT proves the minimum RED student count with **zero** integer incumbent-to-bound gap (`red_gap == 0`).
- `proven_levels` lists certified levels in priority order (`red_students`, `clash_weight`, `balance_and_parallel`).
- `red_bound` / `red_gap` describe the primary RED proof; `clash_bound` / `clash_gap` describe the secondary pair-cost proof conditional on the Phase 1 RED optimum.

---

## Direct invocation (debugging & benchmarks)

Normally invoked automatically by the CLI, `solve.py` can also be run directly against a JSON payload:

```bash
# Windows
solver/cpsat/.venv/Scripts/python.exe solver/cpsat/solve.py --workers 8 --seed 42 < input.json

# macOS / Linux
solver/cpsat/.venv/bin/python solver/cpsat/solve.py --workers 8 --seed 42 < input.json
```

### Useful flags

| Flag | Purpose |
| --- | --- |
| `--workers <n>` | CP-SAT search workers |
| `--seed <n>` | Deterministic random seed |
| `--time-limit <sec>` | Optional wall-clock cap |
| `--absolute-gap <n>` | Stop when primary RED gap `≤ n` |
| `--prove-plateau <sec>` | Stop after `<sec>` seconds without incumbent or bound improvement |
| `--primary-only` | Run only the primary RED-first portfolio track |
| `--clash-only` | Diagnostic mode optimizing pair cost directly (sets `proven_optimal: false`) |
| `--prove` | Disable gap/plateau escapes to pursue a full optimality certificate |
