fn main() {
    // Declaring the commands makes each one need an explicit permission.
    let commands = &[
        "app_info",
        "get_settings",
        "set_theme",
        "set_gpu",
        "open_logs",
        "get_hardware",
        "get_models",
        "download_model",
        "cancel_download",
        "delete_model",
        "get_studio",
        "enlarge",
        "stop",
        "save",
        "get_queue",
        "get_queue_rows",
        "add_images",
        "add_folder",
        "set_queue",
        "choose_output",
        "reset_output",
        "start_queue",
        "pause_queue",
        "retry_queue",
        "remove_from_queue",
        "clear_queue",
        "open_result",
        "open_output",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run the Tauri build script");
}
