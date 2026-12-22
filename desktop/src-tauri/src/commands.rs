//! Tauri IPC surface. All heavy work runs off the UI thread.

use crate::domain::Snapshot;
use crate::excel::reader::{self, DataReport, ParsedWorkbook};
use crate::solver::{Progress, SolveOptions};
use crate::workflow::edit::{self, FixRequest};
use crate::workflow::late::{self, LatePreview, OnFull};
use crate::workflow::schedule::{SolveContext, SolveReport};
use crate::workflow::solve::{self, ChangePreview, Settings};
use crate::workflow::view::{self, WorkspaceView};
use crate::workflow::store;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, Manager, State};

const UNDO_LIMIT: usize = 50;
const PROGRESS_EVENT: &str = "solve-progress";

#[derive(Default)]
struct Workspace {
    /// Workbook waiting to be solved.
    import: Option<ParsedWorkbook>,
    /// Workbook waiting to be applied as a late enrollment or rectification.
    change: Option<ParsedWorkbook>,
    snapshot: Option<Snapshot>,
    history: Vec<Snapshot>,
}

impl Workspace {
    fn view(&self) -> Result<WorkspaceView, String> {
        let snapshot = self.snapshot.as_ref().ok_or("No timetable is open.")?;
        Ok(view::build(snapshot, self.history.len()))
    }
    fn replace(&mut self, next: Snapshot) {
        if let Some(previous) = self.snapshot.replace(next) {
            self.history.push(previous);
            if self.history.len() > UNDO_LIMIT {
                self.history.remove(0);
            }
        }
    }
}

#[derive(Default)]
pub struct AppState {
    workspace: Arc<Mutex<Workspace>>,
    cancel: Arc<AtomicBool>,
    busy: Arc<AtomicBool>,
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

#[tauri::command]
pub async fn open_snapshot(state: State<'_, AppState>, path: String) -> Result<WorkspaceView, String> {
    run(&state, move |workspace, _| {
        let snapshot = store::load(&PathBuf::from(path))?;
        let mut ws = lock(&workspace);
        ws.snapshot = Some(snapshot);
        ws.history.clear();
        ws.view()
    })
    .await
}

#[tauri::command]
pub async fn get_workspace(state: State<'_, AppState>) -> Result<Option<WorkspaceView>, String> {
    Ok(lock(&state.workspace).view().ok())
}

#[tauri::command]
pub async fn solve_timetable(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: Settings,
) -> Result<Solved, String> {
    run(&state, move |workspace, cancel| {
        let parsed = lock(&workspace).import.clone().ok_or("Import a workbook first.")?;
        let (snapshot, report) =
            with_context(&app, &cancel, |ctx| solve::solve_new(&parsed, &settings, ctx))?;
        let mut ws = lock(&workspace);
        ws.snapshot = Some(snapshot);
        ws.history.clear();
        Ok(Solved { view: ws.view()?, report: Some(report) })
    })
    .await
}

#[tauri::command]
pub fn cancel_solve(state: State<'_, AppState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

fn current(workspace: &Mutex<Workspace>) -> Result<Snapshot, String> {
    lock(workspace).snapshot.clone().ok_or_else(|| "No timetable is open.".into())
}

fn pending_change(workspace: &Mutex<Workspace>) -> Result<ParsedWorkbook, String> {
    lock(workspace).change.clone().ok_or_else(|| "Choose the updated workbook first.".into())
}

#[derive(Serialize)]
pub struct Preview<T> {
    data: DataReport,
    changes: Option<T>,
}

fn preview<T>(
    workspace: &Mutex<Workspace>,
    path: String,
    diff: impl Fn(&Snapshot, &ParsedWorkbook) -> T,
) -> Result<Preview<T>, String> {
    let snapshot = current(workspace)?;
    let parsed = reader::read_workbook(&PathBuf::from(path))?;
    let changes = parsed.report.ok.then(|| diff(&snapshot, &parsed));
    let data = parsed.report.clone();
    lock(workspace).change = Some(parsed);
    Ok(Preview { data, changes })
}

#[tauri::command]
pub async fn preview_rectify(state: State<'_, AppState>, path: String) -> Result<Preview<ChangePreview>, String> {
    run(&state, move |workspace, _| preview(&workspace, path, solve::rectify_preview)).await
}

#[tauri::command]
pub async fn preview_late(state: State<'_, AppState>, path: String) -> Result<Preview<LatePreview>, String> {
    run(&state, move |workspace, _| preview(&workspace, path, late::preview)).await
}

fn commit(workspace: &Mutex<Workspace>, next: Snapshot, report: Option<SolveReport>) -> Result<Solved, String> {
    let mut ws = lock(workspace);
    ws.replace(next);
    Ok(Solved { view: ws.view()?, report })
}

#[tauri::command]
pub async fn apply_rectify(app: AppHandle, state: State<'_, AppState>) -> Result<Solved, String> {
    run(&state, move |workspace, cancel| {
        let (old, parsed) = (current(&workspace)?, pending_change(&workspace)?);
        let (next, report) = with_context(&app, &cancel, |ctx| solve::rectify(&old, &parsed, ctx))?;
        lock(&workspace).change = None;
        commit(&workspace, next, Some(report))
    })
    .await
}

#[tauri::command]
pub async fn apply_late(app: AppHandle, state: State<'_, AppState>, on_full: OnFull) -> Result<Solved, String> {
    run(&state, move |workspace, cancel| {
        let (old, parsed) = (current(&workspace)?, pending_change(&workspace)?);
        let (next, report) = with_context(&app, &cancel, |ctx| late::apply(&old, &parsed, on_full, ctx))?;
        lock(&workspace).change = None;
        commit(&workspace, next, report)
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
) -> Result<Solved, String> {
    run(&state, move |workspace, cancel| {
        let old = current(&workspace)?;
        let request = FixRequest { register, from, to, to_title, to_faculty };
        let next = with_context(&app, &cancel, |ctx| edit::fix_course(&old, &request, ctx))?;
        commit(&workspace, next, None)
    })
    .await
}

#[tauri::command]
pub async fn drop_course(state: State<'_, AppState>, register: String, code: String) -> Result<Solved, String> {
    run(&state, move |workspace, _| {
        let next = edit::drop_course(&current(&workspace)?, &register, &code)?;
        commit(&workspace, next, None)
    })
    .await
}

#[tauri::command]
pub async fn undo(state: State<'_, AppState>) -> Result<WorkspaceView, String> {
    run(&state, move |workspace, _| {
        let mut ws = lock(&workspace);
        let previous = ws.history.pop().ok_or("There is nothing to undo.")?;
        ws.snapshot = Some(previous);
        ws.view()
    })
    .await
}

#[tauri::command]
pub async fn default_export_folder(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    let documents = app.path().document_dir().map_err(|e| e.to_string())?;
    let ws = lock(&state.workspace);
    let snapshot = ws.snapshot.as_ref().ok_or("No timetable is open.")?;
    Ok(store::default_folder(&documents, snapshot).to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn export_pack(
    state: State<'_, AppState>,
    folder: String,
    files: Vec<String>,
) -> Result<Vec<String>, String> {
    run(&state, move |workspace, _| {
        let snapshot = current(&workspace)?;
        let written = store::export(&snapshot, &PathBuf::from(folder), &files)?;
        Ok(written.iter().map(|p| p.to_string_lossy().into_owned()).collect())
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
