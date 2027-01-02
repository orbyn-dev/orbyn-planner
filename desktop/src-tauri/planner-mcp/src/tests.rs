use super::*;
use planner_bridge::fixture;

impl Dispatch for fixture::Peer {
    async fn dispatch(&self, action: &str, args: Value) -> Result<Value, &'static str> {
        fixture::call(self.clone(), action, args).await
    }
}
use std::{
    io::{BufRead, Write},
    process::{Command, Stdio},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream},
    sync::mpsc,
};

struct Client(BufReader<DuplexStream>);
impl Client {
    async fn rpc(&mut self, id: u32, method: &str, params: Value) -> Value {
        let mut line = json!({"jsonrpc":"2.0","method":method,"params":params});
        if id != 0 {
            line["id"] = json!(id)
        }
        self.0
            .get_mut()
            .write_all(format!("{line}\n").as_bytes())
            .await
            .unwrap();
        if id == 0 {
            return Value::Null;
        }
        let mut reply = String::new();
        tokio::time::timeout(Duration::from_secs(20), self.0.read_line(&mut reply))
            .await
            .unwrap()
            .unwrap();
        let value: Value = serde_json::from_str(&reply).unwrap();
        assert_eq!(value["id"], id);
        assert!(value.get("error").is_none(), "{value}");
        value["result"].clone()
    }
    async fn call(&mut self, name: &str, args: Value) -> Value {
        let response = self
            .rpc(
                3,
                "tools/call",
                json!({"name":format!("orbyn_planner_{name}"),"arguments":args}),
            )
            .await;
        response["structuredContent"].clone()
    }
}

