# Getting Started with UniSlot Desktop

This guide walks through the complete workflow in **UniSlot Desktop** — from importing an enrollment spreadsheet to publishing an optimized timetable and handling post-publication changes.

---

## 1. Import & audit your enrollment workbook

Open **Import** (the first icon on the left rail) and either click **Choose Excel file** or drag and drop an `.xlsx` workbook anywhere onto the window. You can also open a previously saved UniSlot export folder (containing `snapshot.json`) directly from the title bar menu or Import screen.

UniSlot immediately validates the workbook and displays every issue before you run the solver:

<img src="images/import-audit-dark.png" alt="UniSlot Import view showing workbook audit warnings" width="100%" />

- **Blocking errors** (red) must be fixed in Excel before solving: unreadable sheet, missing required columns, empty required cells, or conflicting faculty assignments for the same course code.
- **Warnings** (amber) do not block solving and are handled cleanly: duplicate `(register number, course code)` rows are deduplicated automatically, name/title mismatches are flagged for review, and students enrolled in more courses than available weekdays are highlighted as unavoidable clashes.

When there are zero blocking errors, click **Continue to Solve**.

See [Excel input & output schema](excel-schema.md) for the full list of accepted column names and validation rules.

---

## 2. Configure & create a timetable

On the **Solve** screen:

1. **Saturday options**
   - **Mathematics on Saturday** — Allows mathematics courses (`MA*` codes such as `21MAB204T`, `MA101`) to be scheduled on Saturday in addition to Monday–Friday.
   - **Other courses on Saturday** — Optional comma-separated list of specific course codes allowed on Saturday.
2. **Timetable name** — Enter a descriptive label (for example, `Odd Semester Initial Solve`). This name identifies the version in **History** and the title bar.
3. Click **Create timetable**.

During the run, UniSlot streams live solver stages across the conflict network (dots represent your busiest courses; red edges are active clashes clearing as better assignments are found) and tracks progress across the three optimization phases:

1. **Fewest students with a clash** (unique RED students)
2. **Fewest clashing course pairs**
3. **Even out the weekdays**

You can stop a long run at any time with **Stop** without modifying your open workspace. When finished, the result summary reports the clash-free percentage, whether the solution is mathematically **proven optimal**, and quick buttons to jump to **View timetable**, **Review clashes**, or **Export**.

---

## 3. Explore the timetable, clashes, and students

### Timetable
- Filter by **weekday** (`Monday`–`Friday`/`Saturday`, or **All week** with color-coded day headers), **program**, or live text search across course code, title, and faculty.
- Sort by **Students** or **Course**.
- Courses with more than 64 students automatically split into balanced sections capped at 60 students on the same weekday.
- Click any course row to open its **section roster popup**, where you can inspect enrolled students or trigger surgical course edits.

### Clashes
- Switch between **Students** (every RED student, their clashing weekdays, and clashing course codes) and **Course pairs** (which pairs of courses collide on the same day and how many students each pair affects).
- Filter by **All clashes**, **Unavoidable** (students enrolled in more courses than open weekdays), or **Other**.
- Click any student or course pair row for detailed popups.

### Students
- Search the complete student roster by name, register number, or course code.
- Click any student to inspect their weekly schedule and perform **surgical edits** without re-solving the entire timetable:
  - **Fix course** — Move a student from a wrong course to the correct course (existing course weekdays remain frozen; if the target course is brand new, the solver places only that new course).
  - **Drop course** — Remove a single student–course registration.
  - **Remove student** — Remove a student completely from the timetable.

---

## 4. Handle late enrollments & rectifications

Open **Late & Rectify** once a timetable is active. Both modes keep all existing published course weekdays **frozen** so previously notified students and faculty are never disrupted.

### Late enrollment
Upload either a delta workbook (only new registrations) or a full updated enrollment workbook. UniSlot previews new registrations, any courses whose sections are full, and any clashes the late additions would introduce, then lets you choose:

- **Overflow strategy** when a course section reaches capacity (`>64` single or `>60` split):
  - **New section (`new_section`)** — Open an additional section on the same weekday.
  - **Equalize (`equalize`)** — Open a new section and rebalance students evenly across sections of that course.
  - **Buffer (`buffer`)** — Allow up to 2 extra seats per section before opening a new section.
  - **Fit (`fit`)** — Seat over capacity and record a capacity waiver in the audit log.
  - **Park (`park`)** — Leave overflow registrations unseated for manual coordinator resolution.
- **Clash choices** — For late students whose new registrations clash with existing courses, choose whether to seat them as-is, unseat specific late courses, or park them.

### Rectify
Upload a revised full enrollment workbook to reconcile bulk registration changes (adds, drops, and newly introduced courses). Existing course weekdays stay pinned; only brand-new courses are placed by the solver.

---

## 5. Version history & selective restore

Open **History** to browse every saved snapshot in chronological order.

- Every action (`solve`, `open`, `late`, `rectify`, `fix-course`, `drop-course`, `remove-student`, `restore`) creates a non-destructive version on disk with full student, registration, and clash deltas.
- Click any version to view its detailed breakdown (weekday loads, proof certificate, clashes introduced/resolved, late records added, parent/child lineage).
- From the detail popup you can:
  - **Switch** to that version (making it the active timetable without deleting newer versions).
  - **Rename** the version.
  - **Export** that specific version directly.
  - **Restore** selected registration changes from an earlier version onto the current timetable without losing unrelated edits made in between.
- Use **Undo** on the Students view to step back through recent changes.

---

## 6. Program nomenclature

Open **Nomenclature** to control how long program names from Excel (for example, `B.Tech - Computer Science and Engineering`) appear as compact tags (`CSE`) in the UI and exported spreadsheets.

- Shows every program in your current timetable alongside built-in mappings, custom overrides, and automatic fallbacks.
- Edit any short name inline, revert custom overrides back to defaults, or import a custom `Nomenclature.xlsx` mapping sheet. Changes persist in app data and refresh the timetable immediately.

---

## 7. Export files

Click the **Export** button in the bottom-left corner of the sidebar (or from any History version) to choose your output folder and export either:

- **Whole timetable** — Select any combination of:
  - `schedule.xlsx` (Timetable by day, details, by program, per student, summary, and audit logs)
  - `clash-report.xlsx` (Detailed clash analysis across 6 worksheets)
  - `course-emails.xlsx` (Per-course student email lists ready to paste into mail)
  - `name-list.xlsx` (Current enrollment roster in UniSlot input format)
  - `snapshot.json` (Full saved state for reopening in Desktop or CLI)
  - `summary.json` (Machine-readable metrics and proof status)
- **Some courses** — Enter comma-separated course codes to export a filtered `schedule-filtered.xlsx` containing only those courses.

---

## 8. Themes

Click the **palette icon** at the bottom of the sidebar to switch between **23 built-in themes** (including VS Code Dark+, Tokyo Night, Catppuccin Mocha/Latte, GitHub Light/Dark Dimmed, Dracula, Nord, Gruvbox Dark, Rosé Pine/Dawn, Monokai Pro, Kanagawa Wave, Everforest Dark, Solarized Dark/Light, Red-Eyed Vireo, Abyssal, Ember, Orchid Dusk, Risograph, and Morning Fog).
