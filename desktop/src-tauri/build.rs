fn main() {
    // Only these app commands are available for capability grants; plugins stay private to Rust.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "open_link",
            "save_export",
            "desktop_shell",
            "show_window",
            "assistant_status",
            "assistant_connect",
            "assistant_models",
            "assistant_choose_model",
            "assistant_disconnect",
            "assistant_send",
            "assistant_tool_result",
            "assistant_stop",
        ])),
    )
    .expect("build the Tauri app");
}
