# Planner compatibility checks

This optional executable reads trusted sibling Engine and Engineering source checkouts. It builds separately from the desktop workspace. The harness uses synthetic records, a Node process and the local debug MCP executable. It does not start the apps or perform pairing. Use the default desktop Cargo target directory. From the Planner root with locked web dependencies and Node 22.15 or newer, run

```text
cargo build --locked --manifest-path desktop/src-tauri/Cargo.toml -p orbyn-planner-mcp
cargo run --locked --manifest-path compatibility/Cargo.toml --target-dir desktop/src-tauri/target/compat
cargo test --locked --manifest-path compatibility/Cargo.toml --target-dir desktop/src-tauri/target/compat
```

The Engineering check allows 30 seconds per request write, per reply and for exit including the end of diagnostics. It drains stderr while the child runs and keeps up to 64 KiB. Any diagnostic output fails the check.

From `web`, run the local storage and encrypted sync regressions with

```text
npm test -- --maxWorkers=2 src/data/local/domain.test.ts src/data/local/schedule.test.ts src/state/services/plannerCommandsSync.test.ts
```

## What the checks establish

- `records.json` drives the production TypeScript record, stamp, recurrence, ordering and time functions via `web/scripts/parity.mjs`. The Rust runner independently builds Engine Fields, compares every stamp and value, merges a later edit and replays the older record. It checks the task and event exceptions, overrides, tag membership, section fields, calendar, checklist IDs and order, unknown status and nested extension data.
- Engine Series and Planner agree on the two example expansions and splits, including a month-end count with a missing February date and a daily series with an exclusion. Engine Due distinguishes a civil day from a floating time. The Jiff comparison uses the bundled time zone database for the New York spring gap, fall fold, and 09:00 local reminders including a calendar day before the spring transition. Those reminder and zone expectations are Planner policy tested against Jiff. Engine Item has no reminder scheduler. The low-level gap conversion uses the previous offset. Explicit command input in a gap is rejected.
- Engine's typed Item refuses the web task fields. It expects `list_id`, tagged due values, `done_at` and `checklist.<id>.*`. Planner uses `listId`, civil strings, `done` with `completedAt`, and an ordered checklist array. The Rust checklist delta is one field while a Planner checklist update replaces the array. Concurrent edits to different entries on separate devices can therefore still conflict. Project placement, tags, overrides, reminder policy, calendar metadata and arbitrary extensions need lossless model support before any change of writer. Keep encrypted sync on raw fields.
- The sync test uses the shipped Wasm, two paired synthetic devices, fake IndexedDB and the mock record server. It queues command writes alongside an unsent UI task, closes the database, restarts the engine host over the same test key store, retries the original requests, drops a successful upload reply and syncs again. It checks stable outbox keys, one server version per task, decryption on the peer and a calendar move with opaque fields. It does not exercise a packaged OS restart or a live service.

## Reminder checks

Run `npm test -- --pool=threads --maxWorkers=2 src/app/nativeReminders.test.ts src/app/ownerAccount.test.ts src/state/services/reminderWorker.test.ts src/core/planner/reminderSchedule.test.ts` from `web`. The owner boots over disposable IndexedDB with both clients absent. The tests substitute the native notification endpoint, simulate a lost acknowledgement and restart, and check peer task delivery and retraction through the encrypted mock sync service. The MCP fixture exercises status, snooze, identical retry and dismissal. No test sends system notifications.

## Engineering boundary

The runner uses the adjacent Engineering registry, declaration renderer and pure ACP result filter. Its build script extracts those functions and fails on unrecognized source boundaries. With the local connector present it also compiles the connector's name and mutation checks and compares all 25 input schemas against the adapter catalog. Registration means the host recognizes a name. Only an enabled, authorized session can actually list or use a tool.

Engineering e9507b2a1 without the connector recognizes no Planner names and leaves 15 partial input declarations. With the connector, the harness expects six reads, 19 effects and no unknown input fields. It checks the source order of crew restrictions, live-session checks, approval and dispatch. Run Engineering's Planner tests to exercise the actual approval service. A remembered allow or model argument cannot supply personal consent.

