fn main() {
    // Declaring the commands makes each one need an explicit permission.
    let commands = &["app_info", "get_settings", "set_theme", "open_logs"];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run the Tauri build script");
}
