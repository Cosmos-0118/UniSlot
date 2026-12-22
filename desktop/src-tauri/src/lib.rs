//! UniSlot Desktop: clash-free evening timetables.

pub mod commands;
pub mod domain;
pub mod excel;
pub mod solver;
pub mod update;
pub mod workflow;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(commands::AppState::default())
        .manage(update::UpdateState::default())
        .setup(|app| {
            let data = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("UniSlot"));
            domain::nomenclature::load(&data.join("nomenclature.json"));
            app.state::<commands::AppState>().restore(data.join("history"));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::inspect_workbook,
            commands::open_snapshot,
            commands::get_workspace,
            commands::get_history,
            commands::get_history_detail,
            commands::activate_history,
            commands::rename_history,
            commands::solve_timetable,
            commands::cancel_solve,
            commands::preview_rectify,
            commands::preview_late,
            commands::apply_rectify,
            commands::apply_late,
            commands::fix_course,
            commands::drop_course,
            commands::remove_student,
            commands::preview_restore,
            commands::restore_changes,
            commands::undo,
            commands::default_export_folder,
            commands::export_pack,
            commands::export_courses,
            commands::open_folder,
            commands::list_nomenclature,
            commands::save_nomenclature,
            commands::remove_nomenclature,
            commands::import_nomenclature,
            update::check_update,
            update::install_update,
            update::cancel_update,
            update::open_release_page,
        ])
        .run(tauri::generate_context!())
        .expect("UniSlot failed to start");
}
