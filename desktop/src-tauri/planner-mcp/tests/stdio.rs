use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
};

/// Only malformed calls cross this test's stdio boundary. Never consult an OS credential store.
#[test]
fn executable_negotiates_and_rejects_nested_unknown_fields() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_orbyn-planner-mcp"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut reader = BufReader::new(child.stdout.take().unwrap());
    let mut rpc = |request: Value| {
        writeln!(child.stdin.as_mut().unwrap(), "{request}").unwrap();
        if request.get("id").is_none() {
            return Value::Null;
        }
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        let reply: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(reply["id"], request["id"]);
        reply["result"].clone()
    };
    let info = rpc(
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{
        "protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}),
    );
    assert_eq!(info["protocolVersion"], "2025-06-18");
    assert_eq!(info["serverInfo"]["name"], "orbyn-planner-mcp");
    rpc(json!({"jsonrpc":"2.0","method":"notifications/initialized"}));
    let result = rpc(
        json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{
        "name":"orbyn_planner_task_create","arguments":{"operation_id":"b66f91f9-dff4-4d34-83c3-a05c83eb6a07","list_id":"inbox","title":"test","checklist":[{"title":"Review","extra":"private"}]}}}),
    );
    assert_eq!(result["isError"], true);
    assert_eq!(result["structuredContent"]["error"], "invalid_input");
    assert!(!result.to_string().contains("private"));
    drop(child.stdin.take());
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    assert!(output.stderr.is_empty());
}
