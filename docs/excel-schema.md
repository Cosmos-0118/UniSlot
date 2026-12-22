# Excel Input & Output Schema

UniSlot reads a standard Excel workbook (`.xlsx`) where **each row represents one student enrolled in one course**, and exports a complete pack of formatted Excel workbooks and JSON snapshots.

---

## 1. Input workbook (`.xlsx`)

UniSlot reads the **first worksheet** of the workbook. Header matching is case-insensitive and ignores extra whitespace or punctuation.

### Required columns

| Canonical field | Preferred header | Accepted header aliases |
| --- | --- | --- |
| `program` | `Program` | `Programme`, `Branch`, `Dept`, `Department`, `Course`, `Degree`, `Stream` |
| `register_number` | `Register Number` | `Register No`, `Reg No`, `Registration Number`, `Registration No`, `Student ID`, `RegNo`, `Roll No`, `Roll Number`, `ID` |
| `student_name` | `Student Name` | `Name`, `Full Name`, `Student`, `Name of Student` |
| `course_code` | `Course Code` | `Code`, `Subject Code`, `Course ID` |
| `course_title` | `Course Title` | `Title`, `Course Name`, `Subject` |

### Optional columns

| Canonical field | Preferred header | Accepted header aliases | Purpose |
| --- | --- | --- | --- |
| `faculty` | `Faculty` | `Faculty Name`, `Instructor`, `Teacher` | Enforces faculty non-collision across courses (names starting with `Planning:` are treated as unassigned placeholders) |
| `email_id` | `Email ID` | `Email`, `Email Address` | Populates `course-emails.xlsx` mail lists |
| `mobile_number` | `Mobile Number` | `Mobile No`, `Mobile`, `Phone`, `Contact` | Preserved in student records and `name-list.xlsx` |
| `registration_type` | `Registration Type` | — | Preserved in `name-list.xlsx` |
| `remarks` | `Remarks` | `Comments` | Preserved in `name-list.xlsx` |
| `adl_remarks` | `Adl Remarks` | `Additional Remarks` | Preserved in `name-list.xlsx` |

### Example input rows

| Program | Register Number | Student Name | Email ID | Course Code | Course Title | Faculty |
| --- | --- | --- | --- | --- | --- | --- |
| B.Tech - CSE | RA26••••0001 | Student 001 | student.001@example.edu | 21CSC201J | Data Structures and Algorithms | Dr. R. Subramanian |
| B.Tech - CSE | RA26••••0001 | Student 001 | student.001@example.edu | 21MAB204T | Probability and Queueing Theory | Dr. S. Lakshmi |
| B.Tech - ECE | RA26••••0002 | Student 002 | student.002@example.edu | 21ECE205T | Digital Signal Processing | Dr. G. Balaji |

---

## 2. Automatic data audit

Before solving, UniSlot cleans strings (trimming whitespace, normalizing degree/branch abbreviations, stripping stray noise from names) and classifies every issue:

### Blocking errors (must be fixed before solving)

| Category | Meaning |
| --- | --- |
| `file` | Workbook cannot be read or first worksheet contains no usable rows. |
| `columns` | One or more of the 5 required columns is missing. |
| `empty` | A row is missing a required value (`Program`, `Register Number`, `Student Name`, `Course Code`, or `Course Title`). |
| `faculty` | The same `Course Code` lists two different non-placeholder faculty names across rows. |

### Non-blocking warnings (handled automatically)

| Category | Behavior |
| --- | --- |
| `duplicate` | Duplicate `(Register Number, Course Code)` rows are deduplicated automatically; the first occurrence is kept. |
| `name` | Same `Register Number` appears with slightly different student names across rows (flagged for review). |
| `title` | Same `Course Code` appears with different course titles across rows (first title is kept). |
| `overload` | A student is enrolled in more courses than open weekdays (e.g., 6+ courses on Mon–Fri), making at least one clash unavoidable unless Saturday opens. |

---

## 3. Output files

Both UniSlot Desktop and the CLI write a consistent export pack to the chosen output folder:

| File | Description |
| --- | --- |
| `schedule.xlsx` | Primary formatted timetable workbook (5 core sheets + up to 3 audit sheets). |
| `clash-report.xlsx` *(CLI: `unislot-clash-report.xlsx`)* | Detailed student and course-pair clash breakdown across 6 worksheets. |
| `course-emails.xlsx` *(CLI: `unislot-course-emails.xlsx`)* | Per-course semicolon-separated student email lists ready for bulk mail + missing-email list. |
| `name-list.xlsx` | Current canonical enrollment roster exported back in UniSlot's input `.xlsx` format (reflects all late enrollments, rectifications, and surgical edits). |
| `schedule-filtered.xlsx` | Subset timetable containing only user-selected course codes (via Desktop *Export → Some courses* or CLI `filter`). |
| `snapshot.json` | Complete serialized timetable, student roster, sections, run log, clash origins, and proof state. Required to reopen, edit, rectify, or add late enrollments later. |
| `summary.json` | Compact machine-readable summary of counts, weekday loads, proof flags (`red_proven`, `clash_proven`, `red_bound`, `clash_bound`), and CLI reproduction token. |

### Worksheet breakdown

#### `schedule.xlsx`
1. **Schedule** — Day-by-day evening timetable (5:00 PM – 7:00 PM) with course codes, titles, sections, faculty, programs, and student counts.
2. **Details** — Expanded section-level breakdown with weekday lane assignments and capacities.
3. **By Program** — Courses grouped by normalized program/branch short names.
4. **Students** — Complete student-by-course schedule table (late additions highlighted).
5. **Summary** — Overall totals, clash-free rate, weekday attendance distribution, and mathematical proof badge.
6. **Late Enrollments** *(added when late batches exist)* — Batch-by-batch log of late registrations and seated sections.
7. **Run Log** *(added after post-solve operations)* — Chronological audit trail of every solve, late batch, rectification, and surgical edit.
8. **Clash Log** *(added after post-solve operations)* — Origin and resolution history for clashes introduced or resolved after initial solve.

#### `clash-report.xlsx`
1. **Summary** — Total students, RED count, unavoidable count, clash pair weight, and proof status.
2. **Clashes Only** — Filtered list of every RED student with clashing days and courses.
3. **By Program** — Clashing students grouped by program.
4. **By Day** — Clashes organized by weekday.
5. **By Course** — Most-conflicting courses and affected student counts.
6. **Full Report** — Every student (clash-free and clashing) with full enrollment overview.

#### `course-emails.xlsx`
1. **Course Emails** — One row per course with copy-pasteable student email lists.
2. **Missing Emails** — Enrolled students whose `Email ID` cell was blank or invalid.
