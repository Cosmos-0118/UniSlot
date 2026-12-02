"""CP-SAT model: course → weekday coloring with lex RED / clash / balance objectives."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ortools.sat.python import cp_model

from bounds import compute_clash_lower_bound, min_monochrome_pairs
from validate import validate_instance

NUM_WEEKDAYS = 6
SATURDAY = 5
PREFERRED_PARALLEL = 11


@dataclass
class BuiltModel:
    model: cp_model.CpModel
    day: dict[str, cp_model.IntVar]
    clash_weight: cp_model.IntVar
    red_students: cp_model.IntVar
    balance_l1: cp_model.IntVar
    parallel_excess: cp_model.IntVar
    course_codes: list[str]
    bound_notes: list[str]


def _as_courses(instance: dict[str, Any]) -> list[dict[str, Any]]:
    return list(instance.get("courses") or [])


def _pair_key(a: str, b: str) -> tuple[str, str]:
    return (a, b) if a < b else (b, a)


def build_model(instance: dict[str, Any]) -> BuiltModel:
    validate_instance(instance)
    courses = _as_courses(instance)
    if not courses:
        raise ValueError("instance has no courses")

    # Strengthen clash cut via component / core-edge / weighted-clique kernels.
    bound_info = compute_clash_lower_bound(instance)
    bound_notes = list(bound_info.get("notes") or [])
    if bound_info["min_clash_weight_lower_bound"] > int(
        instance.get("min_clash_weight_lower_bound") or 0
    ):
        instance = {
            **instance,
            "min_clash_weight_lower_bound": int(bound_info["min_clash_weight_lower_bound"]),
        }
    num_weekdays = int(instance.get("num_weekdays") or NUM_WEEKDAYS)
    saturday = int(instance.get("saturday_index", SATURDAY))
    allow_saturday = instance.get("allow_saturday")
    if allow_saturday is None:
        allow_saturday = True
    else:
        allow_saturday = bool(allow_saturday)
    if not allow_saturday:
        # Temporary Mon–Fri-only mode: exclude Saturday for all courses.
        num_weekdays = min(num_weekdays, saturday)
    preferred = int(instance.get("preferred_parallel") or PREFERRED_PARALLEL)

    model = cp_model.CpModel()
    day: dict[str, cp_model.IntVar] = {}
    section_count: dict[str, int] = {}
    is_math: dict[str, bool] = {}

    for c in courses:
        code = str(c["code"])
        sc = int(c.get("section_count") or len(c.get("section_ids") or []) or 1)
        section_count[code] = max(1, sc)
        is_math[code] = bool(c.get("is_math"))
        day[code] = model.NewIntVar(0, num_weekdays - 1, f"day_{code}")
        if allow_saturday and not is_math[code]:
            # Non-mathematics courses: Mon–Fri only (Constraints.md).
            model.Add(day[code] <= saturday - 1)

    # Hard-pinned weekdays (rectification mode).
    for code, fixed in (instance.get("fixed_days") or {}).items():
        code = str(code)
        if code in day:
            model.Add(day[code] == int(fixed))

    course_codes = list(day.keys())

    # Faculty: courses taught by the same person cannot share a weekday.
    for group in instance.get("faculty_groups") or []:
        codes = [str(x) for x in (group.get("course_codes") or []) if str(x) in day]
        uniq = sorted(set(codes))
        if len(uniq) >= 2:
            model.AddAllDifferent([day[c] for c in uniq])

    # Canonical same-day bools shared by clash weight and RED student encoding.
    needed_pairs: set[tuple[str, str]] = set()
    edge_weights: dict[tuple[str, str], int] = {}
    for edge in instance.get("conflict_edges") or []:
        a = str(edge["course_a"])
        b = str(edge["course_b"])
        w = int(edge.get("weight") or 0)
        if w <= 0 or a not in day or b not in day or a == b:
            continue
        key = _pair_key(a, b)
        needed_pairs.add(key)
        edge_weights[key] = edge_weights.get(key, 0) + w

    # Students with the same course set share one RED flag (weight = head count), which
    # shrinks the model without changing the objective.
    student_groups: dict[tuple[str, ...], int] = {}
    for student in instance.get("students") or []:
        scourses = [str(x) for x in (student.get("courses") or []) if str(x) in day]
        scourses = sorted(dict.fromkeys(scourses))
        if len(scourses) < 2:
            continue
        group_key = tuple(scourses)
        student_groups[group_key] = student_groups.get(group_key, 0) + 1

    student_pair_lists: list[list[tuple[str, str]]] = []
    student_weights: list[int] = []
    for group_key, head_count in student_groups.items():
        pairs: list[tuple[str, str]] = []
        for i, ca in enumerate(group_key):
            for cb in group_key[i + 1 :]:
                key = _pair_key(ca, cb)
                needed_pairs.add(key)
                pairs.append(key)
        student_pair_lists.append(pairs)
        student_weights.append(head_count)

    same_day: dict[tuple[str, str], cp_model.IntVar] = {}
    for a, b in sorted(needed_pairs):
        same = model.NewBoolVar(f"same_{a}_{b}")
        model.Add(day[a] == day[b]).OnlyEnforceIf(same)
        model.Add(day[a] != day[b]).OnlyEnforceIf(same.Not())
        same_day[(a, b)] = same

    # Clique inequalities: at least min_monochrome_pairs same-day edges in a k-coloring.
    clique_cuts = list(bound_info.get("clique_cuts") or instance.get("clique_cuts") or [])
    for clique in clique_cuts:
        codes = [str(c) for c in clique if str(c) in day]
        pairs_needed = min_monochrome_pairs(len(codes), num_weekdays)
        if pairs_needed <= 0:
            continue
        terms = []
        for i, a in enumerate(codes):
            for b in codes[i + 1 :]:
                var = same_day.get(_pair_key(a, b))
                if var is not None:
                    terms.append(var)
        if len(terms) >= pairs_needed:
            model.Add(sum(terms) >= pairs_needed)

    # Clash weight: sum of monochrome course-conflict edge weights.
    clash_terms: list[cp_model.LinearExpr] = []
    max_clash = 0
    for key, w in edge_weights.items():
        max_clash += w
        clash_terms.append(w * same_day[key])

    clash_weight = model.NewIntVar(0, max(0, max_clash), "clash_weight")
    if clash_terms:
        model.Add(clash_weight == sum(clash_terms))
    else:
        model.Add(clash_weight == 0)

    lb_clash = int(instance.get("min_clash_weight_lower_bound") or 0)
    if lb_clash > 0:
        model.Add(clash_weight >= min(lb_clash, max_clash))

    # RED students: a student is RED if any two of their courses share a day.
    red_flags: list[Any] = []
    for idx, pairs in enumerate(student_pair_lists):
        pair_same = [same_day[p] for p in pairs]
        red = model.NewBoolVar(f"red_{idx}")
        model.AddBoolOr(pair_same).OnlyEnforceIf(red)
        for p in pair_same:
            model.AddImplication(p, red)
        red_flags.append(red)

    n_students = sum(student_weights)
    red_students = model.NewIntVar(0, max(0, n_students), "red_students")
    if red_flags:
        model.Add(
            red_students
            == sum(weight * flag for weight, flag in zip(student_weights, red_flags))
        )
    else:
        model.Add(red_students == 0)

    lb_red = int(instance.get("min_red_students_lower_bound") or 0)
    if lb_red > 0:
        model.Add(red_students >= min(lb_red, n_students))

    # Day loads (section counts) for balance + soft parallel excess.
    total_sections = sum(section_count.values())
    load = [model.NewIntVar(0, total_sections, f"load_{d}") for d in range(num_weekdays)]
    for d in range(num_weekdays):
        contribs: list[cp_model.LinearExpr] = []
        for code in course_codes:
            on = model.NewBoolVar(f"on_{code}_{d}")
            model.Add(day[code] == d).OnlyEnforceIf(on)
            model.Add(day[code] != d).OnlyEnforceIf(on.Not())
            sc = section_count[code]
            contribs.append(sc * on)
        if contribs:
            model.Add(load[d] == sum(contribs))
        else:
            model.Add(load[d] == 0)

    # L1 distance from even spread (integer: scale ideal by n days via abs(n*load - total)).
    n = num_weekdays
    abs_devs: list[cp_model.IntVar] = []
    for d in range(n):
        scaled = model.NewIntVar(-total_sections * n, total_sections * n, f"scaled_dev_{d}")
        model.Add(scaled == n * load[d] - total_sections)
        abs_d = model.NewIntVar(0, total_sections * n, f"abs_dev_{d}")
        model.AddAbsEquality(abs_d, scaled)
        abs_devs.append(abs_d)
    balance_l1 = model.NewIntVar(0, total_sections * n * n, "balance_l1_scaled")
    model.Add(balance_l1 == sum(abs_devs))

    excess_terms: list[cp_model.LinearExpr] = []
    zero = model.NewConstant(0)
    for d in range(n):
        diff = model.NewIntVar(-preferred, total_sections, f"diff_{d}")
        model.Add(diff == load[d] - preferred)
        ex = model.NewIntVar(0, total_sections, f"excess_{d}")
        model.AddMaxEquality(ex, [diff, zero])
        excess_terms.append(ex)
    parallel_excess = model.NewIntVar(0, total_sections * n, "parallel_excess")
    if excess_terms:
        model.Add(parallel_excess == sum(excess_terms))
    else:
        model.Add(parallel_excess == 0)

    apply_hints(model, day, instance.get("hint"))

    return BuiltModel(
        model=model,
        day=day,
        clash_weight=clash_weight,
        red_students=red_students,
        balance_l1=balance_l1,
        parallel_excess=parallel_excess,
        course_codes=course_codes,
        bound_notes=bound_notes,
    )


def apply_hints(
    model: cp_model.CpModel,
    day: dict[str, cp_model.IntVar],
    hint: Any,
) -> int:
    """Apply course→day hints. Returns how many hints were set."""
    if not isinstance(hint, dict):
        return 0
    n = 0
    for code, slot in hint.items():
        c = str(code)
        if c not in day:
            continue
        try:
            model.AddHint(day[c], int(slot))
            n += 1
        except (TypeError, ValueError):
            pass
    return n
