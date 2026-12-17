fn main() {
    // Declaring the commands makes each one need an explicit permission.
    let commands = &[
        "app_info",
        "get_settings",
        "set_theme",
        "open_logs",
        "open_document",
        "get_hardware",
        "get_models",
        "download_model",
        "cancel_download",
        "delete_model",
        "get_jobs",
        "search_jobs",
        "pick_files",
        "set_options",
        "get_microphones",
        "set_microphone",
        "set_dictation",
        "close_overlay",
        "cancel_job",
        "retry_job",
        "remove_job",
        "get_transcript",
        "edit_segment",
        "label_speakers",
        "rename_speaker",
        "set_speaker",
        "clear_speakers",
        "transcript_text",
        "export_transcript",
        "start_recording",
        "stop_recording",
        "get_recording",
        "export_recording",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run the Tauri build script");
}
