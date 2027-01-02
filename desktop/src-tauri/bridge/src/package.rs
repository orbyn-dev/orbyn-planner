//! Offline pair verification, login registration and maintenance. No task/key reads here.
use super::Result;
use std::{
    env,
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
    time::Duration,
};

mod registration;
pub const CONTRACT: &str = concat!(
    "planner-owner/1/bridge/1/mcp/2025-06-18/",
    env!("CARGO_PKG_VERSION")
);
const ID: &str = "com.kinqsradio.orbyn.planner";
const MISMATCH: &str = "incompatible_package";
const BUSY: &str = "planner_still_running";
const OWNER: &str = "orbyn-planner-desktop";
const ADAPTER: &str = "orbyn-planner-mcp";

pub fn root() -> Result<PathBuf> {
    dirs::data_local_dir()
        .map(|p| p.join(ID))
        .ok_or("storage_unavailable")
}

pub fn login_arg() -> String {
    format!("--planner-login={CONTRACT}")
}

// Read the role marker as data. Never run an unknown counterpart to ask its version.
// This detects mixed packages. Authenticity still depends on distribution signing.
fn check_marker(input: impl Read, role: &str) -> Result<()> {
    check_release(input, role, CONTRACT)
}

fn check_release(mut input: impl Read, role: &str, contract: &str) -> Result<()> {
    let needle = format!("ORB-PAIR[{role}:{contract}]");
    let find = memchr::memmem::Finder::new(needle.as_bytes());
    let mut buf = vec![0u8; 65536];
    let mut carry = 0;
    loop {
        let n = input.read(&mut buf[carry..]).map_err(|_| MISMATCH)?;
        if n == 0 {
            return Err(MISMATCH);
        }
        let end = carry + n;
        if find.find(&buf[..end]).is_some() {
            return Ok(());
        }
        carry = end.min(needle.len() - 1);
        buf.copy_within(end - carry..end, 0);
    }
}

pub fn peer(is_owner: bool, marker: &str) -> Result<PathBuf> {
    let other = counterpart(&env::current_exe().map_err(|_| MISMATCH)?, is_owner, marker)?;
    verify(&other, if is_owner { "adapter" } else { "owner" })?;
    Ok(other)
}

fn counterpart(exe: &Path, is_owner: bool, marker: &str) -> Result<PathBuf> {
    let (me, other, role) = if is_owner {
        (OWNER, ADAPTER, "owner")
    } else {
        (ADAPTER, OWNER, "adapter")
    };
    if std::hint::black_box(marker) != format!("ORB-PAIR[{role}:{CONTRACT}]") {
        return Err(MISMATCH);
    }
    let filename = |base: &str| format!("{base}{}", env::consts::EXE_SUFFIX);
    if exe.file_name().and_then(|n| n.to_str()) != Some(&filename(me)) {
        return Err(MISMATCH);
    }
    Ok(exe.with_file_name(filename(other)))
}

fn verify(other: &Path, opposite: &str) -> Result<()> {
    if !other.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return Err(MISMATCH);
    }
    check_marker(File::open(other).map_err(|_| MISMATCH)?, opposite)
}

fn parse(s: &str) -> Result<[u32; 3]> {
    let parts = s
        .split('.')
        .map(|part| part.parse::<u32>().map_err(|_| MISMATCH))
        .collect::<Result<Vec<_>>>()?;
    let [a, b, c]: [u32; 3] = parts.try_into().map_err(|_| MISMATCH)?;
    if format!("{a}.{b}.{c}") != s {
        return Err(MISMATCH);
    }
    Ok([a, b, c])
}

