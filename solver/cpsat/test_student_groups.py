"""Students with identical course sets share one weighted RED flag."""

from __future__ import annotations

from ortools.sat.python import cp_model

from model import build_model


def _instance(students: list[list[str]]) -> dict:
    codes = ["A", "B", "C"]
    return {
        "num_weekdays": 2,
        "saturday_index": 5,
        "allow_saturday": False,
        "preferred_parallel": 11,
        "courses": [
            {"code": c, "is_math": False, "section_count": 1, "section_ids": [f"{c}1"]}
            for c in codes
        ],
        "conflict_edges": [],
        "faculty_groups": [],
        "students": [{"id": f"s{i}", "courses": cs} for i, cs in enumerate(students)],
    }


def test_identical_students_share_one_red_flag() -> None:
    built = build_model(_instance([["A", "B"], ["B", "A"], ["A", "B"], ["B", "C"]]))
    red_flags = [v.name for v in built.model.Proto().variables if v.name.startswith("red_") and v.name != "red_students"]
    # Two distinct course sets -> two flags, not four.
    assert len(red_flags) == 2


def test_weighted_red_counts_every_head() -> None:
    built = build_model(_instance([["A", "B"], ["A", "B"], ["A", "B"]]))
    built.model.Add(built.day["A"] == built.day["B"])
    built.model.Minimize(built.red_students)
    solver = cp_model.CpSolver()
    assert solver.Solve(built.model) == cp_model.OPTIMAL
    assert int(solver.Value(built.red_students)) == 3
