//! Tauri IPC surface. All heavy work runs off the UI thread.

use crate::domain::{nomenclature, Snapshot};
use crate::excel::reader::{self, DataReport, ParsedWorkbook};
use crate::solver::{audit, Progress, SolveOptions};
use crate::workflow::edit::{self, FixRequest};
use crate::workflow::history_store::{clean_name, HistoryDetail, HistoryState, HistoryStore, NewVersion};
use crate::workflow::late::{self, LateChoices, LatePreview};
use crate::workflow::schedule::{SolveContext, SolveReport};
use crate::workflow::solve::{self, ChangePreview, Settings};
use crate::workflow::view::{self, WorkspaceView};
use crate::workflow::{restore, store};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, Manager, State};

const PROGRESS_EVENT: &str = "solve-progress";

#[derive(Default)]
struct Workspace {
    /// Workbook waiting to be solved.
    import: Option<ParsedWorkbook>,
    /// Workbook waiting to be applied as a late enrollment or rectification.
    change: Option<ParsedWorkbook>,
    /// The active version's timetable; every other version stays on disk.
    snapshot: Option<Snapshot>,
    active_id: Option<String>,
    store: HistoryStore,
}

impl Workspace {
    fn current(&self) -> Result<&Snapshot, String> {
        self.snapshot.as_ref().ok_or_else(|| "No timetable is open.".into())
    }

    fn view(&self) -> Result<WorkspaceView, String> {
        let snapshot = self.current()?;
        let mut view = view::build(snapshot, self.store.undo_depth(self.active_id.as_deref()));
        if let Some(entry) = self.active_id.as_deref().and_then(|id| self.store.entry(id)) {
            view.active_history_id = Some(entry.id.clone());
            view.active_version = Some(entry.version);
            view.active_name = Some(entry.name.clone());
        }
        Ok(view)
    }

    /// The timetable a change applies to: a version from History, or the one that is open.
    fn base(&self, base_id: Option<String>) -> Result<(Option<String>, Snapshot), String> {
        match base_id {
            Some(id) if self.active_id.as_deref() != Some(id.as_str()) => {
                let snapshot = self.store.load_snapshot(&id)?;
                Ok((Some(id), snapshot))
            }
            _ => Ok((self.active_id.clone(), self.current()?.clone())),
        }
    }

    /// A version from History, or the open timetable when none is named.
    fn chosen(&self, id: Option<String>) -> Result<Snapshot, String> {
        self.base(id).map(|(_, snapshot)| snapshot)
    }

    /// Saves `next` to History and puts it on screen. Nothing changes if it cannot be saved.
    fn commit(&mut self, version: NewVersion, mut next: Snapshot) -> Result<(), String> {
        let entry = self.store.record(version, &mut next)?;
        self.active_id = Some(entry.id);
        self.snapshot = Some(next);
        Ok(())
    }
}

#[derive(Default)]
pub struct AppState {
    workspace: Arc<Mutex<Workspace>>,
    cancel: Arc<AtomicBool>,
    busy: Arc<AtomicBool>,
}

impl AppState {
    /// Blocks new work while the guard lives; fails if something is running.
    pub(crate) fn claim_idle(&self) -> Result<impl Drop + Send, String> {
        if self.busy.swap(true, Ordering::SeqCst) {
            return Err("UniSlot is still working. Update again when it has finished.".into());
        }
        Ok(BusyGuard(self.busy.clone()))
    }

    /// Loads History from `root` and reopens the version that was active last time.
    pub fn restore(&self, root: PathBuf) {
        let mut ws = lock(&self.workspace);
        ws.store = HistoryStore::open(root);
        let Some(id) = ws.store.active_id().map(str::to_string) else { return };
        match ws.store.load_snapshot(&id) {
            Ok(snapshot) => {
                ws.snapshot = Some(snapshot);
                ws.active_id = Some(id);
            }
            Err(_) => ws.store.forget_active(),
        }
    }
}

fn lock(workspace: &Mutex<Workspace>) -> MutexGuard<'_, Workspace> {
    workspace.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

struct BusyGuard(Arc<AtomicBool>);

