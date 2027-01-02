use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
};

#[rustfmt::skip]
#[path = "../../../orbyn-engineering/crates/orbyn-core/src/tools/mcp/code/declare.rs"]
mod declare;
#[rustfmt::skip]
#[path = "../../../orbyn-engineering/crates/orbyn-core/src/tools/mcp/tools/definitions.rs"]
mod definitions;
#[cfg(planner_connector)]
pub(super) mod connector {
    use serde_json::Value;
    use std::sync::LazyLock;
    include!(concat!(env!("OUT_DIR"), "/lookup.rs"));

    pub(super) fn catalog() -> &'static [Value] {
        &TOOLS
    }
}
use definitions::TOOLS;
include!(concat!(env!("OUT_DIR"), "/engineering.rs"));

const READS: [&str; 6] = [
    "reminder_status",
    "task_search",
    "task_get",
    "organization_get",
    "progress_get",
    "event_get",
];
const EFFECTS: [&str; 19] = [
    "task_create",
    "task_edit",
    "task_complete",
    "task_duplicate",
    "task_trash",
    "task_restore",
    "task_repeat",
    "reminder_set",
    "reminder_dismiss",
    "reminder_snooze",
    "checklist_edit",
    "checklist_change",
    "list_save",
    "project_save",
    "section_edit",
    "event_create",
    "event_reschedule",
    "plan_preview",
    "plan_apply",
];

// Source guard only. A runtime approval needs the host's binding, policy and actual dispatcher.
fn gate_contract() {
    let source = include_str!(
        "../../../orbyn-engineering/crates/orbyn-core/src/tools/mcp/tools/dispatch/mod.rs"
    );
    #[cfg(planner_connector)]
    {
        let mut branch = source;
        for marker in [
            "if crate::tools::mcp::planner::known(name)",
            "self.refuse_for_crew_worker(",
            "self.is_crew_worker(binding)? || !self.mcp.planner_live(binding)",
            ".prepare(",
            "Verdict::Deny(reason) = self.gate.request(",
            "return Err(CoreError::PolicyDenied(reason))",
            ".execute(",
            "self.mcp.planner_live(binding)",
        ] {
            branch = branch
                .split_once(marker)
                .unwrap_or_else(|| panic!("review Planner dispatch at {marker}"))
                .1;
        }
    }
    let mut rest = source;
    for marker in [
        "pub async fn call_orbyn_tool(",
        "let tool = TOOLS",
        ".find(|tool| tool.name == name)",
        "self.refuse_for_crew_worker(",
        "if tool.effect {",
        "kind: ActionKind::Tool",
        "target: name.to_owned()",
        "detail: args.clone()",
        "Verdict::Deny(reason) = self.gate.request(",
        "return Err(CoreError::PolicyDenied(reason))",
        "self.run_orbyn_tool(binding, name, args).await",
    ] {
        rest = rest
            .split_once(marker)
            .unwrap_or_else(|| panic!("review dispatcher change at {marker}"))
            .1;
    }
    assert!(tool_specs(false).any(|t| has_effect(t["name"].as_str().unwrap())));
    assert!(tool_specs(false).any(|t| !has_effect(t["name"].as_str().unwrap())));
}

