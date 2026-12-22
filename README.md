<div align="center">

<img src="desktop/src-tauri/icons/128x128@2x.png" alt="UniSlot logo" width="96" />

# UniSlot

**Clash-free evening course timetabling for universities.**
Import an enrollment workbook, prove the mathematically optimal weekday schedule with Google OR-Tools CP-SAT, and handle late enrollments and roster edits without disrupting published classes.

[![CI](https://img.shields.io/github/actions/workflow/status/Cosmos-0118/UniSlot/ci.yml?branch=main&label=build&style=flat-square)](https://github.com/Cosmos-0118/UniSlot/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Cosmos-0118/UniSlot?include_prereleases&style=flat-square)](https://github.com/Cosmos-0118/UniSlot/releases)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-blue?style=flat-square)](LICENSE)
![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011%20%2B%20CLI-0078D4?style=flat-square)
![Backend](https://img.shields.io/badge/Desktop-Tauri%202%20%2B%20Rust%20%2B%20.NET%2010-DEA584?style=flat-square)
![Frontend](https://img.shields.io/badge/UI-React%2019%20%2B%20Tailwind%204-3178C6?style=flat-square)
![Solver](https://img.shields.io/badge/Solver-Google%20OR--Tools%20CP--SAT-4285F4?style=flat-square)

[Features](#features) ·
[Screenshots](#screenshots) ·
[Quick start](#quick-start) ·
[How it works](#how-it-works) ·
[Documentation](#documentation)

</div>

<br />

<img src="docs/images/hero-timetable-dark.png" alt="UniSlot Desktop showing a weekly evening timetable grouped by weekday" width="100%" />

---

## Why UniSlot

Building a compensatory or evening timetable by hand across hundreds of students and dozens of shared courses breaks down quickly: moving one course to fix a clash cascades into five others, and once the timetable is published, late registrations and enrollment corrections usually force painful manual spreadsheet edits.

- **Exact optimality, not guesswork.** A four-stage solver pipeline (graph kernelization, parallel simulated annealing, Google OR-Tools CP-SAT proving, and weekday load balancing) minimizes the number of unique clashing students first and certifies when no better timetable exists.
- **Built-in data audit.** Enrollment workbooks are validated before solving — duplicate rows, missing required fields, faculty mismatches, inconsistent names or titles, and overloaded students are surfaced with row numbers before a single course is placed.
- **Zero-disruption updates.** Late enrollments, rectified registration workbooks, and surgical single-student course fixes keep published course weekdays frozen while seating new students, opening overflow sections, or placing only newly added courses.
- **Non-destructive version history.** Every solve, late batch, rectification, and edit is saved as a versioned snapshot. Compare versions, inspect clash deltas, switch active versions, or selectively restore registrations without losing later work.
- **Desktop app and CLI share one format.** Both the Windows desktop app and the cross-platform CLI read and write the same `snapshot.json` and Excel export pack, so teams can move seamlessly between GUI and terminal workflows.

## Features

| | |
| --- | --- |
| **Excel audit & import** | Reads `.xlsx` workbooks with flexible header matching, deduplicates registrations, and classifies blocking errors vs. reviewable warnings before solving. |
| **Exact CP-SAT prover** | Minimizes unique RED students first, then total clashing course pairs, then weekday load spread — backed by an optimality proof certificate. |
| **Automatic section splitting** | Courses above 64 students split into balanced sections capped at 60 students, pinned to the same weekday to avoid shifting student schedules. |
| **Flexible Saturday policy** | Defaults to Monday–Friday (5:00 PM – 7:00 PM), with optional toggles to open Saturday for mathematics courses or specific course codes. |
| **Live conflict visualization** | Streams real-time solver phases and renders the course conflict network as clashes clear during search. |
| **Clash & student inspectors** | Inspect clashes by student or by course pair, distinguish unavoidable clashes (e.g., 6+ courses on 5 weekdays), and drill into any section roster. |
| **Late enrollments & rectify** | Seat late registrants into a frozen timetable with five overflow strategies (`new_section`, `equalize`, `buffer`, `fit`, `park`) or re-sync against an updated enrollment sheet. |
| **Surgical edits & selective restore** | Fix a student's wrong course, drop a registration, remove a student, undo steps, or restore individual registrations from any earlier version in history. |
| **Program nomenclature editor** | Maps long degree/branch names to clean short labels for timetables and exports, with built-in mappings, custom overrides, and Excel import. |
| **Complete export pack** | Generates formatted `schedule.xlsx` (up to 8 sheets), `clash-report.xlsx` (6 sheets), `course-emails.xlsx`, `name-list.xlsx`, filtered course schedules, `snapshot.json`, and `summary.json`. |
| **23 built-in themes** | Includes VS Code Dark+, Tokyo Night, Catppuccin Mocha/Latte, GitHub Light/Dark, Dracula, Nord, Gruvbox, Rosé Pine, Kanagawa, Solarized, and more. |

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/hero-timetable-dark.png" alt="UniSlot Timetable view in Tokyo Night dark theme" /><br />
      <sub><b>Weekly timetable (Dark).</b> Color-coded weekdays, automatic section splits, discipline icons, and student load bars.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/timetable-light.png" alt="UniSlot Timetable view in GitHub Light theme" /><br />
      <sub><b>Light theme.</b> Switch across 23 built-in dark and light themes at any time.</sub>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/solve-live-dark.png" alt="Live CP-SAT search network showing conflict graph and solver phases" /><br />
      <sub><b>Live solver network.</b> Watch course conflicts clear across the three optimization phases.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/solve-proof-dark.png" alt="Proven optimal solve summary showing 97.9% clash-free" /><br />
      <sub><b>Optimality proof.</b> Certifies when the timetable achieves the mathematically minimum number of clashing students.</sub>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/clashes-dark.png" alt="Clashes inspector showing anonymized students and clashing weekday courses" /><br />
      <sub><b>Clash inspector.</b> Filter by student, course pair, program, or unavoidable clashes.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/history-dark.png" alt="Non-destructive version history timeline with metric deltas" /><br />
      <sub><b>Version history.</b> Every solve, late batch, and surgical fix is tracked with student and clash deltas.</sub>
    </td>
  </tr>
</table>

<sub>Screenshots show real solver runs of the current build on a synthetic 340-student, 25-course cohort with anonymized student identifiers.</sub>

## How it works

UniSlot solves the scheduling problem in a strict lexicographic order (`red-first-v1`) while enforcing all hard constraints (one evening session per course per week, no faculty teaching two courses on the same day, and split sections staying on the same weekday):

| Priority | Objective | Meaning |
| --- | --- | --- |
| **1 (Primary)** | **Unique RED students** | Minimize the number of students who have two or more courses on the same weekday. Each affected student is counted once. |
| **2 (Secondary)** | **Clash pair weight** | Among timetables tied on minimum RED students, minimize the total number of clashing student–course pairs. |
| **3 (Tertiary)** | **Weekday balance** | Among tied timetables, spread student attendance evenly across available weekdays without worsening clashes. |

```mermaid
flowchart LR
    A[Enrollment .xlsx] --> B[Excel Audit &<br/>Student Grouping]
    B --> C[Graph Kernelization<br/>Peel & Decompose]
    C --> D[Parallel Simulated<br/>Annealing Warm-Start]
    D --> E[OR-Tools CP-SAT<br/>2-Phase Exact Prover]
    E --> F[Weekday Balance &<br/>Hard Constraint Audit]
    F --> G[Timetable UI &<br/>Excel / JSON Exports]
```

See [Solver architecture](docs/solver-architecture.md) and [Scheduling rules](docs/scheduling-rules.md) for the mathematical details.

## Quick start

### Desktop app (Windows 10 / 11)

Prerequisites: **Rust (MSVC)**, **.NET 10 SDK**, **Node.js 22+**, and **WebView2** (pre-installed on Windows 11).

```powershell
cd desktop
npm install
npm run app:dev      # builds the .NET CP-SAT sidecar, then launches UniSlot Desktop
```

To build a standalone Windows NSIS installer (`desktop/src-tauri/target/release/bundle/nsis/UniSlot_1.0.0_x64-setup.exe`):

```powershell
cd desktop
npm run app:build
```

For full desktop build, packaging, and test commands, see [desktop/README.md](desktop/README.md).

### CLI (Windows, macOS, Linux)

Prerequisites: **Node.js 22.13+ / 24 LTS / 26+** and **Python 3.11–3.13**.

```bash
npm run setup -- --skip-git     # install Node packages + Python OR-Tools venv and run checks
npm run unislot                 # launch interactive terminal workflow
```

Non-interactive solve from the command line:

```bash
npm run unislot -- solve -i enrollment.xlsx -o ./unislot-out -y
```

For all CLI subcommands (`solve`, `rectify`, `late`, `filter`, `fix-course`, `drop-course`, `revert`, `name-list`, `issues`, `doctor`) and reproduction tokens, see [CLI reference](docs/cli.md).

## Repository layout

| Path | Responsibility |
| --- | --- |
| `desktop/` | Windows desktop app (Tauri 2, React 19, Tailwind CSS 4, TypeScript) |
| `desktop/src-tauri/` | Rust backend: Excel reader/writer, kernelizer, parallel annealer, workflow & history store |
| `desktop/solver-sidecar/` | Self-contained .NET 10 Google OR-Tools CP-SAT exact prover (`unislot-solver.exe`) |
| `cli/` | Interactive and flag-driven terminal interface (`unislot`) |
| `src/` | TypeScript scheduling pipeline, Excel I/O, merge/rectify/late engine, and CP-SAT bridge |
| `solver/cpsat/` | Python Google OR-Tools CP-SAT solver used by the CLI |
| `tests/` | Vitest unit and integration test suites + fixtures |
| `docs/` | User guides, scheduling rules, solver architecture, Excel schema, and CLI reference |

## Documentation

- **[Getting started (Desktop)](docs/getting-started.md)** — Importing workbooks, solving, late enrollments, rectifying, version history, nomenclature, and exports.
- **[Scheduling rules & constraints](docs/scheduling-rules.md)** — Time model, section splitting, hard constraints, objective hierarchy, and freeze semantics.
- **[Solver architecture](docs/solver-architecture.md)** — Kernelization, parallel annealing, two-phase CP-SAT proving, optimality certificates, and reproducibility.
- **[Excel input & output schema](docs/excel-schema.md)** — Required columns, accepted aliases, audit rules, and every exported workbook and worksheet.
- **[CLI reference](docs/cli.md)** — Complete command-line reference, flags, reproduction tokens, and scripts.
- **[Desktop developer guide](desktop/README.md)** — Building, testing, and packaging the Tauri + Rust + .NET app.
- **[Python CP-SAT solver](solver/cpsat/README.md)** — Setup and direct usage of `solver/cpsat/solve.py`.
- **[CI/CD pipeline](docs/CI.md)** — Trigger matrix, selective job planning, and release workflow.

## License

Licensed under the [GNU General Public License v3.0](LICENSE) (`GPL-3.0-only`).
