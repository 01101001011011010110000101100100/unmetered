fn main() {
    // Declaring the commands makes each one need an explicit permission.
    let commands = &[
        "app_info",
        "get_settings",
        "set_theme",
        "open_logs",
        "get_hardware",
        "get_models",
        "download_model",
        "cancel_download",
        "delete_model",
        "set_gpu",
        "get_voices",
        "make_sample",
        "get_speeches",
        "speak",
        "stop_speech",
        "resume_speech",
        "get_pieces",
        "redo_piece",
        "cancel_making",
        "speech_text",
        "save_speech",
        "delete_speech",
        "get_loaded",
        "unload_model",
        "start_sample",
        "get_sample",
        "stop_sample",
        "add_sample",
        "describe_voice",
        "save_voice",
        "drop_samples",
        "delete_voice",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run the Tauri build script");
}
