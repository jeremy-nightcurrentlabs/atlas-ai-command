fn main() {
    // Naming the commands here means that only pages with a permission may call them (capabilities/main.json).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "read_address",
        "look",
        "open_pc",
        "first_start",
    ])))
    .expect("the app could not be prepared");
}
