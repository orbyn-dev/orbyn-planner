use super::{Priority, Tool, Value, tool};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Organization {}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Progress {}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Placement {
    project_id: String,
    section_id: Option<String>,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Changes {
    title: Option<String>,
    notes: Option<String>,
    priority: Option<Priority>,
    due: Option<String>,
    list_id: Option<String>,
    placement: Option<Placement>,
    #[schemars(length(max = 100))]
    tags: Option<Vec<String>>,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct Rule {
    frequency: Frequency,
    #[schemars(range(min = 1))]
    interval: u16,
    #[schemars(length(max = 7))]
    weekdays: Vec<Day>,
    end: End,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Edit {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    task_id: String,
    changes: Changes,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Target {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    task_id: String,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Complete {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    task_id: String,
    done: bool,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Duplicate {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    task_id: String,
    list_id: String,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Recurrence {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    task_id: String,
    scope: Scope,
    due: Option<String>,
    rule: Option<Rule>,
    stop: Option<bool>,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct ChecklistChange {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    task_id: String,
    change: StepChange,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct ListSave {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    list_id: Option<String>,
    name: Option<String>,
    colour: Option<Colour>,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct ProjectSave {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    project_id: Option<String>,
    name: Option<String>,
    colour: Option<Colour>,
    goal: Option<String>,
    archived: Option<bool>,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct SectionEdit {
    #[schemars(extend("format" = "uuid"))]
    operation_id: String,
    revision: String,
    project_id: String,
    change: SectionChange,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub(super) enum Scope {
    Occurrence,
    Following,
    Series,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub(super) enum Colour {
    C1,
    C2,
    C3,
    C4,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
enum Frequency {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
enum Day {
    Mon,
    Tue,
    Wed,
    Thu,
    Fri,
    Sat,
    Sun,
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", deny_unknown_fields, rename_all = "lowercase")]
enum End {
    Never {},
    Count {
        #[schemars(range(min = 1))]
        value: u32,
    },
    Until {
        value: String,
    },
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", deny_unknown_fields, rename_all = "lowercase")]
enum StepChange {
    Add {
        title: String,
        before_id: Option<String>,
    },
    Move {
        entry_id: String,
        before_id: Option<String>,
    },
    Remove {
        entry_id: String,
    },
}

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", deny_unknown_fields, rename_all = "lowercase")]
enum SectionChange {
    Add {
        name: String,
        before_id: Option<String>,
    },
    Rename {
        section_id: String,
        name: String,
    },
    Move {
        section_id: String,
        before_id: Option<String>,
    },
    Remove {
        section_id: String,
    },
}

pub(super) fn tools() -> Vec<Tool> {
    vec![
        tool::<Organization>(
            "orbyn_planner_organization_get",
            "Read permitted lists, projects, sections, tags and revision.",
        ),
        tool::<Progress>(
            "orbyn_planner_progress_get",
            "Read planned, done and left for today and the last seven days, with today's tasks. Counts only granted lists. Null counts mean no record of that day.",
        ),
        tool::<Edit>(
            "orbyn_planner_task_edit",
            "Patch title, notes, priority, tags or placement. Move with list_id. Null clears placement or a nonrecurring due.",
        ),
        tool::<Complete>(
            "orbyn_planner_task_complete",
            "Complete or reopen a task. Completing a repeating task advances its current occurrence.",
        ),
        tool::<Duplicate>(
            "orbyn_planner_task_duplicate",
            "Copy a task with fresh task and checklist IDs to an authorized list.",
        ),
        tool::<Target>(
            "orbyn_planner_task_trash",
            "Move a task to trash. Detaches its live occurrence copies.",
        ),
        tool::<Target>(
            "orbyn_planner_task_restore",
            "Restore a task by its trashed ID.",
        ),
        tool::<Recurrence>(
            "orbyn_planner_task_repeat",
            "Set or reschedule recurrence. Change one current occurrence by due only, following from current due, or entire series. Stop with series scope.",
        ),
        tool::<ChecklistChange>(
            "orbyn_planner_checklist_change",
            "Add, move or remove a step. Omit before_id to append.",
        ),
        tool::<ListSave>(
            "orbyn_planner_list_save",
            "Rename or recolour a granted list. Omit list_id to create with name and colour under explicit creation permission.",
        ),
        tool::<ProjectSave>(
            "orbyn_planner_project_save",
            "Update a granted project, including goal or archive. Omit project_id to create with name and colour under explicit creation permission.",
        ),
        tool::<SectionEdit>(
            "orbyn_planner_section_edit",
            "Add, rename, move or remove a project section. Removing unfiles all its live tasks.",
        ),
    ]
}

pub(super) fn checked(name: &str, args: &Value) -> Result<&'static str, &'static str> {
    const INVALID: &str = "invalid_input";
    let action = match name {
        "orbyn_planner_organization_get" => {
            let _: Organization = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "organization.get"
        }
        "orbyn_planner_progress_get" => {
            let _: Progress = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "progress.get"
        }
        "orbyn_planner_task_edit" => {
            let _: Edit = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "task.edit"
        }
        "orbyn_planner_task_complete" => {
            let _: Complete = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "task.complete"
        }
        "orbyn_planner_task_duplicate" => {
            let _: Duplicate = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "task.duplicate"
        }
        "orbyn_planner_task_trash" => {
            let _: Target = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "task.trash"
        }
        "orbyn_planner_task_restore" => {
            let _: Target = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "task.restore"
        }
        "orbyn_planner_task_repeat" => {
            let _: Recurrence = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "task.repeat"
        }
        "orbyn_planner_checklist_change" => {
            let _: ChecklistChange = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "checklist.change"
        }
        "orbyn_planner_list_save" => {
            let _: ListSave = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "list.save"
        }
        "orbyn_planner_project_save" => {
            let _: ProjectSave = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "project.save"
        }
        "orbyn_planner_section_edit" => {
            let _: SectionEdit = serde_json::from_value(args.clone()).map_err(|_| INVALID)?;
            "section.edit"
        }
        _ => return Err("unknown_tool"),
    };
    // A null target must never turn an update into a create.
    if args.as_object().is_none_or(|map| {
        map.iter()
            .any(|(key, value)| value.is_null() && key != "goal")
    }) {
        return Err(INVALID);
    }
    match action {
        "task.edit"
            if args["changes"].as_object().is_none_or(|changes| {
                changes.is_empty()
                    || changes
                        .iter()
                        .any(|(key, v)| v.is_null() && !matches!(key.as_str(), "due" | "placement"))
                    || changes
                        .get("tags")
                        .and_then(Value::as_array)
                        .is_some_and(|tags| tags.len() > 100)
            }) =>
        {
            Err(INVALID)
        }
        "task.repeat" => {
            let scope = &args["scope"];
            let rule = args.get("rule");
            if (scope == "occurrence" && (rule.is_some() || !args["due"].is_string()))
                || args
                    .get("stop")
                    .is_some_and(|s| s != true || scope != "series" || rule.is_some())
                || (rule.is_none() && !args["due"].is_string() && args["stop"] != true)
                || rule.is_some_and(|r| {
                    r["interval"] == 0
                        || r["end"]["value"] == 0
                        || r["weekdays"].as_array().is_some_and(|w| {
                            w.len() > 7 || (!w.is_empty() && r["frequency"] != "weekly")
                        })
                })
            {
                return Err(INVALID);
            }
            Ok(action)
        }
        "project.save" | "list.save"
            if args.get("list_id").is_none()
                && args.get("project_id").is_none()
                && (!args["name"].is_string() || !args["colour"].is_string()) =>
        {
            Err(INVALID)
        }
        _ => Ok(action),
    }
}
