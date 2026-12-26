//! libnotify's action-capable CLI waits for the server's reply. No shell,
//! task content or user-supplied command arguments.
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

pub struct Handle {
    child: Child,
    id: Option<u32>,
}
impl Drop for Handle {
    fn drop(&mut self) {
        if self.child.try_wait().ok().flatten().is_none() {
            let _ = self.child.kill();
            if let Some(id) = self.id {
                std::thread::spawn(move || {
                    let _ = Command::new("gdbus")
                        .args([
                            "call",
                            "--session",
                            "--timeout",
                            "2",
                            "--dest",
                            "org.freedesktop.Notifications",
                            "--object-path",
                            "/org/freedesktop/Notifications",
                            "--method",
                            "org.freedesktop.Notifications.CloseNotification",
                            &id.to_string(),
                        ])
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .status();
                });
            }
        }
        let _ = self.child.wait();
    }
}

pub fn permission(_: bool) -> &'static str {
    // Freedesktop exposes no universal per-app permission bit.
    if std::env::var_os("DBUS_SESSION_BUS_ADDRESS").is_some()
        && Command::new("notify-send")
            .arg("--help")
            .output()
            .is_ok_and(|out| {
                out.status.success() && String::from_utf8_lossy(&out.stdout).contains("--action")
            })
    {
        "granted"
    } else {
        "unsupported"
    }
}

pub fn show(ticket: &str) -> Result<Handle, &'static str> {
    let child = Command::new("notify-send")
        .args([
            "--app-name=Orbyn Planner",
            "--wait",
            "--print-id",
            "--expire-time=60000",
            "--action=snooze=Snooze 10 min",
            "--action=dismiss=Dismiss",
            "Orbyn Planner",
            "Task reminder",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "failed")?;
    let mut handle = Handle { child, id: None };
    let output = handle.child.stdout.take().ok_or("failed")?;
    let (tx, rx) = mpsc::sync_channel(1);
    let ticket = ticket.to_owned();
    std::thread::spawn(move || {
        let mut lines = BufReader::new(output).lines();
        let id = lines
            .next()
            .and_then(Result::ok)
            .and_then(|line| line.parse::<u32>().ok())
            .filter(|id| *id != 0);
        if tx.send(id).is_ok()
            && id.is_some()
            && let Some(Ok(name)) = lines.next()
        {
            super::action(&ticket, &name);
        }
    });
    handle.id = Some(
        rx.recv_timeout(Duration::from_secs(3))
            .map_err(|_| "uncertain")?
            .ok_or("failed")?,
    );
    Ok(handle)
}