impl Drop for BusyGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Runs one workspace operation at a time on a blocking thread.
async fn run<T, F>(state: &State<'_, AppState>, work: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(Arc<Mutex<Workspace>>, Arc<AtomicBool>) -> Result<T, String> + Send + 'static,
{
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err("UniSlot is still working on the previous step.".into());
    }
    let guard = BusyGuard(state.busy.clone());
    state.cancel.store(false, Ordering::SeqCst);
    let (workspace, cancel) = (state.workspace.clone(), state.cancel.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        work(workspace, cancel)
    })
    .await
    .map_err(|e| format!("The operation failed unexpectedly: {e}"))?
}

fn with_context<T>(app: &AppHandle, cancel: &AtomicBool, work: impl FnOnce(&SolveContext) -> T) -> T {
    let emit = |progress: Progress| {
        let _ = app.emit(PROGRESS_EVENT, progress);
    };
    work(&SolveContext { options: SolveOptions::default(), on_progress: &emit, cancel })
}

fn nomenclature_file(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(folder.join("nomenclature.json"))
}

fn nomenclature_rows(workspace: &Mutex<Workspace>) -> Vec<nomenclature::Row> {
    let ws = lock(workspace);
    let programs: BTreeSet<&str> =
        ws.snapshot.iter().flat_map(|s| s.students.values()).map(|s| s.program.as_str()).collect();
    nomenclature::rows(&programs)
}

#[tauri::command]
pub async fn list_nomenclature(state: State<'_, AppState>) -> Result<Vec<nomenclature::Row>, String> {
    run(&state, |workspace, _| Ok(nomenclature_rows(&workspace))).await
}

#[tauri::command]
pub async fn save_nomenclature(
    app: AppHandle,
    state: State<'_, AppState>,
    program: String,
    short: String,
) -> Result<Vec<nomenclature::Row>, String> {
    let file = nomenclature_file(&app)?;
    run(&state, move |workspace, _| {
        nomenclature::save(&file, &[nomenclature::Entry { program, short }])?;
        Ok(nomenclature_rows(&workspace))
    })
    .await
}

#[tauri::command]
pub async fn remove_nomenclature(
    app: AppHandle,
    state: State<'_, AppState>,
    program: String,
) -> Result<Vec<nomenclature::Row>, String> {
    let file = nomenclature_file(&app)?;
    run(&state, move |workspace, _| {
        nomenclature::remove(&file, &program)?;
        Ok(nomenclature_rows(&workspace))
    })
    .await
}

#[derive(Serialize)]
pub struct Imported {
    added: usize,
    rows: Vec<nomenclature::Row>,
}

#[tauri::command]
pub async fn import_nomenclature(app: AppHandle, state: State<'_, AppState>, path: String) -> Result<Imported, String> {
    let file = nomenclature_file(&app)?;
    run(&state, move |workspace, _| {
        let entries: Vec<nomenclature::Entry> = reader::read_nomenclature(Path::new(&path))?
            .into_iter()
            .map(|(program, short)| nomenclature::Entry { program, short })
            .collect();
        nomenclature::save(&file, &entries)?;
        Ok(Imported { added: entries.len(), rows: nomenclature_rows(&workspace) })
    })
    .await
}

#[derive(Serialize)]
pub struct Solved {
    view: WorkspaceView,
    report: Option<SolveReport>,
}

#[tauri::command]
pub async fn inspect_workbook(state: State<'_, AppState>, path: String) -> Result<DataReport, String> {
    run(&state, move |workspace, _| {
        let parsed = reader::read_workbook(&PathBuf::from(path))?;
        let report = parsed.report.clone();
        lock(&workspace).import = Some(parsed);
        Ok(report)
    })
    .await
}

/// The name of an opened timetable when the user gave none: the last named change in its log,
/// else the folder or file it came from.
fn derived_name(path: &Path, snapshot: &Snapshot) -> String {
    let logged = snapshot.run_log.iter().rev().find_map(|e| e.name.as_deref().filter(|n| !n.trim().is_empty()));
    let part = if path.file_name().is_some_and(|n| n.eq_ignore_ascii_case("snapshot.json")) {
        path.parent().and_then(Path::file_name)
    } else if path.is_dir() {
        path.file_name()
    } else {
        path.file_stem()
    };
    logged
        .map(str::to_string)
        .or_else(|| part.map(|p| p.to_string_lossy().into_owned()))
        .or_else(|| snapshot.source.as_ref().map(|s| s.file_name.clone()))
        .unwrap_or_else(|| "Opened timetable".into())
}

