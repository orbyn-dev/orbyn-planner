//! A child process spoken to one line at a time. It can never hang the check:
//! diagnostics are drained as they arrive and every wait has a deadline.
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Child, ChildStdin, Command, ExitStatus, Stdio},
    sync::mpsc::{Receiver, channel},
    thread::JoinHandle,
    time::{Duration, Instant},
};

const KEPT_DIAGNOSTICS: u64 = 64 * 1024;

pub struct Lines {
    child: Child,
    stdin: Option<ChildStdin>,
    replies: Receiver<String>,
    errors: Option<JoinHandle<Vec<u8>>>,
    limit: Duration,
}

impl Lines {
    pub fn spawn(command: &mut Command, limit: Duration) -> std::io::Result<Self> {
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let (send, replies) = channel();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        std::thread::spawn(move || {
            for line in stdout.lines() {
                let Ok(line) = line else { break };
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        let mut stderr = child.stderr.take().unwrap();
        let errors = std::thread::spawn(move || {
            let mut kept = Vec::new();
            let _ = stderr
                .by_ref()
                .take(KEPT_DIAGNOSTICS)
                .read_to_end(&mut kept);
            let _ = std::io::copy(&mut stderr, &mut std::io::sink());
            kept
        });
        Ok(Self {
            stdin: child.stdin.take(),
            child,
            replies,
            errors: Some(errors),
            limit,
        })
    }

    pub fn send(&mut self, line: &str) {
        writeln!(self.stdin.as_mut().unwrap(), "{line}").unwrap();
    }

    pub fn reply(&mut self) -> String {
        self.replies
            .recv_timeout(self.limit)
            .unwrap_or_else(|e| panic!("the child did not reply: {e}"))
    }

    /// Closes the input and waits for the child to leave on its own.
    pub fn finish(mut self) -> (ExitStatus, Vec<u8>) {
        drop(self.stdin.take());
        let end = Instant::now() + self.limit;
        loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                return (status, self.errors.take().unwrap().join().unwrap());
            }
            assert!(Instant::now() < end, "the child did not exit");
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

impl Drop for Lines {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The test binary plays the child: this runs only when a test below starts it.
    #[test]
    #[ignore = "started by the tests below"]
    fn fixture() {
        let mut line = String::new();
        std::io::stdin().read_line(&mut line).unwrap();
        if std::env::var("CHILD_FIXTURE").as_deref() == Ok("noisy") {
            let text = vec![b'x'; 4 * 1024 * 1024];
            std::io::stderr().write_all(&text).unwrap();
            println!("\nreply {}", line.trim());
        } else {
            std::thread::sleep(Duration::from_secs(60));
        }
    }

    fn start(kind: &str, limit: Duration) -> Lines {
        let mut command = Command::new(std::env::current_exe().unwrap());
        command
            .args(["--ignored", "--nocapture", "--test-threads=1", "fixture"])
            .env("CHILD_FIXTURE", kind);
        Lines::spawn(&mut command, limit).unwrap()
    }

    #[test]
    fn megabytes_of_diagnostics_do_not_block_a_reply() {
        let mut child = start("noisy", Duration::from_secs(20));
        child.send("one");
        while child.reply() != "reply one" {}
        let (status, errors) = child.finish();
        assert!(status.success());
        assert_eq!(errors.len() as u64, KEPT_DIAGNOSTICS);
    }

    #[test]
    fn a_silent_child_is_stopped_at_the_deadline() {
        let began = Instant::now();
        let silent = std::panic::catch_unwind(|| {
            let mut child = start("silent", Duration::from_secs(1));
            child.send("one");
            loop {
                child.reply();
            }
        });
        assert!(silent.is_err());
        assert!(began.elapsed() < Duration::from_secs(20));
    }
}
