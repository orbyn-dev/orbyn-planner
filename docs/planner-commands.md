# Planner task commands v1

The contract lives in `web/src/core/planner/types.ts`. Each `LocalStore` exposes one `commands` instance bound to the database the application opened. Its profile ID is `device` for local-only use or the account ID for an account. The caller cannot select a different database. A profile match is not authorization. The [desktop connector](planner-mcp.md) checks a device-local grant for every external request.

## Action inventory

| UI action | Coverage | Implementation |
| --- | --- | --- |
| New task, quick add, search and add | Reusable | Shared task builder. The UI retains project, section and repeat defaults. Retryable create accepts title, list, notes, priority, due, reminder and ordered checklist titles. |
| Open task | Reusable | Task panel uses the reactive view. Command reads use current stored fields and a revision. |
| Complete or reopen a step | Reusable | Absolute completion by entry ID, with fractional order and unknown fields preserved. |
| Set or clear a reminder | Reusable | One offset per task. The panel supports custom offsets as well as preset choices. |
| Edit title, notes, priority, tags, list, project or section, complete or reopen a task, delete or restore, search and filter | Reusable | Scoped connector edits require a revision. Search combines filters on the current task record. |
| Add, remove and reorder steps, repeat scopes, lists, projects and sections | Reusable | Connector operations use fractional keys, recurrence rules and field codecs inside the same journal transaction. |
| Duplicate a task | New | Copies a live task, with fresh task and checklist IDs and no prior completions or occurrence parent. |
| Create, inspect and reschedule local calendar events | Reusable | Event scope rules, stored exclusions and linked overrides share the journal transaction. |
| Preview and apply plans | New | The mounted connector validates bounded plan data and atomically commits the approved version. |
| Inspect, snooze or dismiss a reminder | New | Read `reminder_status` for the occurrence ID. With the persistent owner running and write access to the task's list, `reminder_snooze` and `reminder_dismiss` consume that occurrence and save a device-local receipt. Retry with the same operation ID and arguments. |
| Deliver reminders with the editor closed | Opt-in | The desktop owner runs the reminder worker independently of MCP. Check delivery separately from the save receipt. Platform acceptance does not confirm display. See the [owner package](owner-package.md). |

## Calls and retries

`commands.get(profileId, taskId)` reads a live task and the database generation and revision in one transaction. `commands.execute(request)` accepts a versioned mutation. For example,

```json
{
  "version": 1,
  "profile_id": "device",
  "operation_id": "bac36605-e67e-4abc-a881-8b5154bd52df",
  "command": "task.create",
  "args": {
    "title": "Prepare",
    "list_id": "inbox",
    "due": "2028-02-29",
    "reminder": 0,
    "checklist": [{ "title": "Review" }]
  }
}
```

Use the returned `task_id` to inspect the generated step IDs. Send `checklist.complete` with `task_id`, `entry_id` and `done`. Without a revision the last committed assignment to that step wins. Supply a top-level `revision` to reject intervening writes. For `checklist.rename`, supply the task and entry IDs, a new title and a revision. For `reminder.set`, send `task_id` and `reminder` and always provide a revision. The token covers the entire database, so even an unrelated write may require a fresh read. Missing or deleted targets are rejected.

Retry an uncertain result with the same operation UUID and request. A SHA-256 digest of the request with sorted object keys binds the operation to its arguments, command, profile and preconditions. Array order matters. A replay returns the original receipt even after subsequent edits. Changed input with the same ID fails with `operation_conflict`. The journal keeps digests and receipts for the lifetime of the database, outside exports and sync. It stores no task text. No automatic expiry is defined.

The mounted connector calls `commands.dispatch` for the [scoped domain operations](planner-mcp.md). In addition to the digest, these receipts retain the IDs needed to recheck source, destination and affected tasks on retry. Read access, write access, database generation and original scope must still match. A trash receipt can be replayed while the task is still in trash. The command cannot be replayed after purge. A duplicate also requires the original task to remain accessible. A project or list created with explicit permission is added to that grant in the same transaction.

The promise resolves after transaction completion. `local: saved` means the device committed the edit. Account outbox entries are `queued`, and device-only sync is `unavailable`. A reminder is `not_applicable` on an undated, completed or deleted task or without an offset, `permission_blocked` on denied permission, otherwise `pending_worker`. No receipt claims confirmed upload or delivery. Failures reject with a `CommandError` carrying `local: failed` and a code. A closed, failed or memory-only store cannot issue a durable receipt. UI-only actions do not supply retry IDs.

## Dates

Task due values are null, a local calendar day (`YYYY-MM-DD`), or a floating local minute (`YYYY-MM-DDTHH:mm`). An undated reminder stays inactive. A day alone uses 09:00 local time. Floating times follow the device zone. V1 rejects impossible dates, local clock gaps, seconds, UTC suffixes, offsets and named zones. Ambiguous repeated minutes follow the existing local Date constructor. Event commands have a separate [calendar time contract](planner-mcp.md#calendar-times). Subscribed feeds remain read-only.

Offsets are null to clear, zero at the due time, or an integer from 1 to 40,320 minutes before. Whole days count calendar days across daylight-saving changes. Other offsets count elapsed minutes. Current notification preferences, quiet hours and open-window scheduling still apply.