#[tokio::test]
async fn native_negotiated_tools_to_disposable_planner() {
    run(true).await
}
#[tokio::test]
async fn negotiated_tools_to_disposable_planner() {
    run(false).await
}
async fn run(native: bool) {
    let (tx, mut rx) = mpsc::channel::<planner_bridge::Job>(4);
    let tx = fixture::Peer { queue: tx, native };
    let peer = tokio::task::spawn_blocking(move || {
        let mut child = Command::new("node")
            .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../../../web"))
            .args([
                "--experimental-transform-types",
                "scripts/bridge-fixture.mjs",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut reader = std::io::BufReader::new(child.stdout.take().unwrap());
        while let Some(job) = rx.blocking_recv() {
            writeln!(
                child.stdin.as_mut().unwrap(),
                "{}",
                serde_json::to_string(&job.call).unwrap()
            )
            .unwrap();
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            let _ = job.reply.send(serde_json::from_str(&line).unwrap());
            if line.contains("\"revoked\":true") {
                break;
            }
        }
        drop(child.stdin.take());
        assert!(child.wait().unwrap().success());
    });
    let expires = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis()
        + 60000;
    let grant = json!({"lists":["inbox"],"calendars":["personal"],"calendar_access":true,"write":true,"create":true,"tags":["b01cd126-640d-48b5-8929-cef11aa28901"],"expires":expires});
    assert_eq!(
        fixture::call(tx.clone(), "bad-key", json!({}))
            .await
            .unwrap_err(),
        "authentication_failed"
    );
    assert_eq!(
        fixture::call(tx.clone(), "pair", grant).await.unwrap()["paired"],
        true
    );
    let (a, b) = tokio::io::duplex(65536);
    let planner = Planner(tx.clone());
    let server =
        tokio::spawn(async move { planner.serve(a).await.unwrap().waiting().await.unwrap() });
    let mut c = Client(BufReader::new(b));
    let info=c.rpc(1,"initialize",json!({"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"fixture","version":"1"}})).await;
    assert_eq!(info["protocolVersion"], "2025-06-18");
    c.rpc(0, "notifications/initialized", json!({})).await;
    let catalog = c.rpc(2, "tools/list", json!({})).await;
    let tools = catalog["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 25);
    // A dash or quote lost to a bad encoding shows up as a question mark or a non-ASCII character.
    assert!(tools.iter().all(|t| {
        let text = t["description"].as_str().unwrap();
        text.is_ascii() && !text.contains('?')
    }));
    assert!(
        tools
            .iter()
            .all(|t| t["inputSchema"]["additionalProperties"] == false)
    );
    assert_eq!(
        tools[2]["inputSchema"]["$defs"]["Step"]["additionalProperties"],
        false
    );
    let schema = |name: &str| &tools.iter().find(|t| t["name"] == name).unwrap()["inputSchema"];
    let plan = schema("orbyn_planner_plan_apply");
    assert_eq!(
        plan["properties"]["plan"]["properties"]["tasks"]["items"]["additionalProperties"],
        false
    );
    assert_eq!(
        schema("orbyn_planner_event_create")["properties"]["event"]["properties"]["start"]["type"],
        "string"
    );
    for spec in tools {
        let name = spec["name"].as_str().unwrap();
        let read = name.ends_with("_get") || name.ends_with("_search") || name.ends_with("_status");
        assert_eq!(spec["annotations"]["readOnlyHint"], read, "{name}");
    }
    for model in [
        "Plan",
        "PlanTask",
        "NewProject",
        "Existing",
        "EventSpec",
        "Step",
        "Rule",
    ] {
        assert_eq!(
            plan["$defs"][model]["additionalProperties"], false,
            "{model}"
        );
    }
    assert_eq!(plan["properties"]["approved"]["const"], true);
    let edit = schema("orbyn_planner_task_edit");
    for model in ["Changes", "Placement"] {
        assert_eq!(edit["$defs"][model]["additionalProperties"], false);
    }
    let recurrence = schema("orbyn_planner_task_repeat");
    assert_eq!(recurrence["$defs"]["Rule"]["additionalProperties"], false);
    for (name, model) in [
        ("orbyn_planner_task_repeat", "End"),
        ("orbyn_planner_checklist_change", "StepChange"),
        ("orbyn_planner_section_edit", "SectionChange"),
    ] {
        let variants = schema(name)["$defs"][model]["oneOf"].as_array().unwrap();
        assert!(variants.iter().all(|v| v["additionalProperties"] == false));
    }
    let create = json!({"operation_id":"c30cf981-998e-45b0-a3a1-79a165b17dd0","title":"Release","due":"2028-02-29","list_id":"inbox","checklist":[{"title":"Test"}],"reminder":15});
    let mut invalid = create.clone();
    invalid["checklist"][0]["unexpected"] = json!(true);
    assert_eq!(
        c.call("task_create", invalid).await["error"],
        "invalid_input"
    );
    let receipt = c.call("task_create", create.clone()).await;
    assert_eq!(receipt["local"], "saved", "{receipt}");
    let id = &receipt["task_id"];
    let status = c.call("reminder_status", json!({"task_id":id})).await;
    assert_eq!(status["delivery"], "scheduled", "{status}");
    let snooze = json!({"task_id":id, "occurrence_id":status["occurrence_id"], "operation_id":"c30cf981-998e-45b0-a3a1-79a165b17da0","minutes":10});
    let shifted = c.call("reminder_snooze", snooze.clone()).await;
    assert_eq!(shifted["delivery"], "snoozed", "{shifted}");
    assert_eq!(c.call("reminder_snooze", snooze).await, shifted);
    let dismissed = c.call("reminder_dismiss", json!({"task_id":id, "occurrence_id":shifted["occurrence_id"], "operation_id":"c30cf981-998e-45b0-a3a1-79a165b17da1"})).await;
    assert_eq!(dismissed["delivery"], "dismissed", "{dismissed}");
    let get = c.call("task_get", json!({"task_id":id})).await;
    let step = &get["task"]["checklist"][0]["entry_id"];
    let done=c.call("checklist_edit",json!({"operation_id":"c30cf981-998e-45b0-a3a1-79a165b17dd1","task_id":id,"entry_id":step,"done":true})).await;
    assert_eq!(done["local"], "saved");
    let rename = c.call("checklist_edit",json!({"operation_id":"c30cf981-998e-45b0-a3a1-79a165b17dd3","task_id":id,"entry_id":step,"title":"Verified","revision":done["revision"]})).await;
    assert_eq!(rename["local"], "saved");
    assert_eq!(
        c.call("task_get", json!({"task_id":id})).await["task"]["checklist"][0]["title"],
        "Verified"
    );
    let reminder=c.call("reminder_set",json!({"operation_id":"c30cf981-998e-45b0-a3a1-79a165b17dd2","task_id":id,"revision":rename["revision"],"reminder":null})).await;
    assert_eq!(reminder["reminder"], "not_applicable");
    assert_eq!(c.call("task_create", create).await, receipt);
    assert_eq!(
        c.call("task_search", json!({})).await["tasks"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        c.call("task_get", json!({"task_id":id})).await["task"]["checklist"][0]["done"],
        true
    );
    exercise_domain(&mut c, id).await;
    exercise_schedule(&mut c).await;
    assert_eq!(
        fixture::call(tx, "revoke", json!({})).await.unwrap()["revoked"],
        true
    );
    peer.await.unwrap();
    assert_eq!(
        c.call("task_search", json!({})).await["error"],
        "planner_unavailable"
    );
    drop(c);
    server.await.unwrap();
}

async fn exercise_schedule(c: &mut Client) {
    let progress = c.call("progress_get", json!({})).await;
    assert_eq!(progress["week"].as_array().unwrap().len(), 7, "{progress}");
    assert_eq!(progress["week"][0]["planned"], progress["today"]["planned"]);
    assert_eq!(
        c.call("progress_get", json!({"list_id":"inbox"})).await["error"],
        "invalid_input"
    );
    let org = c.call("organization_get", json!({})).await;
    let event = json!({
        "calendar_id":"personal","title":"Launch","start":"2028-03-11T09:00","end":"2028-03-11T10:00","zone":"America/New_York",
        "rule":{"frequency":"daily","interval":1,"weekdays":[],"end":{"type":"count","value":8}},
        "exclusions":["2028-03-16"]
    });
    let create = json!({"event":event,"revision":org["revision"],"operation_id":"a30cf981-998e-45b0-a3a1-79a165b17dd0"});
    let saved = c.call("event_create", create.clone()).await;
    assert_eq!(saved["local"], "saved", "{saved}");
    assert_eq!(c.call("event_create", create).await, saved);
    let event_id = &saved["event_id"];
    let read = c
        .call(
            "event_get",
            json!({"event_id":event_id,"occurrence":"2028-03-12"}),
        )
        .await;
    assert_eq!(read["event"]["start"], "2028-03-12T09:00");
    let mut revision = read["revision"].clone();
    for (i, (scope, date, target)) in [
        ("occurrence", "2028-03-15", "2028-03-20"),
        ("series", "2028-03-12", "2028-03-13"),
        ("following", "2028-03-14", "2028-03-15"),
    ]
    .iter()
    .enumerate()
    {
        let change = json!({"event_id":event_id,"occurrence":date,"scope":scope,"calendar_id":"personal",
            "start":format!("{target}T12:00"),"end":format!("{target}T13:00"),"revision":revision,
            "operation_id":format!("a30cf981-998e-45b0-a3a1-79a165b17de{i}")});
        let result = c.call("event_reschedule", change.clone()).await;
        assert_eq!(result["local"], "saved", "{result}");
        assert_eq!(c.call("event_reschedule", change).await, result);
        revision = result["revision"].clone();
    }
    let plan = json!({"project":{"name":"Weekend","colour":"c3"},
        "tasks":[{"title":"Pack","list_id":"inbox","checklist":[{"title":"Boots"}]},{"title":"Travel","list_id":"inbox"}],
        "blocks":[{"calendar_id":"personal","title":"Away","start":"2028-03-25","end":"2028-03-26"}]});
    let mut unsafe_plan = plan.clone();
    unsafe_plan["tasks"][0]["checklist"][0]["script"] = json!("unexpected");
    assert_eq!(
        c.call("plan_preview", json!({"plan":unsafe_plan})).await["error"],
        "invalid_input"
    );
    let p = c.call("plan_preview", json!({"plan":plan})).await;
    let mut oversized = plan.clone();
    oversized["tasks"][0]["notes"] = json!("x".repeat(256 * 1024));
    assert_eq!(
        c.call("plan_preview", json!({"plan":oversized})).await["error"],
        "message_too_large"
    );
    assert_eq!(p["plan"], plan, "{p}");
    let mut request = json!({"revision":p["revision"],"plan":p["plan"],"preview_id":p["preview_id"],
        "operation_id":"a30cf981-998e-45b0-a3a1-79a165b17df0","approved":false});
    assert_eq!(
        c.call("plan_apply", request.clone()).await["error"],
        "approval_required"
    );
    request["approved"] = json!(true);
    let mut changed = request.clone();
    changed["plan"]["blocks"][0]["title"] = json!("Different");
    assert_eq!(
        c.call("plan_apply", changed).await["error"],
        "invalid_preview"
    );
    let receipt = c.call("plan_apply", request.clone()).await;
    assert_eq!(receipt["local"], "saved", "{receipt}");
    assert_eq!(c.call("plan_apply", request).await, receipt);
    assert_eq!(receipt["task_ids"].as_array().unwrap().len(), 2);
    let task = c
        .call("task_get", json!({"task_id":receipt["task_ids"][0]}))
        .await;
    assert_eq!(task["task"]["checklist"][0]["title"], "Boots");
    assert_eq!(task["task"]["project_id"], receipt["project_id"]);
    let block = c
        .call("event_get", json!({"event_id":receipt["event_ids"][0]}))
        .await;
    assert_eq!(block["event"]["all_day"], true);
}

async fn exercise_domain(c: &mut Client, id: &Value) {
    let org = c.call("organization_get", json!({})).await;
    assert_eq!(org["lists"][0]["list_id"], "inbox");
    let tag = &org["tags"][0]["tag_id"];
    assert!(tag.is_string());
    let mut revision = org["revision"].clone();
    let mut count = 0;
    macro_rules! write {
        ($name:literal,$fields:expr) => {{
            count += 1;
            let mut args = $fields;
            args["operation_id"] = json!(format!("c30cf981-998e-45b0-a3a1-79a165b1{count:04}"));
            args["revision"] = revision.clone();
            let reply = c.call($name, args.clone()).await;
            assert_eq!(reply["local"], "saved", "{}: {reply}", $name);
            assert_eq!(c.call($name, args).await, reply, "retry {}", $name);
            revision = reply["revision"].clone();
            reply
        }};
    }
    let list = write!("list_save", json!({"name":"Work","colour":"c1"}));
    let list_id = &list["list_id"];
    let project = write!(
        "project_save",
        json!({"name":"Launch","colour":"c2","goal":"2028-03-30"})
    );
    let project_id = &project["project_id"];
    let section = write!(
        "section_edit",
        json!({"project_id":project_id,"change":{"kind":"add","name":"QA"}})
    );
    let section_id = &section["section_id"];
    write!(
        "task_edit",
        json!({"task_id":id,"changes":{"placement":{"project_id":project_id,"section_id":section_id},"notes":"Specs","tags":[tag],"list_id":list_id,"priority":"high"}})
    );
    let found=c.call("task_search",json!({"list_id":list_id,"priority":"high","project_id":project_id,"date":"2028-02-29","done":false,"tag_id":tag})).await;
    assert_eq!(found["tasks"][0]["task_id"], *id);
    let step = write!(
        "checklist_change",
        json!({"task_id":id,"change":{"kind":"add","title":"Follow up"}})
    );
    write!(
        "checklist_change",
        json!({"task_id":id,"change":{"kind":"move","entry_id":step["entry_id"]}})
    );
    write!(
        "checklist_change",
        json!({"task_id":id,"change":{"kind":"remove","entry_id":step["entry_id"]}})
    );
    let copy = write!("task_duplicate", json!({"task_id":id,"list_id":"inbox"}));
    let other = &copy["task_id"];
    assert_ne!(id, other);
    write!("task_complete", json!({"task_id":other,"done":true}));
    write!("task_complete", json!({"task_id":other,"done":false}));
    write!("task_trash", json!({"task_id":other}));
    assert_eq!(
        c.call("task_get", json!({"task_id":other})).await["error"],
        "scope_denied"
    );
    write!("task_restore", json!({"task_id":other}));
    write!(
        "task_repeat",
        json!({"task_id":id,"scope":"series","rule":{"frequency":"weekly","interval":1,"weekdays":["tue"],"end":{"type":"count","value":4}}})
    );
    write!(
        "task_repeat",
        json!({"task_id":id,"scope":"occurrence","due":"2028-03-01"})
    );
    write!(
        "task_repeat",
        json!({"task_id":id,"scope":"following","due":"2028-03-08"})
    );
    write!(
        "section_edit",
        json!({"project_id":project_id,"change":{"kind":"remove","section_id":section_id}})
    );
    let read = c.call("task_get", json!({"task_id":id})).await;
    assert_eq!(read["revision"], revision);
    assert_eq!(read["task"]["notes"], "Specs");
    assert!(read["task"]["section_id"].is_null());
}

#[test]
fn schedule_rejects_unknown_fields_and_invalid_grant_inputs() {
    let event =
        json!({"calendar_id":"personal","title":"A","start":"2028-01-10","end":"2028-01-10"});
    let task = json!({"title":"B","list_id":"inbox"});
    let plan = json!({"project":{"project_id":"p"},"tasks":[task],"blocks":[event]});
    for pointer in ["/project", "/tasks/0", "/blocks/0"] {
        let mut value = plan.clone();
        value.pointer_mut(pointer).unwrap()["grant"] = json!("no");
        assert_eq!(
            checked("orbyn_planner_plan_preview", &mut json!({"plan":value})),
            Err("invalid_input")
        );
    }
    let mut request =
        json!({"operation_id":"a30cf981-998e-45b0-a3a1-79a165b17df0","revision":"r","event":event});
    request["event"]["rule"] =
        json!({"frequency":"daily","interval":1,"weekdays":[],"end":{"type":"never","script":"X"}});
    assert_eq!(
        checked("orbyn_planner_event_create", &mut request),
        Err("invalid_input")
    );
    let mut too_many = plan;
    too_many["tasks"] = json!(vec![task; 101]);
    assert_eq!(
        checked("orbyn_planner_plan_preview", &mut json!({"plan":too_many})),
        Err("invalid_input")
    );
}

#[test]
fn nested_authority_and_invalid_actions_fail_before_dispatch() {
    for (name, fields) in [
        (
            "task_edit",
            json!({"task_id":"a","changes":{"placement":{"project_id":"b","grant":"no"}}}),
        ),
        (
            "checklist_change",
            json!({"task_id":"a","change":{"kind":"remove","entry_id":"s","title":"no"}}),
        ),
        (
            "task_repeat",
            json!({"task_id":"a","scope":"series","rule":{"frequency":"daily","interval":1,"weekdays":[],"end":{"type":"never","extra":true}}}),
        ),
        (
            "section_edit",
            json!({"project_id":"a","change":{"kind":"delete_all"}}),
        ),
        (
            "list_save",
            json!({"list_id":null,"name":"test","colour":"c1"}),
        ),
    ] {
        let mut args = fields;
        args["revision"] = json!("v1");
        args["operation_id"] = json!("c30cf981-998e-45b0-a3a1-79a165b17dd0");
        assert_eq!(
            checked(&format!("orbyn_planner_{name}"), &mut args),
            Err("invalid_input"),
            "{name}"
        );
    }
}

#[tokio::test]
async fn mcp_cancellation_releases_pending_planner_request() {
    let (queue, mut rx) = mpsc::channel(1);
    let planner = Planner(fixture::Peer {
        queue,
        native: false,
    });
    let (a, b) = tokio::io::duplex(65536);
    let server =
        tokio::spawn(async move { planner.serve(a).await.unwrap().waiting().await.unwrap() });
    let mut client = Client(BufReader::new(b));
    client
        .rpc(
            1,
            "initialize",
            json!({
                "protocolVersion":"2025-06-18", "capabilities":{},
                "clientInfo":{"name":"fixture","version":"1"}
            }),
        )
        .await;
    client.rpc(0, "notifications/initialized", json!({})).await;
    let request = json!({
        "jsonrpc":"2.0", "id":2, "method":"tools/call",
        "params":{"name":"orbyn_planner_task_search", "arguments":{}}
    });
    client
        .0
        .get_mut()
        .write_all(format!("{request}\n").as_bytes())
        .await
        .unwrap();
    let mut job = tokio::time::timeout(Duration::from_secs(3), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert!(!job.reply.is_closed());
    client
        .rpc(0, "notifications/cancelled", json!({"requestId":2}))
        .await;
    tokio::time::timeout(Duration::from_secs(3), job.reply.closed())
        .await
        .unwrap();
    drop(client);
    server.await.unwrap();
}

#[tokio::test]
async fn native_disconnect_cancels_outstanding_mailbox_request() {
    disconnect(true).await
}
#[tokio::test]
async fn disconnect_cancels_outstanding_mailbox_request() {
    disconnect(false).await
}
async fn disconnect(native: bool) {
    let (tx, mut rx) = mpsc::channel(1);
    let client = tokio::spawn(fixture::call(
        fixture::Peer { queue: tx, native },
        "task.search",
        json!({}),
    ));
    let mut job = rx.recv().await.unwrap();
    client.abort();
    tokio::time::timeout(Duration::from_secs(2), job.reply.closed())
        .await
        .unwrap();
}
