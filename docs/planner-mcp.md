# Planner local connector

The desktop shell hosts a private, versioned bridge while Planner is running. The separately built `orbyn-planner-mcp` process speaks MCP over stdio. It uses the official Rust SDK `rmcp` pinned to 3.13.0 and advertises only the tested 2025-06-18 handshake. It opens no HTTP listener, stores no task database and has no Engine keys or account session.

## Build and connect

From `desktop/src-tauri`, run `cargo build --locked --release -p orbyn-planner-mcp`. The executable is `target/release/orbyn-planner-mcp` (with `.exe` on Windows). Build the desktop application as described in [the desktop guide](../desktop/README.md). Linux also needs the system D-Bus development package and a running Secret Service. The adapter is a separate binary and is not automatically installed by desktop bundles.

1. Open the intended desktop Planner profile. Wait for the planner to load and finish any account or device-data prompts.
2. Run the adapter with the single argument `pair` in an interactive terminal. Enter the current account ID or `device`, a comma-separated list of permitted list IDs, and optional local calendar, project and tag IDs. The built-in IDs are `inbox` and `personal`. Select `read` or `write`. Both include personal task reads. Naming a local calendar grants event reads and, in write mode, event creation and rescheduling. Leave calendars empty to opt out. Grants issued before these calendar tools require fresh pairing for event access. For write access, answer `yes` only to permit creating lists and projects and adding those newly created IDs to this grant. Otherwise answer `no`. Grants without explicit creation, project or tag permission keep those restrictions. Each ID set is limited to 64 entries. Confirm with `PAIR`. Pairing lasts 24 hours. The terminal requires known IDs. There is no picker in this release.
3. Start the executable with **no arguments** as a stdio server. A connector client must preserve the operation UUID across retries. The application's active profile must match the grant.
4. Run `revoke` in an interactive terminal to remove the local credential and revoke the grant in the mounted profile. Revoke before pairing again. If the host cannot acknowledge revocation, the command removes the credential and reports `credential_removed_without_host_ack`. An already accepted operation may still commit. Re-pairing replaces the active profile grant.

Pairing and revocation are unavailable as MCP tools. Windows Credential Manager, macOS Keychain or Linux Secret Service protects the local credential. There is no plaintext fallback. Never pass credentials in arguments or environment variables. Treat this as a local user trust boundary. A process with the same user's access to that credential store may use the credential. This is not cryptographic per-app isolation or an Engineering approval gate.

### macOS setup

Use the same macOS login for Planner and the MCP client. Build on the Mac with native Node and Rust for Apple silicon or Intel. For the [experimental owner package](owner-package.md), keep the two executables together inside the app. With the app in Applications, open Planner and run the following in Terminal.

```sh
adapter="/Applications/Orbyn Planner.app/Contents/MacOS/orbyn-planner-mcp"
"$adapter" check-package
"$adapter" pair
```

Use the absolute path above as the client’s stdio command with no arguments. If Keychain prompts, check which executable is asking before granting access. For a standard desktop build use the separate release adapter described above and skip the package check.

## Tool surface

All tool names start with `orbyn_planner_`. Unknown properties are refused at the top level and inside placements, changes, checklist steps and recurrence rules. Caller arguments cannot supply a profile, grant or command name.