#[tauri::command]
pub async fn open_snapshot(
    state: State<'_, AppState>,
    path: String,
    name: Option<String>,
) -> Result<WorkspaceView, String> {
    run(&state, move |workspace, _| {
        let path = PathBuf::from(path);
        let snapshot = store::load(&path)?;
        let name = name.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| derived_name(&path, &snapshot));
        let mut ws = lock(&workspace);
        ws.commit(NewVersion { name: &name, action: "open", parent_id: None, before: None }, snapshot)?;
        ws.view()
    })
    .await
}

#[tauri::command]
pub async fn get_workspace(state: State<'_, AppState>) -> Result<Option<WorkspaceView>, String> {
    Ok(lock(&state.workspace).view().ok())
}

#[tauri::command]
pub async fn get_history(state: State<'_, AppState>) -> Result<HistoryState, String> {
    Ok(lock(&state.workspace).store.state())
}

/// Read-only, so it stays available while a solve is running.
#[tauri::command]
pub async fn get_history_detail(state: State<'_, AppState>, id: String) -> Result<HistoryDetail, String> {
    let workspace = state.workspace.clone();
    tauri::async_runtime::spawn_blocking(move || lock(&workspace).store.detail(&id))
        .await
        .map_err(|e| format!("The operation failed unexpectedly: {e}"))?
}

#[tauri::command]
pub async fn activate_history(state: State<'_, AppState>, id: String) -> Result<WorkspaceView, String> {
    run(&state, move |workspace, _| {
        let mut ws = lock(&workspace);
        let snapshot = ws.store.load_snapshot(&id)?;
        ws.store.set_active(Some(id.clone()))?;
        ws.snapshot = Some(snapshot);
        ws.active_id = Some(id);
        ws.view()
    })
    .await
}

#[tauri::command]
pub async fn rename_history(state: State<'_, AppState>, id: String, name: String) -> Result<HistoryState, String> {
    run(&state, move |workspace, _| {
        let mut ws = lock(&workspace);
        let history = ws.store.rename(&id, &name)?;
        // The open copy carries the name in its run log too.
        if ws.active_id.as_deref() == Some(id.as_str()) && ws.store.entry(&id).is_some_and(|e| e.action != "open") {
            if let Some(step) = ws.snapshot.as_mut().and_then(|s| s.run_log.last_mut()) {
                step.name = Some(clean_name(&name)?);
            }
        }
        Ok(history)
    })
    .await
}

#[tauri::command]
pub async fn solve_timetable(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: Settings,
    name: String,
) -> Result<Solved, String> {
    let name = clean_name(&name)?;
    run(&state, move |workspace, cancel| {
        let parsed = lock(&workspace).import.clone().ok_or("Import a workbook first.")?;
        let (snapshot, report) =
            with_context(&app, &cancel, |ctx| solve::solve_new(&parsed, &settings, ctx))?;
        let mut ws = lock(&workspace);
        ws.commit(NewVersion { name: &name, action: "solve", parent_id: None, before: None }, snapshot)?;
        Ok(Solved { view: ws.view()?, report: Some(report) })
    })
    .await
}

