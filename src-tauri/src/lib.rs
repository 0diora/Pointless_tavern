pub mod cards;
pub mod commands;
pub mod macros;
pub mod model;
pub mod prompt;
pub mod state;
pub mod terminal;
pub mod tools;
pub mod transcript;
pub mod vault;

use state::AppState;
use std::path::PathBuf;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let vault_root = std::env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("user")
        .join("data");

    tauri::Builder::default()
        .manage(AppState::new(vault_root))
        .invoke_handler(tauri::generate_handler![
            commands::get_snapshot,
            commands::save_settings,
            commands::list_categories,
            commands::create_category,
            commands::create_workspace,
            commands::select_workspace,
            commands::list_workspace_files,
            commands::read_workspace_file,
            commands::write_workspace_file,
            commands::delete_workspace_file,
            commands::list_cards,
            commands::get_card,
            commands::save_card,
            commands::copy_card_to_workspace,
            commands::import_st_card_json,
            commands::import_st_card_png,
            commands::export_st_card,
            commands::get_transcript,
            commands::revise_message,
            commands::preview_macros,
            commands::send_chat_turn,
            commands::list_proposals,
            commands::get_logs,
            commands::run_command,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pointless Tavern");
}
