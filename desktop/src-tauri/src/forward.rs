//! One-use per-process launch receiver. The adapter shares the client protocol.
pub use planner_bridge::launch::Action;
use planner_bridge::launch::{directory, read, write_new};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub struct Rendezvous {
    dir: PathBuf,
    tokens: [u8; 96],
}
impl Rendezvous {
    pub fn start(root: &Path) -> io::Result<Self> {
        let dir = directory(root)?;
        for name in ["ticket", "request"] {
            if let Err(e) = fs::remove_file(dir.join(name))
                && e.kind() != io::ErrorKind::NotFound
            {
                return Err(e);
            }
        }
        let mut service = Self {
            dir,
            tokens: [0; 96],
        };
        service.rotate([0; 16])?;
        Ok(service)
    }

    // Echo the accepted launcher's challenge in the next ticket. A competing
    // request or a newly started owner must never acknowledge this one.
    fn rotate(&mut self, challenge: [u8; 16]) -> io::Result<()> {
        rand::fill(&mut self.tokens[..]);
        let mut ticket = [0; 112];
        ticket[..96].copy_from_slice(&self.tokens);
        ticket[96..].copy_from_slice(&challenge);
        write_new(&self.dir.join("ticket"), &ticket)
    }

    pub fn forward(root: &Path, action: Action) -> io::Result<()> {
        planner_bridge::launch::forward(root, action)
    }

    #[cfg(feature = "owner-package")]
    pub fn health(&self, bits: u8) {
        let path = self.dir.join("health");
        let _ = fs::remove_file(&path);
        let _ = write_new(&path, &[bits]);
    }

    pub fn poll(&mut self) -> io::Result<Option<Action>> {
        let path = self.dir.join("request");
        let proof = match read::<48>(&path) {
            Ok(v) => v,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => {
                fs::remove_file(path)?;
                return Ok(None);
            }
        };
        fs::remove_file(path)?;
        let action = if proof[..32] == self.tokens[..32] {
            Action::Show
        } else if proof[..32] == self.tokens[32..64] {
            Action::Disable
        } else if proof[..32] == self.tokens[64..] {
            Action::Account
        } else {
            return Ok(None);
        };
        fs::remove_file(self.dir.join("ticket"))?;
        let mut challenge = [0; 16];
        challenge.copy_from_slice(&proof[32..]);
        self.rotate(challenge)?;
        Ok(Some(action))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_use_user_launch_and_disable() {
        use crate::owner::Mode;
        // This child takes the same contention and forwarding path as a second launch.
        if let Some(root) = std::env::var_os("PLANNER_TEST_FORWARD_ROOT") {
            let root = Path::new(&root);
            assert_eq!(
                Mode::Editor.acquire(root).unwrap_err().kind(),
                io::ErrorKind::WouldBlock
            );
            let action = if std::env::var_os("PLANNER_TEST_ACCOUNT").is_some() {
                Action::Account
            } else if std::env::var_os("PLANNER_TEST_DISABLE").is_some() {
                Action::Disable
            } else {
                Action::Show
            };
            Rendezvous::forward(root, action).unwrap();
            return;
        }
        let dir = std::env::temp_dir().join(format!("launch-{:032x}", rand::random::<u128>()));
        fs::create_dir(&dir).unwrap();
        let lease = Mode::Persistent.acquire(&dir).unwrap();
        let mut service = Rendezvous::start(&dir).unwrap();
        let request = service.dir.join("request");
        let stale = service.tokens;
        write_new(&request, &[0; 48]).unwrap();
        assert!(Rendezvous::forward(&dir, Action::Show).is_err());
        assert_eq!(service.poll().unwrap(), None);
        for action in [Action::Show, Action::Account, Action::Disable] {
            let mut launch = std::process::Command::new(std::env::current_exe().unwrap());
            launch
                .arg("--exact")
                .arg("forward::tests::one_use_user_launch_and_disable")
                .env("PLANNER_TEST_FORWARD_ROOT", &dir)
                .env_remove("PLANNER_TEST_DISABLE")
                .env_remove("PLANNER_TEST_ACCOUNT");
            if action == Action::Account {
                launch.env("PLANNER_TEST_ACCOUNT", "1");
            }
            if action == Action::Disable {
                launch.env("PLANNER_TEST_DISABLE", "1");
            }
            let mut child = launch.spawn().unwrap();
            let mut got = None;
            for _ in 0..500 {
                std::thread::sleep(std::time::Duration::from_millis(10));
                got = service.poll().unwrap();
                if got.is_some() {
                    break;
                }
            }
            assert_eq!(got, Some(action));
            assert!(child.wait().unwrap().success());
        }
        let mut replay = [0; 48];
        replay[..32].copy_from_slice(&stale[..32]);
        write_new(&request, &replay).unwrap();
        assert_eq!(service.poll().unwrap(), None);
        fs::remove_file(service.dir.join("ticket")).unwrap();
        fs::remove_dir(&service.dir).unwrap();
        drop(lease);
        fs::remove_file(dir.join("planner-owner.lock")).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