| Suffix | Arguments and effect |
| --- | --- |
| `task_search` | Optional title substring `query`, `date` (current local due day), `done`, `list_id`, `project_id`, `tag_id`, `priority` and `limit` from 1 to 100 (default 25). Returns summaries of accessible live tasks. |
| `task_get` | `task_id`. Returns the current revision and selected task fields including notes and checklist entry IDs. |
| `task_create` | `operation_id`, `list_id`, `title`, optional `notes`, `priority`, `due`, `reminder`, and `checklist` as an ordered array of objects with a title. |
| `checklist_edit` | `operation_id`, `task_id`, `entry_id` and either a boolean `done` or a new `title`. Renaming requires `revision`. Completion accepts an optional revision. |
| `reminder_set` | `operation_id`, `task_id`, `revision` and `reminder` in minutes, or null to remove. |
| `reminder_status` | `task_id` in a granted list. Returns this device's worker, delivery state and current occurrence ID when available. |
| `reminder_snooze` | `task_id`, `occurrence_id`, fresh `operation_id` and integer `minutes` from 1 through 1440. |
| `reminder_dismiss` | `task_id`, `occurrence_id` and fresh `operation_id`. |
| `organization_get` | No arguments. Read granted lists, projects with ordered sections, live tags and revision. |
| `progress_get` | No arguments. Read `today` (planned, done and left, its tasks, and work done outside the plan) and `week`, the last seven days newest first. |
| `task_edit` | `task_id` and nonempty `changes`. Accepts `title`, `notes`, `priority`, `list_id`, `due`, `placement` and `tags`. Use null to clear due or placement. |
| `task_complete` | `task_id` and boolean `done`. Completing a repeat advances the current occurrence and resets steps until the final occurrence closes the task. False reopens a completed task. |
| `task_duplicate` | `task_id` and destination `list_id`. Returns the new task ID. |
| `task_trash` | `task_id`. Moves a live task to trash and detaches its live occurrence copies. |
| `task_restore` | Known trashed `task_id`. Restores at project root if the section is gone. |
| `task_repeat` | `task_id`, `scope` and a new `due`, `rule` or `stop: true`. An open repeating task's due date must fall on its rule, including after a move. |
| `checklist_change` | `task_id` and `change` with kind `add`, `move` or `remove`. |
| `list_save` | `list_id` and a new `name` or `colour`. Inbox is protected. Omit ID and supply both fields to create. |
| `project_save` | `project_id` and any of `name`, `colour`, `goal` (day or null), `archived`. Omit ID and supply name and colour to create. |
| `section_edit` | `project_id` and `change` with kind `add`, `rename`, `move` or `remove`. Removing a section moves its live tasks to project root. |
| `event_create` | Supply `event`, `operation_id` and `revision`. Returns `event_id`. |
| `event_get` | Supply `event_id` and optionally an original `occurrence` day. Returns event fields and revision. |
| `event_reschedule` | Supply `operation_id`, `revision`, `event_id`, destination `calendar_id`, `scope`, `start`, `end` and the original `occurrence` day for repeats. Returns the edited or newly created event ID. |
| `plan_preview` | Supply `plan`. Returns the reviewed data, `preview_id`, `digest`, `revision` and `expires` in Unix milliseconds. |
| `plan_apply` | Supply the unchanged `plan`, `preview_id`, `revision`, `approved: true` and a fresh UUID `operation_id`. Returns `project_id`, ordered `task_ids`, `event_ids` and the durable receipt. |

All mutations from `task_edit` through `section_edit` also require a fresh UUID `operation_id` and a `revision` from a read or the preceding write. A stale revision fails the entire operation. Retry the identical request, including the old revision, if a response is lost. Access is rechecked against both original and current records. Receipts include the IDs of the entities created or edited.

- List membership permits task reads. Project, section and tag references are filtered to granted IDs. New domain mutations require access to the current project, if any. A placement is an object containing `project_id` and optional `section_id`. Moving requires both ends to be granted. Tags are a replacement array of unique live IDs. Every old and new tag must be granted. Colours are `c1` through `c4`.
- For ordered edits use a nested change such as `{"kind":"add","title":"Check dates","before_id":"step-id"}`. Sections use `name` instead of `title`. Move and remove need `entry_id` or `section_id`. Rename a section with its ID and new name. For add and move, omit `before_id` to append. Checklist rename, complete and reopen use `checklist_edit`.
- Repeat scope `occurrence` reschedules only the current date, creating a one-off copy and skipping the original date. `following` starts from the current occurrence with the remaining count. `series` shifts the entire series and its live copies. Start or stop a rule with series scope. A rule change is allowed for series or following. For example, `{"frequency":"weekly","interval":1,"weekdays":["mon"],"end":{"type":"count","value":5}}`. Other frequencies are daily, monthly and yearly, with an empty weekdays array. The end can also be `{"type":"never"}` or `{"type":"until","value":"2029-03-01"}`. Stop repeating before clearing a due date.

See [task commands](planner-commands.md) for dates, revision conflicts and durable receipts. Responses use structured content and a text equivalent. Failures use `isError` and an `error` code. Examples include `invalid_input`, `invalid_date`, `scope_denied`, `wrong_profile`, `grant_revoked`, `grant_expired`, `stale_revision`, `operation_conflict`, `persistence_failed`, and `planner_unavailable`. Closing Planner or losing the connection is never a save receipt. Cancellation drops the connection and the webview checks for disconnects during execution. Retry an uncertain mutation with exactly the same operation ID and arguments.

## Progress

