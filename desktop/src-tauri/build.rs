fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/reminders/notifications.m");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
        cc::Build::new()
            .file("src/reminders/notifications.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("planner_notifications");
    }
    // Only these app commands are available for capability grants; plugins stay private to Rust.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "open_link",
            "save_export",
            "desktop_shell",
            "show_window",
            "planner_bridge",
        ]),
    ))
    .expect("build the Tauri app");
}
