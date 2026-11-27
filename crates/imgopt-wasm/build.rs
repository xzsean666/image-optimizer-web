fn main() {
    println!("cargo:rerun-if-changed=c_src/shim.c");
    if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("wasm32") {
        cc::Build::new()
            .file("c_src/shim.c")
            .warnings(false)
            .compile("wasm_stdio_shim");
    }
}
