//! Links ncnn, which `apps/upscaler/scripts/build-engine.cmd` has built.

use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-env-changed=UNMETERED_NCNN");
    println!("cargo:rerun-if-changed=src/network.cpp");
    let folder = std::env::var_os("UNMETERED_NCNN")
        .expect("build this with apps/upscaler/scripts/build-engine.cmd");
    let folder = PathBuf::from(folder);
    cc::Build::new()
        .cpp(true)
        .std("c++17")
        .file("src/network.cpp")
        .include(folder.join("include/ncnn"))
        .compile("network");
    let lib = folder.join("lib");
    println!("cargo:rustc-link-search=native={}", lib.display());
    for name in ["ncnn", "glslang", "glslang-default-resource-limits"] {
        println!(
            "cargo:rerun-if-changed={}",
            lib.join(format!("{name}.lib")).display()
        );
        println!("cargo:rustc-link-lib=static={name}");
    }
}
