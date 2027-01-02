# Experimental desktop owner package

This native-only lane bundles the dedicated Planner owner, its reminder loop and the MCP adapter together. Distribution is gated. The default build and browser have no login registration. The package uses the existing application identifier, webview partition, encrypted sync and profile directories. Run trials only in disposable OS accounts. Never run a candidate beside a production installation.

## Build and inspect

Use a clean native checkout, Node 22.23.5, Rust 1.99.1 and the desktop prerequisites. Install locked dependencies with `npm ci` in both `web` and `desktop`. In `desktop`, set `ORBYN_ENGINE_URL` to the approved HTTPS origin. For an offline bundle smoke test use `https://engine.example.invalid`. Never ship that fixture origin. Run the following commands from `desktop`.

```text
npm test
npm run package:owner -- --plan
cargo fmt --manifest-path src-tauri/Cargo.toml --all --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --workspace --features owner-package --all-targets -- -D warnings
cargo build --manifest-path src-tauri/Cargo.toml --locked --workspace --features owner-package
cargo test --manifest-path src-tauri/Cargo.toml --locked --workspace --features owner-package
npm run package:owner -- --build
```

The plan command reads versions and computes paths only. Build uses the lockfiles and local Tauri CLI, checks matching versions in both package descriptors and all three Cargo manifests, builds the adapter for the host target, stages the target-suffixed external binary in `src-tauri/target/owner-sidecar`, and overlays the normal production CSP and bundle configuration for this invocation only. No shell permission is granted to webviews. The binaries carry matching release, owner, bridge and MCP markers. The native CLI checks the role of its sibling before starting a service or consulting credentials. The encrypted request binds the same contract.

The output root is `desktop/src-tauri/target/<host-triple>/release`. The executable names are `orbyn-planner-desktop` and `orbyn-planner-mcp`, both with `.exe` on Windows.

| Platform | Bundle under the output root | Both executable locations |
| --- | --- | --- |
| Windows MSVC | `bundle/nsis/*-setup.exe` | Same current-user installation directory |
| macOS | `bundle/macos/Orbyn Planner.app` | `Contents/MacOS/` in the app |
| Linux GNU | `bundle/deb/*.deb` | `/usr/bin/` |

Set `PLANNER_EXTRACT_SMOKE=1` for installer inspection using 7-Zip on Windows and `dpkg-deb` on Linux. The manual **Experimental owner package smoke** workflow does this on hosted runners, checks the app directly on macOS and never publishes or installs the product. The script writes `owner-package.json` with SHA-256 digests of the inspected executable pair. Without extraction it checks the build directory on Windows and Linux. Reproduce the inputs and compare the manifest, recording toolchains and build origin. Packaging tools, timestamps and signing can change artifact bytes. The marker and digest checks do not authenticate the publisher. Verify signatures and provenance separately before executing a candidate.

## Personal controls

Use the adapter in the same directory as the owner. Omit arguments only for stdio MCP. The following operations are outside the MCP catalog. Changes require an interactive terminal. Keep the ordinary application closed while changing the owner installation.

| Adapter command | Behavior |
| --- | --- |
| `check-package` | Offline compatibility report. Does not open the app, profile or credential vault. |
| `status` | Registration, process lease, readiness, connector, worker heartbeat and last native notification observation. Null means no fresh owner observation. A submission marked accepted gives no assurance of display. |
| `enable-login` | Register only for the current OS user. This does not pair, grant notification permission, sign in or start a process. |
| `disable` | Remove the matching registration, request owner shutdown and wait for the process lease. Keep pairing and queued changes. |
| `revoke` | Ask the mounted profile to revoke the connector and remove its OS credential. Does not disable local reminders. |
| `prepare-upgrade <staged-binary-directory> <new-version>` | Require both staged roles with the specified newer same-major version and matching protocol family. Then disable login and drain. Never run the staged candidate or replace files. |
| `prepare-uninstall` | Disable login, revoke, drain and remove recognized transient launch files and the stopped Unix socket. Leave the profile, keys needed for encrypted sync, outbox and lease inode in place. |