#[tauri::command]
pub fn cancel_solve(state: State<'_, AppState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

/// The counts of the version a preview was computed against.
#[derive(Serialize)]
pub struct BaseSummary {
    id: Option<String>,
    version: Option<u32>,
    name: Option<String>,
    students: usize,
    courses: usize,
    registrations: usize,
    red_students: usize,
}

#[derive(Serialize)]
pub struct Preview<T> {
    data: DataReport,
    changes: Option<T>,
    base: BaseSummary,
}

/// Diffs a workbook against the chosen version. Without a `path` the last one read is used again.
fn preview<T>(
    workspace: &Mutex<Workspace>,
    path: Option<String>,
    base_id: Option<String>,
    diff: impl Fn(&Snapshot, &ParsedWorkbook) -> T,
) -> Result<Preview<T>, String> {
    let (id, snapshot, entry) = {
        let ws = lock(workspace);
        let (id, snapshot) = ws.base(base_id)?;
        let entry = id.as_deref().and_then(|id| ws.store.entry(id)).map(|e| (e.version, e.name.clone()));
        (id, snapshot, entry)
    };
    let parsed = match path {
        Some(path) => reader::read_workbook(&PathBuf::from(path))?,
        None => lock(workspace).change.clone().ok_or("Choose the updated workbook first.")?,
    };
    let changes = parsed.report.ok.then(|| diff(&snapshot, &parsed));
    let data = parsed.report.clone();
    lock(workspace).change = Some(parsed);
    let base = BaseSummary {
        id,
        version: entry.as_ref().map(|e| e.0),
        name: entry.map(|e| e.1),
        students: snapshot.students.len(),
        courses: snapshot.course_sections.len(),
        registrations: snapshot.enrollment_rows.len(),
        red_students: audit::audit(&snapshot, &BTreeMap::new()).red.len(),
    };
    Ok(Preview { data, changes, base })
}

#[tauri::command]
pub async fn preview_rectify(
    state: State<'_, AppState>,
    path: Option<String>,
    base_id: Option<String>,
) -> Result<Preview<ChangePreview>, String> {
    run(&state, move |workspace, _| preview(&workspace, path, base_id, solve::rectify_preview)).await
}

#[tauri::command]
pub async fn preview_late(
    state: State<'_, AppState>,
    path: Option<String>,
    base_id: Option<String>,
) -> Result<Preview<LatePreview>, String> {
    run(&state, move |workspace, _| preview(&workspace, path, base_id, late::preview)).await
}

/// The base of a pending change and the workbook that makes it.
fn pending(
    workspace: &Mutex<Workspace>,
    base_id: Option<String>,
) -> Result<(Option<String>, Snapshot, ParsedWorkbook), String> {
    let ws = lock(workspace);
    let (parent, old) = ws.base(base_id)?;
    let parsed = ws.change.clone().ok_or("Choose the updated workbook first.")?;
    Ok((parent, old, parsed))
}

/// Records `next` as a child of `parent`; `old` is the timetable it was made from.
fn finish(
    workspace: &Mutex<Workspace>,
    name: &str,
    action: &str,
    parent: Option<String>,
    old: &Snapshot,
    next: Snapshot,
    report: Option<SolveReport>,
) -> Result<Solved, String> {
    let mut ws = lock(workspace);
    ws.commit(NewVersion { name, action, parent_id: parent.as_deref(), before: Some(old) }, next)?;
    if matches!(action, "late" | "rectify") {
        ws.change = None;
    }
    Ok(Solved { view: ws.view()?, report })
}

#[tauri::command]
pub async fn apply_rectify(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    base_id: Option<String>,
) -> Result<Solved, String> {
    let name = clean_name(&name)?;
    run(&state, move |workspace, cancel| {
        let (parent, old, parsed) = pending(&workspace, base_id)?;
        let (next, report) = with_context(&app, &cancel, |ctx| solve::rectify(&old, &parsed, ctx))?;
        finish(&workspace, &name, "rectify", parent, &old, next, Some(report))
    })
    .await
}

#[tauri::command]
pub async fn apply_late(
    app: AppHandle,
    state: State<'_, AppState>,
    choices: LateChoices,
    name: String,
    base_id: Option<String>,
) -> Result<Solved, String> {
    let name = clean_name(&name)?;
    run(&state, move |workspace, cancel| {
        let (parent, old, parsed) = pending(&workspace, base_id)?;
        let (next, report) = with_context(&app, &cancel, |ctx| late::apply(&old, &parsed, &choices, ctx))?;
        finish(&workspace, &name, "late", parent, &old, next, report)
    })
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn fix_course(
    app: AppHandle,
    state: State<'_, AppState>,
    register: String,
    from: String,
    to: String,
    to_title: Option<String>,
    to_faculty: Option<String>,
    name: String,
) -> Result<Solved, String> {
    let name = clean_name(&name)?;
    run(&state, move |workspace, cancel| {
        let (parent, old) = lock(&workspace).base(None)?;
        let request = FixRequest { register, from, to, to_title, to_faculty };
        let next = with_context(&app, &cancel, |ctx| edit::fix_course(&old, &request, ctx))?;
        finish(&workspace, &name, "fix-course", parent, &old, next, None)
    })
    .await
}

#[tauri::command]
pub async fn drop_course(
    state: State<'_, AppState>,
    register: String,
    code: String,
    name: String,
) -> Result<Solved, String> {
    let name = clean_name(&name)?;
    run(&state, move |workspace, _| {
        let (parent, old) = lock(&workspace).base(None)?;
        let next = edit::drop_course(&old, &register, &code)?;
        finish(&workspace, &name, "drop-course", parent, &old, next, None)
    })
    .await
}

#[tauri::command]
pub async fn remove_student(state: State<'_, AppState>, register: String, name: String) -> Result<Solved, String> {
    let name = clean_name(&name)?;
    run(&state, move |workspace, _| {
        let (parent, old) = lock(&workspace).base(None)?;
        let next = edit::remove_student(&old, &register)?;
        finish(&workspace, &name, "remove-student", parent, &old, next, None)
    })
    .await
}

/// What differs between History version `id` and the open timetable.
#[tauri::command]
pub async fn preview_restore(state: State<'_, AppState>, id: String) -> Result<Vec<restore::Change>, String> {
    run(&state, move |workspace, _| {
        let ws = lock(&workspace);
        restore::changes(&ws.store.load_snapshot(&id)?, ws.current()?)
    })
    .await
}

#[tauri::command]
pub async fn restore_changes(
    state: State<'_, AppState>,
    id: String,
    changes: Vec<String>,
    name: String,
) -> Result<Solved, String> {
    let name = clean_name(&name)?;
    run(&state, move |workspace, _| {
        let (parent, old, earlier) = {
            let ws = lock(&workspace);
            let (parent, old) = ws.base(None)?;
            (parent, old, ws.store.load_snapshot(&id)?)
        };
        let next = restore::restore(&earlier, &old, &changes)?;
        finish(&workspace, &name, "restore", parent, &old, next, None)
    })
    .await
}

/// Goes back to the version this one was made from, keeping both in History.
#[tauri::command]
pub async fn undo(state: State<'_, AppState>) -> Result<WorkspaceView, String> {
    run(&state, move |workspace, _| {
        let mut ws = lock(&workspace);
        let active = ws.active_id.clone().ok_or("There is nothing to undo.")?;
        let (parent, snapshot) = ws.store.step_back(&active)?;
        ws.snapshot = Some(snapshot);
        ws.active_id = Some(parent);
        ws.view()
    })
    .await
}

#[tauri::command]
pub async fn default_export_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    history_id: Option<String>,
) -> Result<String, String> {
    let documents = app.path().document_dir().map_err(|e| e.to_string())?;
    let snapshot = lock(&state.workspace).chosen(history_id)?;
    Ok(store::default_folder(&documents, &snapshot).to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn export_pack(
    state: State<'_, AppState>,
    folder: String,
    files: Vec<String>,
    history_id: Option<String>,
) -> Result<Vec<String>, String> {
    run(&state, move |workspace, _| {
        let snapshot = lock(&workspace).chosen(history_id)?;
        let written = store::export(&snapshot, &PathBuf::from(folder), &files)?;
        Ok(written.iter().map(|p| p.to_string_lossy().into_owned()).collect())
    })
    .await
}

#[tauri::command]
pub async fn export_courses(
    state: State<'_, AppState>,
    folder: String,
    codes: Vec<String>,
    history_id: Option<String>,
) -> Result<Vec<String>, String> {
    run(&state, move |workspace, _| {
        let snapshot = lock(&workspace).chosen(history_id)?;
        let written = store::export_courses(&snapshot, &PathBuf::from(folder), &codes)?;
        Ok(vec![written.to_string_lossy().into_owned()])
    })
    .await
}

/// Opens an export folder in Explorer. Only existing directories are accepted.
#[tauri::command]
pub fn open_folder(path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !path.is_dir() {
        return Err("That folder does not exist.".into());
    }
    std::process::Command::new("explorer.exe")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open the folder: {e}"))
}
