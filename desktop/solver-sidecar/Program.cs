// UniSlot exact prover. Reads one JSON request line on stdin, streams NDJSON events on stdout.
// Closing stdin (parent exit or cancel) terminates the process.
using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Serialization;
using Google.OrTools.Sat;

var json = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };
var gate = new object();

void Emit(object payload)
{
    lock (gate)
    {
        Console.Out.WriteLine(JsonSerializer.Serialize(payload, json));
        Console.Out.Flush();
    }
}

try
{
    var line = Console.In.ReadLine() ?? throw new InvalidOperationException("No request received.");
    var request = JsonSerializer.Deserialize<Request>(line, json) ?? throw new InvalidOperationException("Empty request.");
    new Thread(() =>
    {
        while (Console.In.ReadLine() is not null) { }
        Environment.Exit(2);
    }) { IsBackground = true }.Start();

    new Prover(request, Emit).Run();
    return 0;
}
catch (Exception ex)
{
    Emit(new { type = "error", message = ex.Message });
    return 1;
}

sealed record Request(
    int Seed, int Workers, double TimeLimit, List<CourseSpec> Courses, List<int[]> Faculty,
    List<Component> Phase1, List<Component> Phase2);

/// <summary>Domain = allowed weekday indices (a pinned course has exactly one). Hint may be -1.</summary>
sealed record CourseSpec(int[] Domain, int Hint);

sealed record Group([property: JsonPropertyName("c")] int[] Courses, [property: JsonPropertyName("w")] long Weight);

sealed record Pair(int A, int B, long W);

/// <summary>
/// At least WeekdayMin clashing pairs among Courses, relaxed towards Min by each listed course on Saturday.
/// </summary>
sealed record Cut([property: JsonPropertyName("c")] int[] Courses, int Min, int WeekdayMin, int[] Saturday);

sealed record Component(
    int[] Courses, List<Group> Groups, List<Pair>? Pairs, List<Cut>? Cuts, int[] Symmetry, int[]? Phase1Components);

sealed record Outcome(int Component, long Objective, long Bound, bool Optimal);

sealed class Prover(Request request, Action<object> emit)
{
    private const int WeekdayCount = 5;
    private readonly Stopwatch _clock = Stopwatch.StartNew();
    private readonly Dictionary<int, int> _assignment = [];

    public void Run()
    {
        var phase1 = new List<Outcome>();
        for (var i = 0; i < request.Phase1.Count; i++)
        {
            emit(new { type = "phase", phase = 1, component = i, components = request.Phase1.Count, size = request.Phase1[i].Courses.Length });
            phase1.Add(SolveRed(i, request.Phase1[i]));
        }

        var phase2 = new List<Outcome>();
        for (var i = 0; i < request.Phase2.Count; i++)
        {
            var component = request.Phase2[i];
            var redCap = (component.Phase1Components ?? []).Sum(j => phase1[j].Objective);
            var redProven = (component.Phase1Components ?? []).All(j => phase1[j].Optimal);
            emit(new { type = "phase", phase = 2, component = i, components = request.Phase2.Count, size = component.Courses.Length });
            phase2.Add(SolveClash(i, component, redCap, redProven));
        }

        emit(new
        {
            type = "result",
            phase1,
            phase2,
            assignment = _assignment.ToDictionary(p => p.Key.ToString(), p => p.Value),
            seconds = _clock.Elapsed.TotalSeconds,
        });
    }

    private Outcome SolveRed(int index, Component component)
    {
        var model = new CpModel();
        var x = DaysModel(model, component);
        var objective = LinearExpr.NewBuilder();
        foreach (var group in component.Groups)
        {
            var clash = model.NewBoolVar("r");
            AddGroup(model, x, group.Courses, clash);
            objective.AddTerm(clash, group.Weight);
        }
        model.Minimize(objective);

        var hint = Relabel(component);
        foreach (var (course, days) in x)
            foreach (var (day, variable) in days)
                if (hint.TryGetValue(course, out var h)) model.AddHint(variable, day == h ? 1 : 0);

        var (solver, status) = Solve(model, 1, index);
        Require(status, "RED");
        Store(solver, x);
        return Finish(1, index, solver, status);
    }

