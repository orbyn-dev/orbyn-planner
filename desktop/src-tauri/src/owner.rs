//! Process lifetime and mailbox routing. A stale heartbeat terminates the process.
//! It never transfers an open database to a second webview.
use std::fs::{File, OpenOptions};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const LABEL: &str = "planner-owner";
const START: Duration = Duration::from_secs(60);
const SILENCE: Duration = Duration::from_secs(25);

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Editor,
    Persistent,
}

impl Mode {
    pub fn select(requested: bool, enabled: bool) -> Result<Self, &'static str> {
        match (requested, enabled) {
            (false, _) => Ok(Self::Editor),
            (true, true) => Ok(Self::Persistent),
            (true, false) => Err("This build has no owner runtime"),
        }
    }

    pub fn accepts(self, label: &str) -> bool {
        match self {
            Self::Editor => label == "main",
            Self::Persistent => label == LABEL,
        }
    }

    // Retain the file descriptor until process exit. Never unlink a live lock file.
    // Ordinary editors can still coexist, but none may coexist with a background owner.
    pub fn acquire(self, directory: &Path) -> std::io::Result<File> {
        std::fs::create_dir_all(directory)?;
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(directory.join("planner-owner.lock"))?;
        match self {
            Self::Persistent => file.try_lock()?,
            Self::Editor => file.try_lock_shared()?,
        }
        Ok(file)
    }
}

pub struct Watch {
    started: Instant,
    last: Mutex<Option<Instant>>,
    supervised: Mutex<Option<Instant>>,
}
impl Watch {
    pub fn new(started: Instant) -> Self {
        Self {
            started,
            last: Mutex::new(None),
            supervised: Mutex::new(None),
        }
    }

    pub fn expired(&self, now: Instant) -> bool {
        let Ok(last) = self.last.lock() else {
            return true;
        };
        last.map_or(now.duration_since(self.started) >= START, |t| {
            now.saturating_duration_since(t) >= SILENCE
        })
    }

    // A suspended supervisor cannot poll. Give a previously live owner one
    // normal watchdog interval to contact us after the process resumes.
    pub fn supervise(&self, now: Instant) {
        if let Ok(mut previous) = self.supervised.lock()
            && let Some(before) = previous.replace(now)
        {
            self.resume(before, now);
        }
    }

    // On resume IPC can run before the first supervisor tick.
    pub fn before_ipc(&self, now: Instant) {
        if let Ok(mut previous) = self.supervised.lock()
            && let Some(before) = *previous
            && now.saturating_duration_since(before) > Duration::from_secs(5)
        {
            self.resume(before, now);
            *previous = Some(now);
        }
    }

    fn resume(&self, previous: Instant, now: Instant) {
        if now.saturating_duration_since(previous) > Duration::from_secs(5)
            && let Ok(mut last) = self.last.lock()
            && last.is_some_and(|t| previous.saturating_duration_since(t) < SILENCE)
        {
            *last = Some(now);
        }
    }

    pub fn active(&self, now: Instant) -> bool {
        !self.expired(now) && self.last.lock().is_ok_and(|last| last.is_some())
    }

    // Only a versioned, once-per-process handshake starts the polling loop.
    pub fn contact(&self, now: Instant, begin: Option<u8>) -> Result<(), ()> {
        if self.expired(now) {
            return Err(());
        }
        let mut last = self.last.lock().map_err(|_| ())?;
        match (*last, begin) {
            (None, Some(1)) | (Some(_), None) => {
                *last = Some(now);
                Ok(())
            }
            _ => Err(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wake_grace_requires_a_previously_live_owner() {
        let now = Instant::now();
        let wake = now + Duration::from_secs(3600);
        let watch = Watch::new(now);
        watch.contact(now, Some(1)).unwrap();
        watch.supervise(now);
        watch.before_ipc(wake);
        watch.supervise(wake);
        assert!(watch.active(wake));
        assert!(watch.expired(wake + SILENCE));
        watch.resume(wake + SILENCE, wake + SILENCE * 3);
        assert!(watch.expired(wake + SILENCE * 3));
    }

    #[test]
    fn competing_process() {
        if let Some(dir) = std::env::var_os("PLANNER_TEST_LOCK_ROOT") {
            let path = Path::new(&dir);
            if std::env::var_os("PLANNER_TEST_ABRUPT").is_some() {
                let _lease = Mode::Persistent.acquire(path).unwrap();
                // Exit without running destructors or cleaning up the file.
                std::process::exit(42);
            }
            assert!(Mode::Persistent.acquire(path).is_err());
            assert_eq!(
                Mode::Editor.acquire(path).unwrap_err().kind(),
                std::io::ErrorKind::WouldBlock
            );
        }
    }

    #[test]
    fn one_writer_across_processes_and_recovery() {
        let dir = std::env::temp_dir().join(format!("planner-owner-test-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let editor = Mode::Editor.acquire(&dir).unwrap();
        assert!(Mode::Persistent.acquire(&dir).is_err());
        drop(editor);
        let owner = Mode::Persistent.acquire(&dir).unwrap();
        assert!(
            std::process::Command::new(std::env::current_exe().unwrap())
                .arg("competing_process")
                .env("PLANNER_TEST_LOCK_ROOT", &dir)
                .status()
                .unwrap()
                .success()
        );
        drop(owner);
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .arg("competing_process")
            .env("PLANNER_TEST_LOCK_ROOT", &dir)
            .env("PLANNER_TEST_ABRUPT", "1")
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(42));
        drop(Mode::Persistent.acquire(&dir).unwrap());
        std::fs::remove_file(dir.join("planner-owner.lock")).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn gate_label_and_heartbeat_are_fail_closed() {
        assert!(Mode::select(true, false).is_err());
        assert!(Mode::select(false, true).unwrap().accepts("main"));
        let mode = Mode::select(true, true).unwrap();
        assert!(mode.accepts(LABEL));
        assert!(!mode.accepts("main"));
        assert!(!Mode::Editor.accepts(LABEL));
        let now = Instant::now();
        let watch = Watch::new(now);
        assert!(watch.contact(now, None).is_err());
        assert!(watch.contact(now, Some(2)).is_err());
        watch.contact(now, Some(1)).unwrap();
        assert!(watch.contact(now, Some(1)).is_err());
        watch.contact(now + Duration::from_secs(10), None).unwrap();
        assert!(watch.active(now + SILENCE));
        assert!(!watch.active(now + SILENCE + Duration::from_secs(10)));
        let service = Watch::new(now);
        service.contact(now, Some(1)).unwrap();
        for i in 1..=720 {
            service
                .contact(now + Duration::from_secs(i * 10), None)
                .unwrap();
        }
        assert!(
            watch
                .contact(now + Duration::from_secs(10) + SILENCE, None)
                .is_err()
        );
        assert!(Watch::new(now).expired(now + START));
    }
}
