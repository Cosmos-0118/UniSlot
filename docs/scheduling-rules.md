# Scheduling Rules & Constraints

UniSlot models evening compensatory course scheduling as an exact combinatorial optimization problem. Both the Desktop app and the CLI enforce the same domain model (`SLOT_MODEL = "weekday-v2"`, `OBJECTIVE_POLICY = "red-first-v1"`, `SCHEMA_VERSION = 2`).

---

## 1. Time model

| Property | Rule |
| --- | --- |
| **Default days** | Monday – Friday (5 weekdays, indices `0..4`) |
| **Optional Saturday** | Saturday (index `5`) is closed by default. When enabled, it opens for mathematics courses (`MA*` prefixes such as `21MAB101T`, `MA101`, `MAT201`) and/or any explicitly listed extra course codes. |
| **Evening session** | One shared evening window per weekday: **5:00 PM – 7:00 PM**. |
| **Slot assignment** | Because every class on a given weekday runs in the same evening window, each course is assigned to exactly **one weekday**. Two courses clash for a student if and only if they are assigned to the same weekday. |

---

## 2. Lexicographic objective hierarchy (`red-first-v1`)

UniSlot optimizes three goals in strict priority order. Lower-priority goals are only improved among timetables that are tied on all higher-priority goals:

1. **Primary — Minimize unique RED students**
   A student is **RED** if at least two of their enrolled courses fall on the same weekday. Each affected student is counted **once**, regardless of how many overlapping pairs they experience.
   - *Unavoidable RED students*: A student enrolled in more courses than their allowed weekday domain (for example, 6 courses when Saturday is closed) is mathematically guaranteed to have at least one clash. The solver accounts for this in its lower bound (`unavoidable_red` / `guaranteed_red`).

2. **Secondary — Minimize clash pair weight**
   Given the minimum achievable RED student count, minimize the total number of colliding `(student, course A, course B)` pairs across all weekdays. This prevents a single RED student from accumulating unnecessary extra clashes (e.g., 3 courses on one day instead of 2).

3. **Tertiary — Weekday balance & parallel spread**
   Among timetables tied on both RED students and clash pair weight, balance total student attendance evenly across active weekdays and avoid unnecessary peak congestion on a single day.

---

## 3. Hard constraints

Every published timetable must satisfy all hard constraints and passes an automated post-solve audit (`solver/audit.rs` / `auditSchedule.ts`):

1. **Single weekly occurrence** — Every active course is scheduled on exactly one allowed weekday within its domain (`Mon–Fri`, or `Mon–Sat` if eligible for Saturday).
2. **Faculty non-collision** — A faculty member cannot teach two different courses on the same weekday. Placeholder names starting with `Planning:` are excluded from collision checks so unassigned courses can be scheduled freely.
3. **Section capacity & splitting**
   - A course with **≤ 64 students** stays in a single section (`SINGLE_SECTION_MAX = 64`).
   - A course with **> 64 students** splits into `ceil(enrollment / 60)` balanced sections (`SPLIT_SECTION_CAP = 60`), e.g., 100 students → two sections of 50.
4. **Split sections share one weekday** — All sections of a split course (`21CSC201J-S1`, `21CSC201J-S2`, …) run on the same weekday during the evening window. Splitting solves classroom capacity, not student timetable conflicts, and keeps section transfers zero-impact on other days.
5. **Complete enrollment coverage** — Every deduplicated `(register_number, course_code)` registration in the canonical roster is assigned to exactly one section (unless explicitly parked during a late enrollment run).

---

## 4. Post-publication freeze semantics

Once a timetable has been published, UniSlot supports incremental workflows that preserve stability:

| Operation | Existing courses | New courses | Capacity overflow |
| --- | --- | --- | --- |
| **Initial solve** | Free to assign | — | Split automatically (`>64` → `≤60`) |
| **Late enrollment** | **Frozen** on published weekdays | Placed via CP-SAT | Controlled by `on_full` policy (`new_section`, `equalize`, `buffer`, `fit`, `park`) |
| **Rectify** | **Frozen** on published weekdays | Placed via CP-SAT | Re-sectioned as needed on pinned weekday |
| **Fix course** | **Frozen** on published weekdays | Placed via CP-SAT if brand new | Seated in section with room (or opens section) |
| **Drop / Remove** | **Frozen** on published weekdays | — | Removes registration(s) cleanly |
| **Restore** | **Frozen** on published weekdays | Reinstated on prior/pinned day | Validates snapshot lineage first |

Capacity waivers (when using `fit` or `buffer` during late enrollment) and parked registrations (when using `park`) are explicitly recorded in the snapshot, version history, and exported audit sheets so coordinators retain full traceability.