    private Outcome SolveClash(int index, Component component, long redCap, bool redProven)
    {
        var model = new CpModel();
        var x = DaysModel(model, component);
        var pairs = new Dictionary<(int, int), BoolVar>();
        var objective = LinearExpr.NewBuilder();
        foreach (var pair in component.Pairs ?? [])
        {
            var clash = model.NewBoolVar("e");
            pairs[Key(pair.A, pair.B)] = clash;
            foreach (var (day, a) in x[pair.A])
                if (x[pair.B].TryGetValue(day, out var b))
                    model.Add(clash >= a + b - 1);
            objective.AddTerm(clash, pair.W);
        }

        // Keep the minimum RED found in phase 1: one indicator per student group.
        var red = LinearExpr.NewBuilder();
        foreach (var group in component.Groups)
        {
            var c = group.Courses;
            if (c.Length == 2)
            {
                red.AddTerm(pairs[Key(c[0], c[1])], group.Weight);
                continue;
            }
            var flag = model.NewBoolVar("r");
            for (var i = 0; i < c.Length; i++)
                for (var j = i + 1; j < c.Length; j++)
                    model.Add(flag >= pairs[Key(c[i], c[j])]);
            AddGroup(model, x, c, flag);
            red.AddTerm(flag, group.Weight);
        }
        model.Add(red <= redCap);

        // Redundant pigeonhole cuts for students who cannot avoid a clash.
        foreach (var cut in component.Cuts ?? [])
        {
            var sum = LinearExpr.NewBuilder();
            for (var i = 0; i < cut.Courses.Length; i++)
                for (var j = i + 1; j < cut.Courses.Length; j++)
                    sum.Add(pairs[Key(cut.Courses[i], cut.Courses[j])]);
            // Without a member on Saturday the clique only has five days, which forces more clashes.
            foreach (var course in cut.Saturday)
                if (x[course].TryGetValue(WeekdayCount, out var saturday))
                    sum.AddTerm(saturday, cut.WeekdayMin - cut.Min);
            model.Add(sum >= cut.WeekdayMin);
        }
        model.Minimize(objective);

        var hint = Relabel(component);
        foreach (var (course, days) in x)
            foreach (var (day, variable) in days)
                if (hint.TryGetValue(course, out var h)) model.AddHint(variable, day == h ? 1 : 0);
        foreach (var ((a, b), variable) in pairs)
            if (hint.TryGetValue(a, out var ha) && hint.TryGetValue(b, out var hb))
                model.AddHint(variable, ha == hb ? 1 : 0);

        var (solver, status) = Solve(model, 2, index);
        Require(status, "clash weight");
        Store(solver, x);
        var outcome = Finish(2, index, solver, status);
        // The clash bound is only global when the RED cap it was proved under is itself optimal.
        return redProven ? outcome : outcome with { Optimal = false, Bound = 0 };
    }

    private Dictionary<int, Dictionary<int, BoolVar>> DaysModel(CpModel model, Component component)
    {
        var members = component.Courses.ToHashSet();
        var x = new Dictionary<int, Dictionary<int, BoolVar>>();
        foreach (var course in component.Courses)
        {
            var days = request.Courses[course].Domain.ToDictionary(d => d, d => model.NewBoolVar($"x{course}_{d}"));
            model.AddExactlyOne(days.Values);
            x[course] = days;
        }

        foreach (var faculty in request.Faculty)
        {
            var taught = faculty.Where(members.Contains).ToArray();
            if (taught.Length < 2) continue;
            foreach (var day in taught.SelectMany(c => x[c].Keys).Distinct())
                model.AddAtMostOne(taught.Where(c => x[c].ContainsKey(day)).Select(c => x[c][day]));
        }

        AddValuePrecedence(model, x, component.Symmetry);
        return x;
    }

    /// <summary>
    /// Weekday d may first appear on the ordered courses only after weekday d-1 has. Sound for improper
    /// colourings of unpinned components: any solution can be relabelled Mon-Fri into this form, and
    /// Saturday is never relabelled. No two courses are ever forced onto different days.
    /// </summary>
    private static void AddValuePrecedence(CpModel model, Dictionary<int, Dictionary<int, BoolVar>> x, int[] order)
    {
        var used = new BoolVar?[WeekdayCount];
        foreach (var course in order)
        {
            for (var day = 1; day < WeekdayCount; day++)
                if (x[course].TryGetValue(day, out var variable))
                {
                    if (used[day - 1] is { } earlier) model.AddImplication(variable, earlier);
                    else model.Add(variable == 0);
                }
            for (var day = 0; day < WeekdayCount; day++)
            {
                if (!x[course].TryGetValue(day, out var variable)) continue;
                var next = model.NewBoolVar($"used{course}_{day}");
                if (used[day] is { } before) model.AddMaxEquality(next, new[] { before, variable });
                else model.Add(next == variable);
                used[day] = next;
            }
        }
    }