`progress_get` returns the same counts as the [Progress page](architecture.md#day-record-and-progress). Planned always equals done plus left, and each of today's tasks is `done`, `open`, `moved` or `dropped`. Only tasks in granted lists count, both now and when the day was recorded, so a grant for some lists can report smaller numbers than the page. Counts are null for a day Planner kept no record of. A zero means nothing was planned. Project IDs appear only for granted projects. The reply has no Engineering threads or pull requests: a merged pull request counts once Planner has ticked its task.

## Calendar times

An event requires `calendar_id`, `title`, `start` and `end`. Optional fields are `place`, `notes`, `reminder` in minutes, `zone`, `rule` and up to 64 unique `exclusions` on actual dates of the rule. Use the task repeat rule format. The first date must match the rule. Use a revision from a read such as `organization_get`. No calendar is selected automatically.

- All-day events use two dates with an inclusive final day and no zone. A single day uses the same date twice.
- Timed events use two `YYYY-MM-DDTHH:mm` wall minutes with end after start. Omit zone for floating local time. Otherwise supply an IANA zone such as `America/New_York`. Invalid dates, offsets and explicit times in a spring-forward gap are rejected. Ambiguous times use the first instant. Repeated events retain wall time across daylight-saving changes. Calendar display converts zoned occurrences to the viewer's zone.
- Rescheduling preserves time kind and zone. Use `series` without an occurrence for one-off events. For repeating events identify a nonexcluded day in the original zone. Scope `occurrence` makes an override, `following` splits at that day, and `series` moves the entire rule. Following on the first date moves the whole series. The source, destination and all edited overrides must remain writable and granted.

## Plan approval

Send a data object like this to `orbyn_planner_plan_preview`.

```json
{
  "plan": {
    "project": { "name": "Launch", "colour": "c1" },
    "tasks": [
      { "title": "Prepare", "list_id": "inbox", "checklist": [{ "title": "Review" }] },
      { "title": "Publish", "list_id": "inbox", "due": "2028-04-20" }
    ],
    "blocks": [
      { "title": "Review", "calendar_id": "personal", "start": "2028-04-19T10:00", "end": "2028-04-19T11:00", "zone": "Australia/Sydney" }
    ]
  }
}
```

Use `{"project_id":"existing-id"}` for a granted project. Only a new project requires creation permission. Each of 1 to 100 tasks requires an existing granted list and title. It may also specify notes, priority, due, a section of the existing project and up to 100 ordered checklist titles. Up to 50 optional blocks use the event format. Task IDs are returned in input order. Creation timestamps preserve this order for equal due dates while existing project views continue to sort by due date first.

Preview returns `message_too_large` if the full response exceeds 256 KiB of UTF-8 JSON. The preceding pending preview remains unchanged. Show the returned plan for approval. Only after explicit approval send `orbyn_planner_plan_apply` with the exact returned plan, preview ID, revision, `approved` set to true and a fresh operation UUID. This assertion must come from the calling client's approval process. No tool executes plan text. A preview lasts at most five minutes. A replacement preview, changed content, re-pairing, expiry or any database revision change requires a new preview. A late transaction failure rolls back all records and preview consumption. For a lost response retry with the same arguments and operation UUID. A replay still checks the grant and affected entities. Errors include `approval_required`, `invalid_preview`, `preview_expired` and `stale_revision`.

## Storage and transport

The shell accepts local Windows named pipes with remote clients disabled, or a Unix socket in an owner-only directory. Each connection handles one request. Each side contributes 24 random bytes to a fresh challenge. XChaCha20-Poly1305 authenticates each encrypted frame with that challenge, version and direction. Frames have independent random nonces and a 1 MiB ciphertext limit. Requests have a 20-second timeout. No plaintext frame or credential is logged.

The shell loads the OS credential, binds the profile and grant ID and passes authenticated jobs through `planner_bridge`. In ordinary mode the mounted ready store handles calls until the window closes. In the [gated persistent mode](../compatibility/README.md) the dedicated owner consumes connector jobs even after the editor window is destroyed. The editor uses a separate, label-checked request type on the same native command. An external connector cannot open that channel. A trusted account can sync with the editor closed. Account management suspends connector work. The same trusted login can move between the ordinary desktop editor and the detached owner. A new login, even to the same account, requires pairing again. Browser builds never start a bridge.

The planner database's local `meta` store holds one scope record with its grant ID, profile, database generation, expiry, write and creation flags and list, calendar, project and tag IDs. Pairing validates those IDs and refuses subscribed calendars. The same IndexedDB transaction validates the grant and reads the current record or applies the mutation. Replays require the original grant and check current list ownership before exposing a receipt. A replacement pairing cannot reuse editor receipts or earlier connector operations, even for the same list. An older connector receipt without a grant ID fails closed. Inspect the current record before deciding whether a new operation is needed. Retries cannot reveal data outside the current grant. A trash retry requires the same task to remain in trash. A restore requires the known task ID and a fresh revision. Scope records do not enter exports, the outbox or sync.

## Local reminder actions

The persistent desktop owner is required for snooze and dismissal. Read status first. Use the exact occurrence UUID with a write grant for the task's current list. Snooze adds elapsed minutes to the later of now and the scheduled instant. Dismiss consumes the occurrence. Both rotate its identifier and save a local receipt with `sync: "not_applicable"`. A retry must reuse the identical operation and grant. It returns the saved receipt after checking original and current access. A changed operation conflicts. A stale occurrence requires fresh inspection. A later recurrence gets a new occurrence.

Native snooze and dismiss use a separate bounded device queue. A callback already queued for the same profile, database generation and login can survive owner restart. New callbacks for retired tickets and replays after an occurrence change cannot extend a snooze. Connector revocation blocks connector actions and their retries. It does not turn off local reminders.

Task save receipts can say `pending_worker` while sync is queued or complete. Query status separately. Worker states are `running`, `disabled` and `unavailable`. Delivery can be `inactive`, `pending_worker`, `scheduled`, `snoozed`, `claimed`, `quiet`, `missed`, `dismissed`, `blocked`, `failed`, `uncertain` or `accepted`. The last state means the platform accepted submission. There is no proof of display. After an interrupted claim, inspect status before explicitly snoozing. The worker schedules task reminders only. Calendar event offsets remain stored with events.

## Packaged lifecycle

The [experimental package](owner-package.md) binds the adapter to its sibling desktop executable and to the same release in authenticated requests. Use the bundled adapter with that build. Login, diagnostics, disable, upgrade checks and uninstall preparation are terminal operations outside the MCP catalog. They add no tool permissions.

## Host integration

The catalog advertises `readOnlyHint` for task search, task inspection, event inspection, reminder status, organization inspection and progress. All other tools have effects, including plan preview, which writes pending approval state. These hints describe behavior. A host must independently allowlist names, require personal-data consent and check the selected scope. It must gate effects before calling Planner and tie apply approval to the exact preview. An agent supplying `approved: true` cannot establish user consent by itself.

The catalog expands plain local schema references under properties and array items. Preserve the canonical JSON Schema including nullability, alternatives, constants, required keys and closed objects. A declaration renderer that understands only primitive types loses information. Reject unsupported input before dispatch. Preserve structured errors even when a client removes a duplicate text representation. See the [executable compatibility checks](../compatibility/README.md) for current coverage and limitations.

## Verification

Install locked web dependencies in `web` and use Node 22.15 or newer for the integration fixture. Run `cargo test --workspace --locked` from `desktop/src-tauri`. The stdio test launches the actual executable with malformed arguments. The integration tests exercise all 25 tools using the SDK over a duplex stream, the authenticated frame exchange over disposable local IPC and in-memory streams, and a Node peer running the actual Planner command facade with fake IndexedDB. They use neither a desktop profile nor an OS credential. The tests in `web/src/data/local/bridge.test.ts` and `web/src/data/local/domain.test.ts` also exercise profile switching, expiry, cancellation, revocation, read-only grants, generation changes and concurrent moves. `web/src/data/local/schedule.test.ts` covers event scopes, DST, calendar permissions, preview binding, competing applies, abort and reopen. Native credential and packaged webview testing requires a separate disposable OS user.

### Cross-application fixture

Build `cargo build --locked -p orbyn-planner-mcp --example cross_app` in
`desktop/src-tauri`. Only run the resulting example through a trusted test
harness. The Engineering connector tests take the absolute paths of this
executable and the Planner `web` directory in `ORBYN_PLANNER_FIXTURE_EXE`
and `ORBYN_PLANNER_FIXTURE_WEB`. Run
`cargo test --locked -p orbyn-core --lib disposable_planner_owner_milestone -- --ignored`
in the matching Engineering workspace. The test uses disposable named pipes
on Windows and a private socket directory on Unix. On macOS the fixture creates a private directory under `/private/tmp` to fit the socket path limit. On other Unix systems use a short absolute temporary directory.
The separate `disposable_planner_loopback_milestone` uses an ephemeral IPv4
loopback port and the same encrypted framing. It never substitutes for a
failed native transport check.

The harness supplies a random fixture ID and key through private child
stdin. The example pins its own test bridge at compile time. It uses the
production rmcp server, validation, catalog and encrypted request handling.
The Node fixture mounts one device owner and editor store over fake IndexedDB.
It exercises the same checklist action and revision refresh used by the task
panel without creating a window, signing in, reading the keyring or sending
notifications. The production executable does not accept test bootstrap data.
