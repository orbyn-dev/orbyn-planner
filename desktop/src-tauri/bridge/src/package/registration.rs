use super::{Path, Result, login_arg};
const FAILED: &str = "login_registration_failed";
const CONFLICT: &str = "foreign_or_stale_registration";

#[derive(Clone, Copy)]
pub(super) enum Mode {
    Inspect,
    Enable,
    Disable,
}
trait Slot {
    fn read(&self) -> Result<Option<String>>;
    fn create(&self, value: &str) -> Result<()>;
    fn remove(&self) -> Result<()>;
}

// Only removal may cross releases. Compare the entire OS-specific entry,
// including path and protocol family. A version-like substring is insufficient.
fn same_installation(wanted: &str, value: &str) -> bool {
    let arg = login_arg();
    let Some((prefix, suffix)) = wanted.rsplit_once(&arg) else {
        return false;
    };
    let Some((family, _)) = arg.rsplit_once('/') else {
        return false;
    };
    let Some(version) = value
        .strip_prefix(prefix)
        .and_then(|s| s.strip_suffix(suffix))
        .and_then(|s| s.strip_prefix(family))
        .and_then(|s| s.strip_prefix('/'))
    else {
        return false;
    };
    super::parse(version).is_ok()
}

fn update(slot: &impl Slot, wanted: &str, mode: Mode) -> Result<bool> {
    let present = match slot.read()? {
        None => false,
        Some(value)
            if value == wanted
                || matches!(mode, Mode::Disable) && same_installation(wanted, &value) =>
        {
            true
        }
        Some(_) => return Err(CONFLICT),
    };
    match (mode, present) {
        (Mode::Enable, false) => slot.create(wanted)?,
        (Mode::Disable, true) => slot.remove()?,
        _ => return Ok(present),
    }
    if slot.read()?.as_deref() != (!present).then_some(wanted) {
        return Err(FAILED);
    }
    Ok(!present)
}

fn render(os: &str, exe: &str) -> Result<String> {
    if exe.is_empty() || exe.chars().any(char::is_control) {
        return Err(FAILED);
    }
    let arg = login_arg();
    match os {
        "windows" if !exe.contains('"') => {
            let command = format!("\"{exe}\" {arg}");
            if command.encode_utf16().count() >= 260 {
                return Err(FAILED);
            }
            Ok(command)
        }
        "macos" => {
            let escaped = exe
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;");
            Ok(format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>com.kinqsradio.orbyn.planner.owner</string>
<key>ProgramArguments</key><array><string>{escaped}</string><string>{arg}</string></array>
<key>RunAtLoad</key><true/>
</dict></plist>
"#
            ))
        }
        "linux" if !exe.contains(['"', '\\', '$', '%', '\x60']) => Ok(format!(
            "[Desktop Entry]\nType=Application\nName=Orbyn Planner\nExec=\"{exe}\" {arg}\nTerminal=false\n"
        )),
        _ => Err(FAILED),
    }
}

pub(super) fn system(owner: &Path, mode: Mode) -> Result<bool> {
    let exe = owner
        .to_str()
        .filter(|_| owner.is_absolute())
        .ok_or(FAILED)?;
    #[cfg(windows)]
    let slot = windows::Run;
    #[cfg(target_os = "macos")]
    let slot = FileSlot(
        dirs::home_dir()
            .ok_or(FAILED)?
            .join("Library/LaunchAgents/com.kinqsradio.orbyn.planner.owner.plist"),
    );
    #[cfg(target_os = "linux")]
    let slot = FileSlot(
        dirs::config_dir()
            .ok_or(FAILED)?
            .join("autostart/com.kinqsradio.orbyn.planner.owner.desktop"),
    );
    update(&slot, &render(std::env::consts::OS, exe)?, mode)
}

#[cfg(any(unix, test))]
struct FileSlot(std::path::PathBuf);
#[cfg(any(unix, test))]
impl Slot for FileSlot {
    fn read(&self) -> Result<Option<String>> {
        match self.0.symlink_metadata() {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Ok(m) if m.is_file() && m.len() < 16384 => std::fs::read_to_string(&self.0)
                .map(Some)
                .map_err(|_| FAILED),
            _ => Err(CONFLICT),
        }
    }
    fn create(&self, value: &str) -> Result<()> {
        use std::{fs, io::Write};
        let dir = self.0.parent().ok_or(FAILED)?;
        fs::create_dir_all(dir).map_err(|_| FAILED)?;
        let tmp = dir.join(format!(".planner-{:032x}", rand::random::<u128>()));
        let mut options = fs::OpenOptions::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(|_| FAILED)?;
        let result = file
            .write_all(value.as_bytes())
            .and_then(|_| file.sync_all())
            .and_then(|_| fs::hard_link(&tmp, &self.0));
        drop(file);
        fs::remove_file(tmp).map_err(|_| FAILED)?;
        result.map_err(|_| FAILED)
    }
    fn remove(&self) -> Result<()> {
        std::fs::remove_file(&self.0).map_err(|_| FAILED)
    }
}

