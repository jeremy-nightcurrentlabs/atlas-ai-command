fn main() {
    // The web view of Android asks OwnPc.kt about a certificate it does not know, by these lines (.cargo/config.toml).
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") && std::env::var("WRY_RUSTWEBVIEWCLIENT_CLASS_EXTENSION").is_err() {
        panic!("src-tauri/.cargo/config.toml was not read: run cargo inside mobile/src-tauri");
    }
    // Naming the commands here means that only pages with a permission may call them (capabilities/main.json).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "read_address",
        "tidy_code",
        "look",
        "open_pc",
        "forget",
        "first_start",
    ])))
    .expect("the app could not be prepared");
}
