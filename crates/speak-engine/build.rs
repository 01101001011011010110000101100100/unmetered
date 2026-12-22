//! Links audio.cpp, which `apps/speak/scripts/build-engine.cmd` has built.

use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-env-changed=UNMETERED_AUDIO_CPP_LIB");
    let folder = std::env::var_os("UNMETERED_AUDIO_CPP_LIB")
        .expect("build this with apps/speak/scripts/build-engine.cmd");
    let folder = PathBuf::from(folder);
    for (inside, names) in [
        ("bin", &["audiocpp_static"][..]),
        ("", &["engine_runtime", "cjson_vendor", "yaml_vendor"]),
        ("external/sentencepiece/src", &["sentencepiece"]),
        ("ggml/src/ggml-vulkan", &["ggml-vulkan"]),
        ("ggml/src", &["ggml", "ggml-cpu", "ggml-base"]),
    ] {
        println!(
            "cargo:rustc-link-search=native={}",
            folder.join(inside).display()
        );
        for name in names {
            println!(
                "cargo:rerun-if-changed={}",
                folder.join(inside).join(format!("{name}.lib")).display()
            );
            println!("cargo:rustc-link-lib=static={name}");
        }
    }
    let vulkan = std::env::var("VULKAN_SDK").expect("the Vulkan SDK");
    println!("cargo:rustc-link-search=native={vulkan}/Lib");
    for name in [
        "vulkan-1", "advapi32", "shell32", "ole32", "user32", "delayimp",
    ] {
        println!("cargo:rustc-link-lib=dylib={name}");
    }
    // PCs without a graphics driver have no vulkan-1.dll. The engine looks for
    // it before anything uses it, so it can still run on the processor there.
    println!("cargo:rustc-link-arg-bins=/DELAYLOAD:vulkan-1.dll");
    // Without this, audio.cpp cannot open a model below a folder such as
    // "C:\\Users\\Zoë".
    let manifest = std::env::var("CARGO_MANIFEST_DIR").expect("set by Cargo");
    println!("cargo:rerun-if-changed=utf8.manifest");
    println!("cargo:rustc-link-arg-bins=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg-bins=/MANIFESTINPUT:{manifest}\\utf8.manifest");
}