    private static void AddGroup(CpModel model, Dictionary<int, Dictionary<int, BoolVar>> x, int[] courses, BoolVar clash)
    {
        foreach (var day in courses.SelectMany(c => x[c].Keys).Distinct())
        {
            var onDay = courses.Where(c => x[c].ContainsKey(day)).Select(c => x[c][day]).ToArray();
            if (onDay.Length > 1)
                model.Add(LinearExpr.Sum(onDay) <= 1 + (onDay.Length - 1) * clash);
        }
    }

    /// <summary>Permutes Mon-Fri labels of the hint so it satisfies the symmetry constraints.</summary>
    private Dictionary<int, int> Relabel(Component component)
    {
        var hint = component.Courses
            .Select(c => (Course: c, Day: _assignment.TryGetValue(c, out var d) && request.Courses[c].Hint < 0 ? d : request.Courses[c].Hint))
            .Where(p => p.Day >= 0)
            .ToDictionary(p => p.Course, p => p.Day);
        if (component.Symmetry.Length == 0) return hint;

        var map = new Dictionary<int, int>();
        foreach (var course in component.Symmetry)
            if (hint.TryGetValue(course, out var d) && d < WeekdayCount && !map.ContainsKey(d))
                map[d] = map.Count;
        var spare = new Queue<int>(Enumerable.Range(0, WeekdayCount).Except(map.Values));
        for (var d = 0; d < WeekdayCount; d++)
            if (!map.ContainsKey(d)) map[d] = spare.Dequeue();
        return hint.ToDictionary(p => p.Key, p => map.GetValueOrDefault(p.Value, p.Value));
    }

    private (CpSolver, CpSolverStatus) Solve(CpModel model, int phase, int component)
    {
        var remaining = Math.Max(2.0, request.TimeLimit - _clock.Elapsed.TotalSeconds);
        var solver = new CpSolver
        {
            StringParameters = FormattableString.Invariant(
                $"num_workers:{request.Workers} random_seed:{request.Seed} max_time_in_seconds:{remaining:F1} linearization_level:2 ") +
                // Bound-proving strategies: the hard part is closing the last unit of gap, not finding it.
                "extra_subsolvers:'objective_lb_search' extra_subsolvers:'objective_shaving'",
        };
        solver.SetBestBoundCallback(bound => emit(new
        {
            type = "bound", phase, component, bound, seconds = _clock.Elapsed.TotalSeconds,
        }));
        var status = solver.Solve(model, new Progress(phase, component, _clock, emit));
        return (solver, status);
    }

    private static void Require(CpSolverStatus status, string what)
    {
        if (status == CpSolverStatus.Infeasible)
            throw new InvalidOperationException($"No timetable satisfies the faculty and locked-day rules ({what} model infeasible).");
        if (status is not (CpSolverStatus.Optimal or CpSolverStatus.Feasible))
            throw new InvalidOperationException($"Solver stopped without a solution ({what}: {status}).");
    }

    private void Store(CpSolver solver, Dictionary<int, Dictionary<int, BoolVar>> x)
    {
        foreach (var (course, days) in x)
            foreach (var (day, variable) in days)
                if (solver.BooleanValue(variable)) _assignment[course] = day;
    }

    private Outcome Finish(int phase, int component, CpSolver solver, CpSolverStatus status)
    {
        var objective = (long)Math.Round(solver.ObjectiveValue);
        var optimal = status == CpSolverStatus.Optimal;
        var bound = optimal ? objective : (long)Math.Ceiling(solver.BestObjectiveBound - 1e-6);
        emit(new { type = "component_done", phase, component, objective, bound, optimal, seconds = _clock.Elapsed.TotalSeconds });
        return new Outcome(component, objective, bound, optimal);
    }

    private static (int, int) Key(int a, int b) => a < b ? (a, b) : (b, a);
}

sealed class Progress(int phase, int component, Stopwatch clock, Action<object> emit) : CpSolverSolutionCallback
{
    public override void OnSolutionCallback() => emit(new
    {
        type = "incumbent",
        phase,
        component,
        objective = ObjectiveValue(),
        bound = BestObjectiveBound(),
        seconds = clock.Elapsed.TotalSeconds,
    });
}