// An upgrade candidate is inspected offline. No execution or registration
// until both staged roles agree on this generation of the three protocols.
pub fn candidate(dir: &Path, version: &str) -> Result<()> {
    let current = parse(env!("CARGO_PKG_VERSION"))?;
    let next = parse(version)?;
    if next <= current || next[0] != current[0] {
        return Err(MISMATCH);
    }
    let contract = format!(
        "{}/{}",
        CONTRACT.rsplit_once('/').ok_or(MISMATCH)?.0,
        version
    );
    for (file, role) in [(OWNER, "owner"), (ADAPTER, "adapter")] {
        let path = dir.join(format!("{file}{}", env::consts::EXE_SUFFIX));
        if !path.symlink_metadata().is_ok_and(|m| m.is_file()) {
            return Err(MISMATCH);
        }
        check_release(File::open(path).map_err(|_| MISMATCH)?, role, &contract)?;
    }
    Ok(())
}

pub fn login_enabled(owner: &Path) -> Result<bool> {
    registration::system(owner, registration::Mode::Inspect)
}

// Absence of a lock file means a fresh installation. Never create a profile to inspect it.
fn stopped(root: &Path) -> Result<Option<File>> {
    let file = match File::open(root.join("planner-owner.lock")) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(BUSY),
    };
    file.try_lock().map_err(|_| BUSY)?;
    Ok(Some(file))
}

fn drain(
    root: &Path,
    signal: impl FnOnce() -> Result<()>,
    attempts: usize,
) -> Result<Option<File>> {
    if let Ok(guard) = stopped(root) {
        return Ok(guard);
    }
    signal()?;
    for _ in 0..attempts {
        if let Ok(guard) = stopped(root) {
            return Ok(guard);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err(BUSY)
}

fn status(root: &Path, login: bool) -> serde_json::Value {
    let data = root.join("owner-launch").join("health");
    let running = stopped(root).is_err();
    let exclusive = File::open(root.join("planner-owner.lock"))
        .is_ok_and(|f| matches!(f.try_lock_shared(), Err(std::fs::TryLockError::WouldBlock)));
    let bits = if running
        && exclusive
        && data.symlink_metadata().is_ok_and(|m| {
            m.is_file()
                && m.len() == 1
                && m.modified()
                    .ok()
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|age| age < Duration::from_secs(12))
        }) {
        fs::read(data)
            .ok()
            .and_then(|v| v.first().copied())
            .filter(|b| *b < 56)
    } else {
        None
    };
    let observations = [
        "unknown",
        "granted",
        "blocked",
        "unsupported",
        "accepted",
        "failed",
        "uncertain",
    ];
    serde_json::json!({"contract":CONTRACT,"login":login,"busy":running,
        "last_notification_observation":bits.map(|b|observations[usize::from(b>>3)]),
        "owner_ready":bits.map(|b|b&1!=0),"connector":bits.map(|b|b&2!=0),"worker":bits.map(|b|b&4!=0)})
}

fn clear_runtime(root: &Path) -> Result<()> {
    let dir = root.join("owner-launch");
    let meta = match dir.symlink_metadata() {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("runtime_cleanup_failed"),
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("runtime_cleanup_failed");
        }
    }
    if !meta.is_dir() {
        return Err("runtime_cleanup_failed");
    }
    for (name, size) in [("health", 1), ("request", 48), ("ticket", 112)] {
        let path = dir.join(name);
        match path.symlink_metadata() {
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Ok(m) if m.is_file() && m.len() == size => {
                fs::remove_file(path).map_err(|_| "runtime_cleanup_failed")?
            }
            _ => return Err("runtime_cleanup_failed"),
        }
    }
    // Leave the lock inode, profile, outbox and any unknown files in place.
    Ok(())
}