#[cfg(windows)]
mod windows {
    use super::*;
    use windows_sys::{Win32::System::Registry::*, core::w};
    const KEY: *const u16 = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
    const NAME: *const u16 = w!("OrbynPlannerOwner");
    pub struct Run;
    impl Slot for Run {
        fn read(&self) -> Result<Option<String>> {
            let mut buf = [0u16; 512];
            let mut size = std::mem::size_of_val(&buf) as u32;
            // SAFETY: both names are terminated constants, size bounds the writable buffer in bytes.
            match unsafe {
                RegGetValueW(
                    HKEY_CURRENT_USER,
                    KEY,
                    NAME,
                    RRF_RT_REG_SZ,
                    std::ptr::null_mut(),
                    buf.as_mut_ptr().cast(),
                    &mut size,
                )
            } {
                2 => Ok(None),
                0 if size >= 2 && size.is_multiple_of(2) => {
                    String::from_utf16(&buf[..size as usize / 2 - 1])
                        .map(Some)
                        .map_err(|_| FAILED)
                }
                _ => Err(FAILED),
            }
        }
        fn create(&self, value: &str) -> Result<()> {
            let data: Vec<u16> = value.encode_utf16().chain([0]).collect();
            // SAFETY: data includes a terminator and remains live until the call returns.
            if unsafe {
                RegSetKeyValueW(
                    HKEY_CURRENT_USER,
                    KEY,
                    NAME,
                    REG_SZ,
                    data.as_ptr().cast(),
                    (data.len() * 2) as u32,
                )
            } == 0
            {
                Ok(())
            } else {
                Err(FAILED)
            }
        }
        fn remove(&self) -> Result<()> {
            // SAFETY: fixed subkey and named value only, never delete the Run key.
            if unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, KEY, NAME) } == 0 {
                Ok(())
            } else {
                Err(FAILED)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn interrupted_upgrade_disables_only_the_exact_same_installation() {
        let dir = std::env::temp_dir().join(format!("broken-{:032x}", rand::random::<u128>()));
        let slot = FileSlot(dir.join("synthetic-entry"));
        for os in ["linux", "windows", "macos"] {
            let expected = render(os, "/disposable/Planner").unwrap();
            let old = expected.replace(
                &login_arg(),
                &format!("{}/0.0.8", login_arg().rsplit_once('/').unwrap().0),
            );
            for foreign in [
                old.replace("disposable", "foreign"),
                format!("{old} --other"),
                old.replace("0.0.8", "bad"),
            ] {
                slot.create(&foreign).unwrap();
                assert_eq!(update(&slot, &expected, Mode::Disable), Err(CONFLICT));
                assert_eq!(slot.read().unwrap(), Some(foreign));
                slot.remove().unwrap();
            }
            slot.create(&old).unwrap();
            assert_eq!(update(&slot, &expected, Mode::Enable), Err(CONFLICT));
            assert_eq!(update(&slot, &expected, Mode::Inspect), Err(CONFLICT));
            assert_eq!(update(&slot, &expected, Mode::Disable), Ok(false));
            assert_eq!(slot.read().unwrap(), None);
        }
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn login_is_explicit_idempotent_and_never_removes_foreign_content() {
        let dir = std::env::temp_dir().join(format!("register-{:032x}", rand::random::<u128>()));
        let slot = FileSlot(dir.join("synthetic-entry"));
        for os in ["linux", "windows", "macos"] {
            let entry = render(os, "/test & space/Planner").unwrap();
            assert!(entry.contains(&login_arg()));
            assert!(!update(&slot, &entry, Mode::Inspect).unwrap());
            for _ in 0..2 {
                assert!(update(&slot, &entry, Mode::Enable).unwrap());
            }
            assert_eq!(
                update(&slot, "another version", Mode::Disable),
                Err(CONFLICT)
            );
            assert_eq!(
                update(&slot, "another version", Mode::Enable),
                Err(CONFLICT)
            );
            for _ in 0..2 {
                assert!(!update(&slot, &entry, Mode::Disable).unwrap());
            }
        }
        std::fs::remove_dir(dir).unwrap();
        assert!(render("linux", "/tmp/%U").is_err());
        assert!(render("macos", "/A&B").unwrap().contains("A&amp;B"));
        assert!(
            render("windows", "C:\\Program Files\\Planner.exe")
                .unwrap()
                .starts_with("\"C:\\Program Files\\Planner.exe\" ")
        );
    }
}
