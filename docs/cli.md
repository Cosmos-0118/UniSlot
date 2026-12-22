# CLI Reference

UniSlot includes a full cross-platform terminal interface (`unislot`) powered by Node.js and Google OR-Tools CP-SAT in Python. It shares the exact `snapshot.json` schema with UniSlot Desktop, so folders exported by the CLI can be opened directly in the Windows app and vice versa.

---

## Prerequisites & setup

- **Node.js**: 22.13+, 24 LTS (recommended), or 26+
- **Python**: 3.11 – 3.13 (setup prefers 3.12; override with `UNISLOT_PYTHON_VERSION=3.12` or `UNISLOT_PYTHON=/path/to/python`)

```bash
# Install Node dependencies, create solver/cpsat/.venv with OR-Tools, and run verification checks
npm run setup -- --skip-git

# Or install only the Python CP-SAT solver environment
npm run setup:cpsat

# Check Python + OR-Tools readiness
npm run unislot -- doctor
```

> [!NOTE]
> Running `npm run setup` without `--skip-git` also synchronizes the current branch with `origin` and asks before discarding local changes. Use `--skip-git` whenever you want to keep your local checkout intact.

---

## Interactive mode

Running `npm run unislot` with no arguments opens an interactive menu with native OS file/folder pickers for every workflow:

```bash
npm run unislot
```

---

## Commands

### `solve` *(default)*

Parse an enrollment workbook, solve with CP-SAT, and write all schedule exports.

```bash
npm run unislot -- solve -i enrollment.xlsx -o ./unislot-out -y
```

| Flag | Description |
| --- | --- |
| `-i, --input <file>` | Enrollment `.xlsx` file path |
| `-o, --output <dir>` | Output directory for Excel + JSON exports |
| `--nomenclature <file>` | Optional `Nomenclature.xlsx` for program short names |
| `--seed <n>` | Reuse a prior solver seed (or pass a reproduction token interactively) |
| `--workers <n>` | Number of CP-SAT worker threads (default: all CPU cores) |
| `--portfolio <k>` | Portfolio race size (default: `0`) |
| `--time-limit <sec>` | Optional wall-clock time cap (escape hatch; may leave proof incomplete) |
| `--absolute-gap <n>` | Stop when affected-student optimality gap `≤ n` |
| `--prove-plateau <sec>` | Stop after `<sec>` seconds without incumbent or bound progress |
| `--prove` | Disable gap/plateau escapes and chase a full RED optimality certificate |
| `--saturday` / `--no-saturday` | Enable or block Saturday for mathematics courses |
| `-y, --yes` | Non-interactive mode when required paths are provided |

---

### `late`

Seat late registrations into a **frozen** prior timetable (published course weekdays never move).

```bash
npm run unislot -- late --previous ./unislot-out --late late-batch-1.xlsx -o ./unislot-out-late1 -y
```

| Flag | Description |
| --- | --- |
| `--previous <dir>` | Prior UniSlot output folder containing `snapshot.json` |
| `--late <file>` | Late enrollment `.xlsx` (either delta rows or a full updated workbook) |
| `-o, --output <dir>` | New output directory |
| `--overflow-buffer <n>` | Soft extra seats per section when using the `buffer` strategy (default: `2`) |
| `--nomenclature <file>` | Optional `Nomenclature.xlsx` |
| Solver flags | Accepts `--seed`, `--workers`, `--time-limit`, `--prove`, `--saturday` / `--no-saturday`, `-y` for any brand-new courses |

---

### `rectify`

Reconcile registration additions, drops, and new courses against a published timetable. Existing course weekdays remain pinned; only newly added courses are placed by CP-SAT.

```bash
npm run unislot -- rectify \
  --baseline enrollment-v1.xlsx \
  --rectified enrollment-v2.xlsx \
  --previous ./unislot-out \
  -o ./unislot-out-rectified -y
```

---

### `fix-course`

Surgically move one student from a wrong course to the correct course while keeping all existing course weekdays frozen. If the target course is brand new, CP-SAT places only that new course.

```bash
npm run unislot -- fix-course \
  --previous ./unislot-out \
  --register RA26XXXX0013 \
  --from 21CSC203P \
  --to 21CSC204J \
  -o ./unislot-out-fix -y
```

---

### `drop-course`

Surgically remove one `(student, course)` registration everywhere while keeping the timetable frozen.

```bash
npm run unislot -- drop-course \
  --previous ./unislot-out \
  --register RA26XXXX0013 \
  --course 21CSC203P \
  -o ./unislot-out-drop -y
```

---

### `revert`

Compare an output folder containing a mistaken edit against an earlier snapshot folder and selectively restore chosen registration changes without losing unrelated edits.

```bash
npm run unislot -- revert --edited ./unislot-out-fix --earlier ./unislot-out -o ./unislot-out-restored
```

---

### `filter`

Export a filtered `schedule.xlsx` containing only specific course codes (preserving layout and formatting).

```bash
npm run unislot -- filter -i ./unislot-out/schedule.xlsx -c 21CSC201J,21MAB204T -o ./filtered-out -y
```

---

### `name-list`

Export the current canonical enrollment roster from a UniSlot output folder (`snapshot.json`) back into UniSlot's input `.xlsx` format.

```bash
npm run unislot -- name-list --folder ./unislot-out
```

---

### `issues`

Run the data-quality audit on an enrollment `.xlsx` workbook without invoking the solver.

```bash
npm run unislot -- issues -i enrollment.xlsx
```

---

### `doctor`

Verify that the Python virtual environment, Google OR-Tools, and CP-SAT solver are installed and runnable.

```bash
npm run unislot -- doctor
```

---

## Reproduction tokens

Every CLI solve prints a compact reproduction token in the form:

```text
seed/workers/portfolio/sat    (example: 42/8/0/0)
```

The same fields are stored in `summary.json` (`repro_token`) and `snapshot.json`. Entering that token interactively — or passing `--seed 42 --workers 8` — reproduces the run configuration across machines.

---

## Development scripts

| Script | Purpose |
| --- | --- |
| `npm run unislot` | Run the CLI via `tsx` |
| `npm run setup` | Sync branch, install Node + Python solver, and verify the repo |
| `npm run setup:cpsat` | Create or repair `solver/cpsat/.venv` |
| `npm test` | Run the Vitest test suite |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run typecheck` | Type-check TypeScript (`tsc --noEmit`) |
| `npm run lint` | Lint with ESLint (`--max-warnings=0`) |
| `npm run benchmark` | Run synthetic solver benchmarks (`scripts/benchmark.ts`) |