// No host contact or runtime cleanup for a broken pair. Even successful local
// cleanup cannot establish that the host has stopped or revoked its grant.
fn local_only(
    mode: &str,
    terminal: bool,
    disable: impl FnOnce() -> Result<bool>,
    revoke: impl FnOnce() -> Result<()>,
) -> Result<()> {
    if !matches!(mode, "disable" | "revoke" | "prepare-uninstall") {
        return Err(MISMATCH);
    }
    if !terminal {
        return Err("terminal_required");
    }
    let login = if mode != "revoke" {
        disable().map(|_| ())
    } else {
        Ok(())
    };
    // A registration conflict must not prevent removal of our own credential.
    if mode != "disable" {
        revoke()?;
    }
    login?;
    Err(match mode {
        "disable" => "login_disabled_shutdown_unconfirmed",
        "revoke" => "credential_removed_without_host_ack",
        _ => "local_cleanup_only_shutdown_and_revocation_unconfirmed",
    })
}

pub fn recover(marker: &str, args: &[std::ffi::OsString]) -> Result<()> {
    use std::io::IsTerminal;
    let [mode] = args else { return Err(MISMATCH) };
    let owner = counterpart(&env::current_exe().map_err(|_| MISMATCH)?, false, marker)?;
    local_only(
        mode.to_str().ok_or(MISMATCH)?,
        io::stdin().is_terminal() && io::stderr().is_terminal(),
        || registration::system(&owner, registration::Mode::Disable),
        || match super::vault()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("vault_unavailable"),
        },
    )
}

