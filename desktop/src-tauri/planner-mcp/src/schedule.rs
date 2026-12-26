use super::{
    Priority, Step, Tool, Value,
    domain::{Colour, Rule, Scope},
    tool,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct EventSpec {
    title: String,
    calendar_id: String,
    start: String,
    end: String,
    zone: Option<String>,
    notes: Option<String>,
    place: Option<String>,
    #[schemars(range(max = 40320))]
    reminder: Option<u16>,
    rule: Option<Rule>,
    #[schemars(length(max = 64))]
    exclusions: Option<Vec<String>>,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct EventCreate {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    event: EventSpec,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct EventGet {
    event_id: String,
    occurrence: Option<String>,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Reschedule {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    event_id: String,
    scope: Scope,
    occurrence: Option<String>,
    calendar_id: String,
    start: String,
    end: String,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Existing {
    project_id: String,
}
#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct NewProject {
    name: String,
    colour: Colour,
}
#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(untagged)]
enum Project {
    Existing(Existing),
    New(NewProject),
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct PlanTask {
    title: String,
    list_id: String,
    section_id: Option<String>,
    priority: Option<Priority>,
    due: Option<String>,
    notes: Option<String>,
    #[schemars(length(max = 100))]
    checklist: Option<Vec<Step>>,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Plan {
    project: Project,
    #[schemars(length(min = 1, max = 100))]
    tasks: Vec<PlanTask>,
    #[schemars(length(max = 50))]
    blocks: Option<Vec<EventSpec>>,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Preview {
    plan: Plan,
}
#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Apply {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    #[schemars(extend("format" = "uuid"))]
    preview_id: String,
    #[schemars(extend("const" = true))]
    approved: bool,
    plan: Plan,
}

pub(super) fn tools() -> Vec<Tool> {
    vec![
        tool::<EventCreate>(
            "orbyn_planner_event_create",
            "Create a local event with a revision. Use inclusive YYYY-MM-DD dates, floating YYYY-MM-DDTHH:mm or wall minutes plus an IANA zone. Optional recurrence rule and excluded dates.",
        ),
        tool::<EventGet>(
            "orbyn_planner_event_get",
            "Inspect a permitted event and revision. Optional occurrence is a day in the event's own zone.",
        ),
        tool::<Reschedule>(
            "orbyn_planner_event_reschedule",
            "Move to an explicit calendar and new times in the original zone. Use series for one-offs. Repeats require the original occurrence date and scope occurrence, following or series.",
        ),
        tool::<Preview>(
            "orbyn_planner_plan_preview",
            "Validate one project, ordered tasks and optional calendar blocks. Review the exact returned plan before applying. Replaces the prior preview.",
        ),
        tool::<Apply>(
            "orbyn_planner_plan_apply",
            "Only after explicit approval, apply the unchanged plan with preview ID and revision. Reuse the operation UUID only for an identical retry.",
        ),
    ]
}

fn valid_event(e: &EventSpec) -> bool {
    !e.calendar_id.trim().is_empty()
        && !e.title.trim().is_empty()
        && e.reminder.is_none_or(|n| n <= 40320)
        && e.exclusions
            .as_ref()
            .is_none_or(|v| e.rule.is_some() && v.len() <= 64)
}
fn valid_plan(p: &Plan) -> bool {
    (1..=100).contains(&p.tasks.len())
        && p.tasks.iter().all(|t| {
            !t.list_id.trim().is_empty()
                && !t.title.trim().is_empty()
                && t.checklist.as_ref().is_none_or(|items| {
                    items.len() <= 100 && items.iter().all(|s| !s.title.trim().is_empty())
                })
        })
        && p.blocks
            .as_ref()
            .is_none_or(|v| v.len() <= 50 && v.iter().all(valid_event))
}

pub(super) fn checked(name: &str, args: &Value) -> Result<&'static str, &'static str> {
    const INVALID: &str = "invalid_input";
    let (action, ok) = match name {
        "orbyn_planner_event_create" => {
            let req: EventCreate = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            ("event.create", valid_event(&req.event))
        }
        "orbyn_planner_event_get" => {
            let req: EventGet = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            ("event.get", !req.event_id.trim().is_empty())
        }
        "orbyn_planner_event_reschedule" => {
            let req: Reschedule = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            (
                "event.reschedule",
                !req.event_id.trim().is_empty()
                    && (req.occurrence.is_some() || matches!(req.scope, Scope::Series)),
            )
        }
        "orbyn_planner_plan_preview" => {
            let req: Preview = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            ("plan.preview", valid_plan(&req.plan))
        }
        "orbyn_planner_plan_apply" => {
            let req: Apply = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            if !req.approved {
                return Err("approval_required");
            }
            (
                "plan.apply",
                !req.preview_id.trim().is_empty() && valid_plan(&req.plan),
            )
        }
        _ => return Err("unknown_tool"),
    };
    if !ok
        || args
            .as_object()
            .is_none_or(|fields| fields.values().any(Value::is_null))
    {
        return Err(INVALID);
    }
    Ok(action)
}