The Windows entry is the named `OrbynPlannerOwner` string under the current user's `Software\Microsoft\Windows\CurrentVersion\Run`. macOS uses `~/Library/LaunchAgents/com.kinqsradio.orbyn.planner.owner.plist`. Linux uses `autostart/com.kinqsradio.orbyn.planner.owner.desktop` in the user's XDG config directory. Inspection and enablement require exact contents. Removal also accepts a different canonical three-part release number when the entire executable path, protocol family and every other character match. A foreign path, extra arguments or malformed version block removal. Never delete the parent registration directory or the Run key.

Provision the disposable profile in ordinary Planner first. Launch the desktop executable with `--planner-owner` for an interactive trial. Login starts the owner without opening an editor and exits silently if a pending account requires attention. Launch Planner normally to open the editor. If the owner has crashed, the next interactive launch with a matching registration can restart it. There is no crash restart daemon, computer wake alarm or system-wide account. Use `--planner-account` for explicit account management. Closing the main window leaves the owner active. The low-level `--disable-planner-owner` only requests shutdown. Use the adapter's `disable` to remove login and verify process exit.

## Recovery after interrupted replacement

Use a trusted adapter at its expected installed path in an interactive terminal. Verify publisher and provenance independently. If its sibling is missing or incompatible, ordinary startup, pairing, upgrade, registration and host operations remain unavailable. Local cleanup returns a nonzero status even after successful local changes.

| Command | Result when local cleanup succeeds with a broken pair |
| --- | --- |
| `disable` | `login_disabled_shutdown_unconfirmed` removes a matching login entry or verifies absence. The owner might still be running. |
| `revoke` | `credential_removed_without_host_ack` clears the local connector credential or verifies absence. In-flight work and host-side revocation remain unconfirmed. |
| `prepare-uninstall` | `local_cleanup_only_shutdown_and_revocation_unconfirmed` attempts both local operations. A foreign registration is left untouched and does not prevent the vault attempt. Runtime cleanup remains pending. |

Stop replacement on a partial result. Restore a complete trusted pair, check the process lease and finish the normal shutdown and removal procedure. Login removal never proves process exit. Absence of a local credential never proves a previous host grant was deleted. A compatible adapter uses the one-use launch protocol directly for shutdown. No recovery command runs the sibling executable.

The private `owner-launch` directory may also contain pending notification actions. These opaque markers survive a stopped owner and are consumed only after the owner commits or rejects the matching action. Do not remove the directory during package replacement. If a marker cannot be written, the callback stays in memory for retry while the process lives. A crash during that storage outage can lose the callback. Real OS delivery and persistence across sudden power loss still require platform trials.

## Upgrade, removal and rollback

1. Before an authorized upgrade, close the editor cleanly. Stop writes and preserve a verified, consistent backup of all affected application data including local unsynced records, outbox, profile metadata and required protected configuration. A Planner export excludes the outbox. Validate restore under a disposable identity. Keep the previous complete trusted package.
2. Inspect both staged binaries together. Run the old adapter's `prepare-upgrade` before replacing anything. If a registered owner is running, let it drain first and make the final backup with the profile closed. Stop on any error. An acknowledgement alone does not prove shutdown. Never force an installer past an active process.
3. Replace the whole pair through the authorized OS installation path. Verify `check-package` and `status`, existing profile generation, queued edits, receipt retries and peer decryption. Explicitly re-enable login if wanted. A mixed or partial installation must be repaired with a complete matching pair.
4. To roll back, disable and drain the candidate and retain its latest offline data. Restore the trusted previous package only after verifying storage compatibility. If compatibility cannot be established, keep the profile closed and recover from the verified backup in isolation. Never overwrite later queued edits or reset the profile to unblock startup.
5. Before removing the app, run `prepare-uninstall` for each user while the paired profile is available. A missing host acknowledgement is reported separately from credential deletion. Resolve any vault failure before removal. Close ordinary editors and retry if the lease remains busy. On Windows use the current-user NSIS uninstaller and leave app-data removal unchecked. On macOS remove only the application bundle. On Linux remove the owning Debian package without purging user data. No installer hook runs user registration or credential commands as an administrator.

Keep rollout disabled until native trials cover install paths, OS launch and removal, macOS signing and category actions, Windows identity and toast callbacks, Linux notification-server support, resume, interrupted replacement, revocation and offline recovery. Automated probes use synthetic paths, injected registration slots and a mock notification endpoint. No test calls a real startup or notification service.