The host text formatter clips replies over 256 KiB even for requests below the 512 KiB input limit. The fixture demonstrates invalid JSON after clipping. Planner measures the complete JSON response in UTF-8 before storing a preview token and refuses oversized results. Never apply from truncated content.

## Gated persistent desktop owner

Use only a disposable OS user with synthetic data for platform trials. Never run a version predating the process lock alongside the owner. The ordinary application remains the default. A desktop built with the `persistent-owner` Cargo feature accepts `--planner-owner`. The previous probe flag and feature are aliases for this mode and no longer impose a five-minute timeout. The owner requires an existing, current planner database on the same origin. It can attach to a device-only installation or an existing trusted account with current durable key storage and a configured engine. A missing or old account database cannot be initialized or migrated by this mode.

Use Settings > Account or launch with `--planner-account` to manage accounts. The editor drains and closes first. The owner shows Planner's account gate, sign-in, approval and account settings. Close that window after sign-in to resume a trusted, existing profile. Without a trusted session the runtime exits. Sign-out keeps or removes local data only according to the existing explicit choice. A changed login requires fresh pairing. A session that expires or is revoked during background operation stops service. Relaunch to sign in. No device-only records are moved.

Close the editor to leave the dedicated owner running. Launch the same binary again to focus or recreate the main window. Use `--disable-planner-owner` to request drain and process exit. A successful forwarded request acknowledges acceptance only. Wait for exit before switching builds. Disabling the owner leaves pairing and records intact. Revoke the connector separately to withdraw access. The development feature does not register a startup service. See [package verification and recovery](../docs/owner-package.md) for the separate `owner-package` feature, login opt-in and removal procedure.

The shell requires the protocol handshake within 60 seconds and continued mailbox progress within 25 seconds. A stream of cancellation polls cannot keep a stalled owner alive. Forwarding uses a private per-user directory, one-use capabilities and atomic hard-link publication. A filesystem lacking hard-link support fails forwarding closed. OS suspension or webview throttling may require an explicit relaunch.

### Disposable checks

Run from the repository root with locked dependencies.

```text
cargo test --locked --manifest-path desktop/src-tauri/Cargo.toml -p orbyn-planner-desktop --features persistent-owner
cargo test --locked --manifest-path desktop/src-tauri/Cargo.toml -p orbyn-planner-mcp
npm --prefix web test -- --pool=threads --maxWorkers=2 src/app/editorTransport.test.tsx src/app/ownerAccount.test.ts src/state/services/plannerOwner.test.ts src/state/services/plannerCommandsSync.test.ts
```

- Rust exercises process contention, abrupt child exit, ticket rotation, forged and replayed launch requests, progress over two simulated hours, label fencing, close/relaunch ordering and disable after release.
- The React test mounts the actual task form over both JS transport endpoints and fake IndexedDB. Only native delivery is simulated. It creates a task, releases and unmounts the editor, runs create/get/retry through the owner dispatcher, mounts a new projection and checks live changes. Tests cover stale optimistic edits, dependent IDs, chunked notes, projects, lists, sections, tags, checklists, reminders, calendar and local feed changes.
- Owner tests exercise a forced database close, restart, idempotent retry, version and identity changes, grant revocation, lease failure and interrupted sync. The account integration exercises the production owner boot and autonomous scheduler against disposable IndexedDB, sealed keys, the real Wasm module and a mock engine. It checks offline creation, restart, lost upload replies, peer decryption, account switching, expired credentials, pending devices and revoked trust. The native message queues and prompt choices are simulated. The encrypted Rust fixture uses a Node peer with its own disposable IndexedDB and test lease.

### Rollout criteria

Keep the feature disabled by default until packaged Windows, macOS and Linux trials prove common storage partition and generation, second launch, close/reopen, sleep/wake, crash recovery, disabled startup and safe update. Verify OS directory permissions and desktop credential storage on each platform. These tests do not launch a real window. Verify the native prompt, approval, key lifetime, account switching, socket reconnect and sign-out choices against a disposable test engine on each platform. The editor remains a client. First-run provisioning and device-data import stay in the ordinary application.