pub fn check() {
    gate_contract();
    let program = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../desktop/src-tauri/target/debug")
        .join(format!("orbyn-planner-mcp{}", std::env::consts::EXE_SUFFIX));
    let mut child = Command::new(program)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("build orbyn-planner-mcp first");
    let mut reader = BufReader::new(child.stdout.take().unwrap());
    let mut rpc = |id: Option<usize>, method: &str, params: Value| {
        let mut request = json!({"jsonrpc":"2.0", "method":method, "params":params});
        if let Some(id) = id {
            request["id"] = json!(id);
        }
        writeln!(child.stdin.as_mut().unwrap(), "{request}").unwrap();
        if id.is_none() {
            return Value::Null;
        }
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        let reply: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(reply["id"], request["id"]);
        assert!(reply.get("error").is_none(), "{reply}");
        reply["result"].clone()
    };
    let info = rpc(
        Some(0),
        "initialize",
        json!({"protocolVersion":PROTOCOL_VERSION,
        "capabilities":{}, "clientInfo":{"name":"synthetic","version":"1"}}),
    );
    assert_eq!(info["protocolVersion"], PROTOCOL_VERSION);
    rpc(None, "notifications/initialized", json!({}));
    let catalog = rpc(Some(1), "tools/list", json!({}));
    let tools = catalog["tools"].as_array().unwrap();
    let mut expected: BTreeSet<_> = READS.into_iter().chain(EFFECTS).collect();
    assert_eq!(MAX_REQUEST_BYTES, 512 * 1024);
    assert_eq!(MAX_RESULT_BYTES, 256 * 1024);
    let oversized = json!({"notes":"x".repeat(MAX_RESULT_BYTES)}).to_string();
    assert!(oversized.len() < MAX_REQUEST_BYTES);
    let clipped = text_result(&oversized, false);
    assert!(
        serde_json::from_str::<Value>(clipped["content"][0]["text"].as_str().unwrap()).is_err()
    );
    #[cfg(planner_connector)]
    assert_eq!(connector::catalog().len(), tools.len());
    let mut partial = Vec::new();
    for (i, tool) in tools.iter().enumerate() {
        let name = tool["name"].as_str().unwrap();
        let short = name.strip_prefix("orbyn_planner_").unwrap();
        assert!(expected.remove(short), "unexpected or duplicate {name}");
        assert_eq!(tool["annotations"]["readOnlyHint"], READS.contains(&short));
        assert_eq!(tool["inputSchema"]["additionalProperties"], false);
        assert!(tool["inputSchema"].to_string().len() < 64 * 1024);
        #[cfg(planner_connector)]
        {
            assert!(is_tool(name));
            assert_eq!(has_effect(name), EFFECTS.contains(&short));
            assert!(
                connector::catalog().contains(tool),
                "catalog drift for {name}"
            );
        }
        #[cfg(not(planner_connector))]
        assert!(
            !is_tool(name) && !has_effect(name),
            "recheck Engineering registration for {name}"
        );
        let decl = declare::declaration(tool);
        if decl.contains(": unknown") {
            partial.push(short);
        }
        if short == "plan_apply" {
            for field in [
                "plan: {",
                if cfg!(planner_connector) {
                    "tasks: ({"
                } else {
                    "tasks: {"
                },
                "list_id: string",
                if cfg!(planner_connector) {
                    "approved: true;"
                } else {
                    "approved: boolean"
                },
            ] {
                assert!(decl.contains(field), "{decl}");
            }
            assert_eq!(tool["inputSchema"]["properties"]["approved"]["const"], true);
        }
        // Strictly invalid requests only. No valid command can reach the pairing vault.
        let result = rpc(
            Some(i + 2),
            "tools/call",
            json!({"name":name, "arguments":{"unexpected":"private"}}),
        );
        assert_eq!(result["isError"], true, "{name}");
        assert_eq!(result["structuredContent"]["error"], "invalid_input");
        assert!(!result.to_string().contains("private"));
        assert_eq!(result["content"].as_array().unwrap().len(), 1);
        let body = &result["structuredContent"];
        let forwarded = text_result(&body.to_string(), true);
        assert_eq!(forwarded["isError"], true);
        assert_eq!(forwarded["content"][0]["text"], body.to_string());
        let reduced = without_repeated_text(result);
        assert_eq!(reduced["content"], json!([]));
        assert_eq!(reduced["structuredContent"]["error"], "invalid_input");
    }
    assert!(expected.is_empty());
    let allowed_partial = if cfg!(planner_connector) { 0 } else { 15 };
    assert!(
        partial.len() <= allowed_partial,
        "declaration regression: {partial:?}"
    );
    drop(child.stdin.take());
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success() && output.stderr.is_empty());
    println!(
        "{PROTOCOL_VERSION}: 25 tools (6 reads, 19 effects), {} catalog bytes, {} registered, {} partial declarations: {}",
        catalog.to_string().len(),
        if cfg!(planner_connector) {
            tools.len()
        } else {
            0
        },
        partial.len(),
        partial.join(", ")
    );
}
