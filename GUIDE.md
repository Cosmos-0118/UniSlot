# UniSlot user guide

This guide explains how to install UniSlot and produce an evening timetable from an enrollment Excel workbook.

The confirmed goal is to give as many students as possible a completely
clash-free timetable: minimize unique RED students first, then conflicting
course pairs, then weekday balance and parallel excess. A student with several
overlaps still counts as one affected student. Faculty and capacity rules remain
hard constraints.

The solver implements RED-first optimization: minimize the number of unique
affected students, then weighted conflicting course pairs, then weekday load
balance and parallel excess. Certificates identify which levels are proven;
see [Constraints §2](docs/Constraints.md#2-core-objectives).

## 1. Install

You need **Node.js 22.13+ (22.x), 24.x, or 26+** and **Python 3.11–3.13**.

```powershell
cd UniSlot
npm run setup
```

`setup` fetches the `origin` GitHub remote, synchronizes the selected branch
exactly to GitHub, installs the committed Node lockfile, creates or repairs
`solver/cpsat/.venv`, installs Google OR-Tools, and verifies the doctor, tests,
and lint. If local tracked or non-ignored untracked changes exist, it asks for
confirmation before clearing them. Use `npm run setup -- --yes` only when that
reset is intentional; ignored files such as `node_modules`, `.venv`, and local
outputs are not removed by the Git cleanup unless they conflict with a tracked
path in the target branch; those collisions are shown before confirmation
(`npm ci` replaces `node_modules` as part of the Node installation).

For a Python-only repair, `npm run setup:cpsat` finds Python on PATH (including
Windows `python` / `py`), creates `solver/cpsat/.venv`, and installs Google
OR-Tools. Re-run it if you change machines or delete the venv.

**Windows tip:** `$env:UNISLOT_PYTHON=…` is PowerShell-only. In **CMD** use:

```bat
set UNISLOT_PYTHON=C:\Users\You\AppData\Local\Programs\Python\Python313\python.exe
npm run setup:cpsat
```

In **PowerShell**:

```powershell
$env:UNISLOT_PYTHON="C:\Users\You\AppData\Local\Programs\Python\Python313\python.exe"
npm run setup:cpsat
```

Prefer a local folder (not OneDrive) for the repo — synced folders often break Python venvs.

Verify:

```powershell
npm run unislot -- doctor
```

You should see the Python path, solver script, and “Ready to schedule.”

## 2. Prepare the enrollment workbook

Use an `.xlsx` file whose first sheet matches the UniSlot enrollment layout (header row + one row per student–course registration).

Required ideas:

- Student identity (register number, name, program)
- Course code and title
- Optional faculty, email, mobile

Full column rules and alternates: [docs/excel_schema.md](docs/excel_schema.md).  
Scheduling rules (Saturday for maths when enabled, plus optional allowlisted codes): [docs/Constraints.md](docs/Constraints.md).

## 3. Interactive solve (recommended)

```powershell
npm run unislot
```

What happens:

1. **File picker** — choose the enrollment `.xlsx` (macOS / Windows / Linux dialogs).
2. **Saturday policy** — confirm whether maths may use Saturday, then optionally enter extra course codes (comma-separated) that may also use Saturday even if maths Saturday is off.
3. **Parse** — row counts, students, courses.
4. **CP-SAT search** — a single Clack spinner line plus step checkpoints. Example:

   ```text
   ◇  ▲ UniSlot · terminal CP-SAT scheduler
   ◆  1/3 RED · RED 12 · bound 10 · gap 2 · proving · 2m 05s
   ◆  1/3 RED · RED 12 · proven minimal
   ◆  2/3 Clash · clash 18 · proving · 2m 40s
   ```

   - **1/3 RED** — prove the minimum number of unique students with a same-day conflict.
   - **2/3 Clash** — minimize weighted conflicting course pairs among timetables tied at the minimum RED count.
   - **3/3 Balance** — soft load balance and parallel comfort after RED and pair cost are fixed.
   - **clash / RED** — best solution found so far.
   - **proving** — no better value for the active objective has been found recently; the solver is closing that level's proof. This can take a while on large enrollments; the clock still advances.
   - **gap / bound** — when shown, distance between the active objective's incumbent and its lower bound.

   One spinner, no fullscreen animation — piped/CI logs (`-y`, non-TTY) show the same lines without color. Result summaries use one `note` panel shape.

5. **Result panel** — status (`OPTIMAL` / `FEASIBLE`), clash weight, RED-student count, and which lexicographic levels are proven.
6. **Output folder** — optional folder picker, or default `./unislot-out/`.

Cancel anytime with **Ctrl+C**.

## 3b. Issue Finder (enrollment data quality)

Before scheduling, audit the enrollment workbook for data-quality problems — no solver run.

```powershell
npm run unislot
# then choose "Find issues in enrollment file"
```

Or non-interactively:

```powershell
npm run unislot -- issues -i path\to\enrollment.xlsx -y
```

Findings are grouped in the terminal:

| Category | Meaning |
|----------|---------|
| Schema | Empty file / missing required columns |
| Missing fields | Empty program, register number, name, course code, or title |
| Duplicates | Same student + course more than once |
| Faculty | Multiple faculty names for one course code |
| Identity | Same register with conflicting names, or same course code with conflicting titles |
| Enrollment | Student left with no courses after dedupe |

Exit code `0` if there are no blocking errors (warnings alone are OK — Create schedule still drops duplicates). Exit `1` when blocking errors must be fixed first.

## 4. Non-interactive solve

Useful for scripts and CI:

```powershell
npm run unislot -- solve `
  -i path\to\enrollment.xlsx `
  -o path\to\output-dir `
  -y
```

| Flag | Meaning |
|------|---------|
| `-i, --input <file>` | Enrollment `.xlsx` |
| `-o, --output <dir>` | Export directory |
| `-y, --yes` | Skip interactive prompts when paths are given |
| `--saturday` / `--no-saturday` | Allow or block Saturday for maths |
| `--saturday-codes <list>` | Extra course codes allowed on Saturday (comma-separated), independent of maths |
| `--seed <n>` | Reuse a prior run seed (skips seed prompt; works with `-y`) |
| `--workers <n>` | CP-SAT workers for the prove phase (default: all CPUs) |
| `--portfolio <k>` | Multi-seed RED-first race before prove (default: `0`; `k>0` enables but breaks seed reproducibility) |
| `--time-limit <seconds>` | Stops early; may return an audited schedule without proving RED optimality |
| `--absolute-gap <n>` | Stop the primary RED proof when its incumbent-to-bound gap is at most `n` students |
| `--prove-plateau <seconds>` | Stop proving the active objective after its incumbent and bound plateau for this long |

Omit `--time-limit`, `--absolute-gap`, and `--prove-plateau` for an unbounded prove-to-optimal run. Before CP-SAT search, UniSlot runs a multi-chain simulated-annealing warm start (worker threads; reproducible from seed/chains/moves) and injects structural RED/clash lower bounds as model cuts. Gap and plateau controls apply to the primary RED phase.

**Seeds / reproduction tokens:** Each run prints a reproduction token `seed/workers/portfolio/sat` (e.g. `77/8/0/0`) and stores the same fields in `summary.json` / `snapshot.json` (`repro_token`, `seed`, `workers`, `portfolio`, `allow_saturday_for_math`). To reproduce the same schedule:

Interactive: answer yes to the seed prompt and paste the full token.

Or with flags:

```powershell
npm run unislot -- solve -i enroll.xlsx -o .\out -y --seed 12345 --workers 8
```

Use the same `--workers` as the original run. Keep `--portfolio 0` (the default) and omit `--time-limit` / `--prove-plateau` / `--absolute-gap`. With `-y` and no `--seed`, a fresh seed is generated automatically.

### Cross-device reproduction

The token's `workers` field overrides the current machine's CPU count, so entering `77/8/0/0` on any device uses 8 workers. Also match:

- Same enrollment input file
- Same OR-Tools version and Python minor (`npm run setup:cpsat` pins them; check `ortools_version` / `python_version` in `summary.json`)
- No time/plateau/gap escapes

A plain seed number alone is still accepted, but the CLI warns that workers will default to this machine's CPU count and may not reproduce.

When a seed is set, CP-SAT uses interleaved deterministic search so multi-worker solves are reproducible. A portfolio race (`--portfolio k` with `k>0`) uses a wall-clock budget and will not reproduce from seed alone.

## 5. Reading the outputs

| File | Use it for |
|------|------------|
| `schedule.xlsx` | Official timetable (day, time, section, faculty, enrollment) |
| `clash-report.xlsx` | Who is RED and which courses clash |
| `course-emails.xlsx` | Per-course email lists |
| `snapshot.json` | Full run state for tooling |
| `summary.json` | Quick metrics |

In `summary.json`, the important fields are:

- `status` — solver status string
- `repro_token` — compact `seed/workers/portfolio/sat` string to paste when prompted
- `seed` — run seed (reuse with `--seed` or the full token to reproduce)
- `workers` — CP-SAT worker count used (match on rerun)
- `portfolio` — portfolio race size (`0` = off)
- `allow_saturday_for_math` — whether Saturday was enabled for maths
- `saturday_extra_course_codes` — optional comma-entered course codes independently allowed on Saturday
- `ortools_version` / `python_version` — toolchain used (match for cross-device repro)
- `clash_weight` — total monochrome conflict weight
- `red_students` — students with at least one clash
- `objective_policy` — `red-first-v1` for new snapshots and summaries. Older folders without this field retain their historical objective and certificate meanings.
- `proven_optimal` — `true` means the primary objective, unique RED-student count, is proven minimal. A CP-SAT `OPTIMAL` status alone is insufficient if a configured gap limit leaves a nonzero integer gap.
- `proven_levels` — proven levels in priority order: `red_students`, `clash_weight`, `balance_and_parallel`.
- `red_bound` / `red_gap` — lower bound and remaining gap for the primary RED proof.
- `clash_bound` / `clash_gap` — pair-cost lower bound and gap conditional on fixing the minimum RED count.
- `lower_bounds` — structural notes (e.g. clique larger than 6 weekdays ⇒ zero-clash impossible)

If lower bounds say zero-clash is impossible, a positive clash weight is not a
solver failure. `proven_optimal: true` certifies the minimum RED count;
`proven_levels` shows whether pair cost and load objectives are also proven.
`--clash-only` is a pair-cost diagnostic and deliberately leaves
`proven_optimal` false. `--primary-only` selects the RED-first portfolio run.

## 6. Solver progress phases (detail)

| Phase | Goal |
|-------|------|
| Warm start | Multi-chain annealing (RED → clash → balance), pins honoured → CP-SAT hints; never worse than DSATUR |
| Portfolio race | Optional (`--portfolio k`); multi-seed RED-first race — wall-clock, not seed-reproducible |
| Building model | Encoding courses, conflict edges, faculty, students into CP-SAT |
| 1/3 Minimizing RED | Lex level 1 — prove minimum unique RED-student count |
| 2/3 Minimizing clashes | Lex level 2 — among RED-optimal schedules, minimum weighted pair cost |
| 3/3 Balancing weekdays | Lex level 3 — soft balance / parallel comfort |
| Serialising workbooks | Writing Excel + JSON |

Long stretches on **proving** with an unchanged active-objective value are normal: CP-SAT is verifying that nothing better exists at that lexicographic level.

## 7. Troubleshooting

| Problem | What to try |
|---------|-------------|
| `OR-Tools venv not found` | `npm run setup:cpsat` |
| Wrong / missing Python | Re-run `npm run setup:cpsat`. On Windows, set `UNISLOT_PYTHON` to `python.exe` (CMD: `set UNISLOT_PYTHON=…`, PowerShell: `$env:UNISLOT_PYTHON="…"`) then re-run setup |
| `filename… syntax is incorrect` when setting env | You used PowerShell `$env:…` inside **CMD** — use `set UNISLOT_PYTHON=…` instead |
| Setup fails under OneDrive | Move/clone the repo to a local path (e.g. `C:\Users\You\Developer\UniSlot`) and re-run setup |
| File picker cancelled / missing | Pass `-i enroll.xlsx -o ./out -y` instead |
| Validation errors | Fix the sheet per [docs/excel_schema.md](docs/excel_schema.md) |
| Seems stuck on prove | Watch elapsed time and “since last improve”; leave it running or use `--time-limit` only if you accept a non-proven result |
| Ctrl+C | Aborts the Python child and exits; no partial Excel unless the run already finished exports |

## 8. Rectify and late enrollment

### Rectify (registration changes)

Use when students drop/add courses or new course codes appear and you want continuing courses to keep their weekdays:

```powershell
npm run unislot -- rectify --baseline old.xlsx --rectified new.xlsx --previous .\unislot-out -o .\unislot-out-rectified
```

Or pick **Rectify schedule** from the interactive menu.

### Late enrollment (freeze existing schedule)

Use when students register late *after* a schedule is already published. Existing course weekdays, section IDs, and untouched students never move.

```powershell
npm run unislot -- late --previous .\Unislot-Final --late .\late.xlsx -o .\unislot-out-late
```

Interactive mode asks how to handle:

1. **Capacity conflicts** — new section / equalize / fit in place / buffer / park  
2. **Unavoidable clashes** — accept / drop one course / park the student  

Non-interactive flags: `--on-full new-section|equalize|fit|buffer|park`, `--overflow-buffer N`, `--on-clash accept|drop-course|park-student`, `-y`.

The late file can be a small delta (only the new rows) or the full updated workbook — UniSlot detects which and subtracts. Rows that only *remove* a registration are reported and ignored, because dropping courses is rectify's job.

Outputs add:

- `Late Adds` column (batch chain like `5 +3`)
- Amber highlighting for late students and newly created sections
- `Late Enrollments`, `Run Log`, and `Clash Log` sheets
- `late-enrollment-report.json` and `run-log.json`

### Fix wrong student course / remove student from a course (surgical)

Use these when a **published** schedule is already good and you only need to correct one student's enrollment — without moving anyone else's day or section.

| Situation | Command |
|-----------|---------|
| Student was put on the wrong course code (e.g. typo `21MAB301TP` instead of `21MAB310T`) | `fix-course` |
| Correct course is **already on** the schedule | `fix-course` places the student into the least-loaded section (no CP-SAT) |
| Correct course is **brand-new** (not on the schedule yet) | `fix-course` creates it and places its weekday via CP-SAT with all existing weekdays pinned |
| Student should leave one course but stay on their others | `drop-course` |

Both ask for:

1. The previous output folder (`snapshot.json`): the enrollment is read from it  
2. Register number → pick the course → (for fix) enter the correct course code  

`-i enroll.xlsx` is optional and only labels the run log; without it the snapshot's recorded source file name is used.

Empty wrong courses (one mistaken student only) are removed from the timetable automatically. Original input Excel is left untouched; a corrected `enrollment.xlsx` is written into the new output folder. Use `--to-title` (or the interactive title prompt) when creating a brand-new course so the schedule shows a proper name.

```powershell
npm run unislot -- fix-course --previous .\unislot-out -o .\unislot-out-fix --register RA2111003010001 --from 21MAB301TP --to 21MAB310T -y
npm run unislot -- fix-course --previous .\unislot-out -o .\unislot-out-fix --register RA2111003010001 --from 21MAB301TP --to 21NEW101T --to-title "New Elective" -y
npm run unislot -- drop-course --previous .\unislot-out -o .\unislot-out-fix --register RA2111003010001 --course 21CSE101T -y
```

Or pick **Fix wrong student course** / **Remove student from a course** from the interactive menu.

Prefer **rectify** when many students change enrollments at once. Prefer **late** when adding new registrations after publish. A one-student correction onto a missing course code can stay on `fix-course`.

Surgical outputs rewrite `schedule.xlsx`, `clash-report.xlsx`, `course-emails.xlsx`, `snapshot.json`, plus `enrollment.xlsx`, `fix-report.json`, and `run-log.json`.

### Undoing a wrong removal or fix (`revert`)

Dropped or fixed the wrong student/course? Pick **Undo a wrong delete or fix** from the menu (or run `revert`). You pick three folders and UniSlot shows exactly what differs:

1. **The folder with the mistake** — the output that is missing the course (the result of the wrong delete or fix). CLI: `--edited`.  
2. **The folder from before the mistake** — an older output that still has the course; UniSlot restores from it (it suggests it when the run log knows). CLI: `--previous`.  
3. **A new folder to save the fixed schedule into.** It can never be either of the first two, so both stay untouched.

Every differing registration is listed as *removed*, *added* or *moved* (a `fix-course` shows as one move), grouped under the student. Additions that came from a late batch are tagged `late · batch N`. The list is a live filter: type a register number or course code (several, comma-separated) and it narrows as you type — with more than 30 changes that is the first thing you do. `↑↓` move, `space` ticks a change, `ctrl+a` ticks everything shown, `Enter` restores. If you filter and press `Enter` without ticking anything, every match shown is restored; a confirmation screen lists exactly what will happen before anything is written.

Only the ticked changes are undone; every other edit in the edited folder is kept. Restored students return to their original section and position, and a course that was removed because it became empty comes back on its original weekday (no solver run). Outputs match the surgical ones plus `revert-report.json`, and the run log gets a `revert` entry.

UniSlot refuses folders that don't belong together (swapped, or from different schedules) and warns if rectify/late runs happened in between — only `fix-course`/`drop-course` edits are reverted cleanly. If both folders are identical, the previous one was probably overwritten: recover it from Time Machine or a backup.

```
npm run unislot -- revert --edited .\unislot-out-fix --previous .\unislot-out -o .\unislot-out-restored --register RA2111003010001 -y
npm run unislot -- revert --edited .\unislot-out-fix --previous .\unislot-out -o .\unislot-out-restored --course 21CSE101T -y
npm run unislot -- revert --edited .\unislot-out-fix --previous .\unislot-out -o .\unislot-out-restored --all -y
```

### Reading the new columns and sheets

**`Late Adds`** is a change log, not a total. `5 +3` means the first late batch added 5 students and the second added 3, so the section grew by 8. The current run's trailing segment is bold amber. A blank cell means no late run has ever touched that section or course. The column is per-section on `Schedule` and `Details`, per-course on `Course Catalog` and `Course Emails`.

**`Late Enrollments`** lists this batch only: who went into which section, on which weekday, how they were absorbed (`existing`, `new_section`, `overflow`, `equalized`), and their resulting clash status. Anything the run could not place appears under `PARKED` with the reason.

**`Run Log`** is one row per run ever, oldest first, carried forward from the previous output folder. It records what each run changed, RED before→after, and which option was chosen in each panel — so a later reader can tell that an unusual section shape was a deliberate human choice and which one.

**`Clash Log`** is one row per clash *event*, with the run that first caused it, the operation (`solve` / `rectify` / `late`), the late batch number, and a plain-language `Why`. A clash that survives several runs keeps pointing at the run that actually caused it rather than being lumped in as "pre-existing"; once it goes away the row is marked `resolved #N`.

Rectify runs carry the same trail forward, so `Run Log`, `Clash Log`, and `Late Adds` all survive a later rectification.

## 9. Commands cheat sheet

```powershell
npm run setup
npm run unislot -- doctor
npm run unislot
npm run unislot -- issues -i enroll.xlsx -y
npm run unislot -- solve -i enroll.xlsx -o .\out -y
npm run unislot -- solve -i enroll.xlsx -o .\out -y --seed 12345 --workers 8
npm run unislot -- rectify --baseline old.xlsx --rectified new.xlsx --previous .\out -o .\out-r -y
npm run unislot -- late --previous .\out --late late.xlsx -o .\out-late -y
npm run unislot -- fix-course --previous .\out -o .\out-fix --register RA001 --from 21MAB301TP --to 21MAB310T -y
npm run unislot -- drop-course --previous .\out -o .\out-fix --register RA001 --course 21CSE101T -y
npm test
```

For the low-level Python solver invocation, see [solver/cpsat/README.md](solver/cpsat/README.md).
