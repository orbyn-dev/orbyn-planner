//! Only JSON-RPC goes to stdout. Pairing is an explicit, separate terminal mode.
mod domain;
mod schedule;
use rmcp::{ErrorData, RoleServer, ServerHandler, ServiceExt, model::*, service::RequestContext};
use schemars::{JsonSchema, schema_for};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::borrow::Cow;

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Search {
    query: Option<String>,
    project_id: Option<String>,
    tag_id: Option<String>,
    priority: Option<Priority>,
    #[schemars(regex(pattern = r"^\d{4}-\d{2}-\d{2}$"))]
    date: Option<String>,
    list_id: Option<String>,
    done: Option<bool>,
    #[schemars(range(min = 1, max = 100))]
    limit: Option<u8>,
}
#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Get {
    task_id: String,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Dismiss {
    task_id: String,
    #[schemars(extend("format" = "uuid"))]
    occurrence_id: String,
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Snooze {
    task_id: String,
    #[schemars(extend("format" = "uuid"))]
    occurrence_id: String,
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    #[schemars(range(min = 1, max = 1440))]
    minutes: u16,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Step {
    title: String,
}
#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
enum Priority {
    None,
    Low,
    Medium,
    High,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Create {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    title: String,
    list_id: String,
    notes: Option<String>,
    priority: Option<Priority>,
    #[schemars(regex(pattern = r"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$"))]
    due: Option<String>,
    #[schemars(range(max = 40320))]
    reminder: Option<u16>,
    checklist: Option<Vec<Step>>,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Checklist {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    task_id: String,
    entry_id: String,
    done: Option<bool>,
    title: Option<String>,
    revision: Option<String>,
}
#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Reminder {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    task_id: String,
    revision: String,
    reminder: Offset,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(untagged)]
enum Offset {
    Minutes(#[schemars(range(max = 40320))] u16),
    Clear(()),
}

// Some declaration renderers traverse properties and items but do not resolve local
// references. Expand plain references in these acyclic inputs. Keep sibling constraints,
// unions and definitions intact for full JSON Schema consumers.
fn expand_inputs(value: &mut Value, defs: &Value) {
    match value {
        Value::Array(items) => {
            for item in items {
                expand_inputs(item, defs);
            }
        }
        Value::Object(fields) => {
            if fields.len() == 1
                && let Some(key) = fields
                    .get("$ref")
                    .and_then(Value::as_str)
                    .and_then(|s| s.strip_prefix("#/$defs/"))
                && let Some(model) = defs.get(key)
            {
                *value = model.clone();
                expand_inputs(value, defs);
            } else {
                for field in fields.values_mut() {
                    expand_inputs(field, defs);
                }
            }
        }
        _ => {}
    }
}

fn tool<T: JsonSchema>(name: &'static str, description: &'static str) -> Tool {
    let mut schema = schema_for!(T);
    if name == "orbyn_planner_checklist_edit" {
        schema.insert("oneOf".into(),json!([
            {"required":["done"],"properties":{"done":{"type":"boolean"}},"not":{"required":["title"]}},
            {"required":["title","revision"],"properties":{"title":{"type":"string","minLength":1},"revision":{"type":"string"}},"not":{"required":["done"]}}
        ]));
    }
    let mut input = schema.as_object().expect("object schema").clone();
    if let Some(defs) = input.get("$defs").cloned()
        && let Some(properties) = input.get_mut("properties")
    {
        expand_inputs(properties, &defs);
    }
    let read_only = matches!(
        name,
        "orbyn_planner_task_search"
            | "orbyn_planner_task_get"
            | "orbyn_planner_reminder_status"
            | "orbyn_planner_event_get"
            | "orbyn_planner_organization_get"
            | "orbyn_planner_progress_get"
    );
    Tool::new(name, description, input)
        .with_annotations(ToolAnnotations::new().read_only(read_only))
}
fn tools() -> Vec<Tool> {
    let mut catalog = vec![
        tool::<Search>(
            "orbyn_planner_task_search",
            "Search accessible live task titles. Filter by current local due date, list, project, tag, priority and completion.",
        ),
        tool::<Get>(
            "orbyn_planner_task_get",
            "Read a task, its ordered step IDs and the current revision.",
        ),
        tool::<Create>(
            "orbyn_planner_task_create",
            "Create a task in a granted list. Use a UUID operation_id, reused only for identical retries. Due is a local day or minute.",
        ),
        tool::<Checklist>(
            "orbyn_planner_checklist_edit",
            "Set done or rename by stable entry ID. Supply a fresh operation UUID. Renaming requires a revision.",
        ),
        tool::<Get>(
            "orbyn_planner_reminder_status",
            "Inspect this device's worker and current occurrence. Accepted means OS submission only.",
        ),
        tool::<Snooze>(
            "orbyn_planner_reminder_snooze",
            "Postpone this device's current occurrence from status by 1 to 1440 minutes from its scheduled time or now, whichever is later. Use a fresh operation UUID.",
        ),
        tool::<Dismiss>(
            "orbyn_planner_reminder_dismiss",
            "Dismiss this device's current occurrence from status. Use a fresh operation UUID.",
        ),
        tool::<Reminder>(
            "orbyn_planner_reminder_set",
            "Set minutes before due, or null to clear. Requires a fresh operation UUID and the revision from get.",
        ),
    ];
    catalog.extend(domain::tools());
    catalog.extend(schedule::tools());
    catalog
}

fn checked(name: &str, args: &mut Value) -> Result<&'static str, &'static str> {
    const INVALID: &str = "invalid_input";
    let action = match name {
        "orbyn_planner_task_search" => {
            let s: Search = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            if s.limit.is_some_and(|n| !(1..=100).contains(&n)) {
                return Err(INVALID);
            }
            "task.search"
        }
        "orbyn_planner_task_get" => {
            let _: Get = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "task.get"
        }
        "orbyn_planner_task_create" => {
            let c: Create = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            if c.title.trim().is_empty()
                || c.checklist
                    .is_some_and(|items| items.iter().any(|s| s.title.trim().is_empty()))
            {
                return Err(INVALID);
            }
            "task.create"
        }
        "orbyn_planner_checklist_edit" => {
            let edit: Checklist = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            match (edit.done, edit.title) {
                (Some(_), None) if args.get("title").is_none() => "checklist.complete",
                (None, Some(title))
                    if !title.trim().is_empty()
                        && edit.revision.is_some()
                        && args.get("done").is_none() =>
                {
                    "checklist.rename"
                }
                _ => return Err(INVALID),
            }
        }
        "orbyn_planner_reminder_status" => {
            let _: Get = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "reminder.status"
        }
        "orbyn_planner_reminder_snooze" => {
            let s: Snooze = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            if !(1..=1440).contains(&s.minutes) {
                return Err(INVALID);
            }
            "reminder.snooze"
        }
        "orbyn_planner_reminder_dismiss" => {
            let _: Dismiss = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "reminder.dismiss"
        }
        "orbyn_planner_reminder_set" => {
            let _: Reminder = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            if args.get("reminder").is_none() {
                return Err(INVALID);
            }
            "reminder.set"
        }
        n if n.starts_with("orbyn_planner_event_") || n.starts_with("orbyn_planner_plan_") => {
            schedule::checked(n, args)?
        }
        _ => domain::checked(name, args)?,
    };
    if args["reminder"].as_u64().is_some_and(|m| m > 40320) {
        return Err(INVALID);
    }
    for id in [
        args["operation_id"].as_str(),
        args["occurrence_id"].as_str(),
    ]
    .into_iter()
    .flatten()
    {
        let valid = id.len() == 36
            && id.bytes().enumerate().all(|(i, b)| match i {
                8 | 13 | 18 | 23 => b == b'-',
                14 => matches!(b, b'1'..=b'8'),
                19 => matches!(b.to_ascii_lowercase(), b'8' | b'9' | b'a' | b'b'),
                _ => b.is_ascii_hexdigit(),
            });
        if !valid {
            return Err(INVALID);
        }
    }
    let fields = args.as_object_mut().ok_or(INVALID)?;
    fields.retain(|k, v| !v.is_null() || matches!(k.as_str(), "due" | "reminder" | "goal"));
    for k in [
        "task_id",
        "entry_id",
        "list_id",
        "project_id",
        "tag_id",
        "revision",
    ] {
        if fields
            .get(k)
            .and_then(Value::as_str)
            .is_some_and(|s| s.trim().is_empty())
        {
            return Err(INVALID);
        }
    }
    Ok(action)
}

// The binary statically selects the installed bridge. Test targets can supply
// a disposable peer without introducing runtime credential or endpoint options.
pub(crate) trait Dispatch: Send + Sync + 'static {
    fn dispatch(
        &self,
        action: &str,
        args: Value,
    ) -> impl Future<Output = Result<Value, &'static str>> + Send;
}

struct Installed;
impl Dispatch for Installed {
    async fn dispatch(&self, action: &str, args: Value) -> Result<Value, &'static str> {
        planner_bridge::call(action, args).await
    }
}

pub(crate) struct Planner<D>(pub(crate) D);

#[cfg(test)]
mod tests;
impl<D: Dispatch> ServerHandler for Planner<D> {
    fn supported_protocol_versions(&self) -> Cow<'static, [ProtocolVersion]> {
        Cow::Owned(vec![ProtocolVersion::V_2025_06_18])
    }
    fn get_info(&self) -> ServerConfig {
        let mut config = ServerConfig::new(ServerCapabilities::builder().enable_tools().build());
        config.server_info = Implementation::new(env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION"));
        config.protocol_version = ProtocolVersion::V_2025_06_18;
        config
    }
    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(tools()))
    }
    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let mut args = Value::Object(request.arguments.unwrap_or_default());
        let result = match checked(&request.name, &mut args) {
            Ok(action) => tokio::select! {
                biased;
                _=ctx.ct.cancelled()=>Err("cancelled"),
                reply=self.0.dispatch(action,args)=>reply,
            },
            Err(code) => Err(code),
        };
        let body = result.unwrap_or_else(|code| json!({"error":code}));
        Ok(if body.get("error").is_some() {
            CallToolResult::structured_error(body)
        } else {
            CallToolResult::structured(body)
        }
        .into())
    }
}

