//! UniSlot Desktop: clash-free evening timetables.

pub mod commands;
pub mod domain;
pub mod excel;
pub mod solver;
pub mod workflow;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(commands::AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::inspect_workbook,
            commands::open_snapshot,
            commands::get_workspace,
            commands::solve_timetable,
            commands::cancel_solve,
            commands::preview_rectify,
            commands::preview_late,
            commands::apply_rectify,
            commands::apply_late,
            commands::fix_course,
            commands::drop_course,
            commands::undo,
            commands::default_export_folder,
            commands::export_pack,
            commands::open_folder,
        ])
        .run(tauri::generate_context!())
        .expect("UniSlot failed to start");
}
