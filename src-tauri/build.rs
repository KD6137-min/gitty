fn main() {
    println!("cargo:rustc-env=GITTY_TARGET={}", std::env::var("TARGET").unwrap());
    tauri_build::build();
}