#[tokio::main]
async fn main() -> std::process::ExitCode {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    #[cfg(feature = "owner-package")]
    {
        use planner_bridge::package;
        let marker = concat!(
            "ORB-PAIR[adapter:planner-owner/1/bridge/1/mcp/2025-06-18/",
            env!("CARGO_PKG_VERSION"),
            "]"
        );
        let owner = match package::peer(false, marker) {
            Ok(path) => path,
            Err(error) => {
                let failure = package::recover(marker, &args).err().unwrap_or(error);
                eprintln!("{failure}");
                return std::process::ExitCode::FAILURE;
            }
        };
        let mode = match args.as_slice() {
            [arg] => arg.to_str().filter(|m| {
                matches!(
                    *m,
                    "check-package" | "enable-login" | "status" | "disable" | "prepare-uninstall"
                )
            }),
            [arg, dir, version] if arg == "prepare-upgrade" => {
                if package::candidate(
                    std::path::Path::new(dir),
                    version.to_str().unwrap_or_default(),
                )
                .is_err()
                {
                    eprintln!("incompatible_package");
                    return std::process::ExitCode::FAILURE;
                }
                Some("prepare-upgrade")
            }
            _ => None,
        };
        if let Some(mode) = mode {
            return match package::maintenance(&owner, mode).await {
                Ok(()) => std::process::ExitCode::SUCCESS,
                Err(code) => {
                    eprintln!("{code}");
                    std::process::ExitCode::FAILURE
                }
            };
        }
    }
    if !args.is_empty() {
        if args.len() != 1 {
            return std::process::ExitCode::FAILURE;
        }
        return match planner_bridge::control(args[0].to_str().unwrap_or_default()).await {
            Ok(()) => std::process::ExitCode::SUCCESS,
            Err(code) => {
                eprintln!("{code}");
                std::process::ExitCode::FAILURE
            }
        };
    }
    let planner = Planner(Installed);
    match planner.serve(rmcp::transport::stdio()).await {
        Ok(service) => match service.waiting().await {
            Ok(_) => std::process::ExitCode::SUCCESS,
            Err(_) => std::process::ExitCode::FAILURE,
        },
        _ => std::process::ExitCode::FAILURE,
    }
}