pub async fn maintenance(owner: &Path, mode: &str) -> Result<()> {
    use registration::Mode;
    use std::io::IsTerminal;
    if mode == "check-package" {
        println!(
            "{}",
            serde_json::json!({"compatible":true,"contract":CONTRACT})
        );
        return Ok(());
    }
    let root = root()?;
    if mode == "status" {
        println!("{}", status(&root, login_enabled(owner)?));
        return Ok(());
    }
    if !io::stdin().is_terminal() || !io::stderr().is_terminal() {
        return Err("terminal_required");
    }
    match mode {
        "enable-login" => {
            registration::system(owner, Mode::Enable)?;
        }
        "disable" | "prepare-upgrade" | "prepare-uninstall" => {
            registration::system(owner, Mode::Disable)?;
            let revoke = if mode == "prepare-uninstall" {
                super::control("revoke").await
            } else {
                Ok(())
            };
            let _guard = drain(
                &root,
                || crate::launch::forward(&root, crate::launch::Action::Disable).map_err(|_| BUSY),
                300,
            )?;
            if mode == "prepare-uninstall" {
                clear_runtime(&root)?;
                #[cfg(unix)]
                super::endpoint::unlink_stopped().await?;
            }
            revoke?;
        }
        _ => return Err("invalid_mode"),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn broken_pair_only_permits_terminal_local_cleanup() {
        let dir = env::temp_dir().join(format!("broken-{:032x}", rand::random::<u128>()));
        fs::create_dir(&dir).unwrap();
        let exe = dir.join(format!("{ADAPTER}{}", env::consts::EXE_SUFFIX));
        let marker = format!("ORB-PAIR[adapter:{CONTRACT}]");
        let owner = counterpart(&exe, false, &marker).unwrap();
        assert!(counterpart(&dir.join("renamed"), false, &marker).is_err());
        assert!(counterpart(&exe, false, "wrong").is_err());
        for partial in [false, true] {
            if partial {
                fs::write(&owner, "ORB-PAIR[owner:old]").unwrap();
            }
            assert_eq!(verify(&owner, "owner"), Err(MISMATCH));
            for mode in ["", "enable-login", "pair", "prepare-upgrade", "status"] {
                assert_eq!(
                    local_only(mode, true, || panic!(), || panic!()),
                    Err(MISMATCH)
                );
            }
            assert_eq!(
                local_only("disable", false, || panic!(), || panic!()),
                Err("terminal_required")
            );
            assert_eq!(
                local_only("disable", true, || Ok(false), || panic!()),
                Err("login_disabled_shutdown_unconfirmed")
            );
            assert_eq!(
                local_only("revoke", true, || panic!(), || Ok(())),
                Err("credential_removed_without_host_ack")
            );
            let mut removed = false;
            assert_eq!(
                local_only(
                    "prepare-uninstall",
                    true,
                    || Err("foreign"),
                    || {
                        removed = true;
                        Ok(())
                    }
                ),
                Err("foreign")
            );
            assert!(removed);
            assert_eq!(
                local_only("prepare-uninstall", true, || Ok(false), || Ok(())),
                Err("local_cleanup_only_shutdown_and_revocation_unconfirmed")
            );
            assert_eq!(
                local_only("revoke", true, || panic!(), || Err("vault_unavailable")),
                Err("vault_unavailable")
            );
        }
        assert_eq!(fs::read_to_string(&owner).unwrap(), "ORB-PAIR[owner:old]");
        fs::remove_file(owner).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn mixed_releases_roles_and_interrupted_packages_fail_closed() {
        let mut data = vec![0; 65534];
        data.extend_from_slice(format!("ORB-PAIR[owner:{CONTRACT}]").as_bytes());
        check_marker(data.as_slice(), "owner").unwrap();
        assert!(check_marker(data.as_slice(), "adapter").is_err());
        data.pop();
        assert!(check_marker(data.as_slice(), "owner").is_err());
        assert!(check_marker(&b"ORB-PAIR[owner:old]"[..], "owner").is_err());
    }

    #[test]
    fn staged_upgrade_checks_both_roles_before_any_side_effects() {
        let dir = env::temp_dir().join(format!("upgrade-{:032x}", rand::random::<u128>()));
        fs::create_dir(&dir).unwrap();
        let version = env!("CARGO_PKG_VERSION");
        let (prefix, patch) = version.rsplit_once('.').unwrap();
        let next = format!("{prefix}.{}", patch.parse::<u32>().unwrap() + 1);
        assert!(candidate(&dir, version).is_err());
        assert!(candidate(&dir, "../0").is_err());
        for (name, role) in [(OWNER, "owner"), (ADAPTER, "adapter")] {
            let path = dir.join(format!("{name}{}", env::consts::EXE_SUFFIX));
            fs::write(
                path,
                format!("ORB-PAIR[{role}:{}]", CONTRACT.replace(version, &next)),
            )
            .unwrap();
            if name == OWNER {
                assert!(candidate(&dir, &next).is_err());
            }
        }
        candidate(&dir, &next).unwrap();
        for name in [OWNER, ADAPTER] {
            fs::remove_file(dir.join(format!("{name}{}", env::consts::EXE_SUFFIX))).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn acknowledgement_alone_cannot_authorize_upgrade() {
        let root = env::temp_dir().join(format!("package-{:032x}", rand::random::<u128>()));
        fs::create_dir(&root).unwrap();
        let queue = root.join("unsent");
        fs::write(&queue, b"pending").unwrap();
        let lease = root.join("planner-owner.lock");
        let owner = File::create(&lease).unwrap();
        owner.try_lock().unwrap();
        assert_eq!(drain(&root, || Ok(()), 0).unwrap_err(), BUSY);
        let dir = root.join("owner-launch");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("health"), [23]).unwrap();
        assert_eq!(
            status(&root, true)["last_notification_observation"],
            "blocked"
        );
        assert_eq!(status(&root, true)["worker"], true);
        drop(
            drain(
                &root,
                || {
                    drop(owner);
                    Ok(())
                },
                1,
            )
            .unwrap(),
        );
        assert!(status(&root, false)["worker"].is_null());
        assert_eq!(fs::read(&queue).unwrap(), b"pending");
        fs::write(dir.join("ticket"), [0; 112]).unwrap();
        clear_runtime(&root).unwrap();
        clear_runtime(&root).unwrap();
        assert!(!dir.join("ticket").exists());
        assert!(!dir.join("health").exists());
        for p in [queue, lease] {
            fs::remove_file(p).unwrap();
        }
        fs::remove_dir(dir).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
