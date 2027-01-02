//! Compile only the pure functions from the adjacent source. Do not build or
//! initialize the application, open a profile or link its service dependencies.
use std::{env, fs, path::PathBuf};

fn fragment(path: &str, start: &str, end: &str) -> String {
    let path = format!("../../orbyn-engineering/crates/orbyn-core/src/{path}");
    println!("cargo:rerun-if-changed={path}");
    let source = fs::read_to_string(path).expect("read adjacent Engineering checkout");
    let body = &source[source.find(start).expect("Engineering function moved")..];
    body[..body.find(end).expect("Engineering boundary moved")].to_owned()
}

fn main() {
    let tools = "tools/mcp/tools/mod.rs";
    let source = fs::read_to_string(format!(
        "../../orbyn-engineering/crates/orbyn-core/src/{tools}"
    ))
    .unwrap();
    let first = if source.contains("fn arg_schema(") {
        "fn arg_schema("
    } else {
        "pub(crate) fn tool_specs("
    };
    let registry = fragment(tools, first, "fn text<");
    // The connector is opt-in. Compile the real lookup functions and catalog
    // without linking the host or opening a session.
    println!("cargo:rustc-check-cfg=cfg(planner_connector)");
    if registry.contains("super::planner::known") {
        println!("cargo:rustc-cfg=planner_connector");
        let lookup = fragment(
            "tools/mcp/planner/mod.rs",
            "const READS:",
            "struct Session {",
        );
        let catalog =
            "../../orbyn-engineering/crates/orbyn-core/src/tools/mcp/planner/catalog.json";
        println!("cargo:rerun-if-changed={catalog}");
        let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
        fs::copy(catalog, out.join("catalog.json")).unwrap();
        fs::write(out.join("lookup.rs"), lookup).unwrap();
    }
    let limits = fragment(
        "tools/mcp/mod.rs",
        "const MAX_RESULT_BYTES:",
        "/// The token is unknown",
    );
    let results = fragment("tools/mcp/mod.rs", "fn capped(", "fn string_list(");
    let acp = fragment(
        "agents/runtime/acp_mcp_bridge.rs",
        "fn without_repeated_text(",
        "#[cfg(test)]",
    );
    let protocol = fragment(
        "tools/mcp/mod.rs",
        "const PROTOCOL_VERSION:",
        "const METHOD_NOT_FOUND:",
    );
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    fs::write(
        out.join("engineering.rs"),
        format!("{protocol}\n{limits}\n{results}\n{registry}\n{acp}"),
    )
    .unwrap();
}
