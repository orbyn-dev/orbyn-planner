//! A ticket reserves one slot before submission. The first callback wins.
//! Only opaque delivery identifiers and a fixed action are persisted, never
//! task, account or credential data. The exclusive owner holds the app lease.
use super::valid;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    fs, io,
    path::{Path, PathBuf},
};

const LIMIT: usize = 128;
const PREFIX: &str = "action-v1_";

#[derive(Debug)]
struct Entry {
    ticket: String,
    epoch: String,
    action: String,
}

impl Entry {
    fn parse(name: &str) -> Option<Self> {
        let mut fields = name.strip_prefix(PREFIX)?.split('_');
        let (ticket, epoch, action) = (fields.next()?, fields.next()?, fields.next()?);
        if fields.next().is_some()
            || !valid(ticket)
            || !valid(epoch)
            || !matches!(action, "snooze" | "dismiss" | "failed")
        {
            return None;
        }
        Some(Self {
            ticket: ticket.into(),
            epoch: epoch.into(),
            action: action.into(),
        })
    }

    fn path(&self, dir: &Path) -> PathBuf {
        dir.join(format!(
            "{PREFIX}{}_{}_{}",
            self.ticket, self.epoch, self.action
        ))
    }

    // Atomic publication by exclusive creation of a zero-length marker.
    fn persist(&self, dir: &Path) -> io::Result<()> {
        let path = self.path(dir);
        let mut options = fs::OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(&path) {
            Ok(file) => file.sync_all()?,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => check(&path)?,
            Err(e) => return Err(e),
        }
        sync_dir(dir)
    }
}

fn check(path: &Path) -> io::Result<()> {
    let info = path.symlink_metadata()?;
    if !info.is_file() || info.len() != 0 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(())
}

fn sync_dir(_dir: &Path) -> io::Result<()> {
    #[cfg(unix)]
    fs::File::open(_dir)?.sync_all()?;
    Ok(())
}

pub(super) struct Queue {
    root: PathBuf,
    armed: HashMap<String, String>,
    pending: VecDeque<Entry>,
    offered: bool,
}

impl Queue {
    pub fn open(root: &Path) -> io::Result<Self> {
        let dir = planner_bridge::launch::directory(root)?;
        let mut pending = VecDeque::new();
        for item in fs::read_dir(&dir)? {
            let item = item?;
            let Some(entry) = item.file_name().to_str().and_then(Entry::parse) else {
                continue;
            };
            check(&item.path())?;
            if pending.len() >= LIMIT || pending.iter().any(|e: &Entry| e.ticket == entry.ticket) {
                return Err(io::ErrorKind::InvalidData.into());
            }
            pending.push_back(entry);
        }
        Ok(Self {
            root: root.into(),
            armed: HashMap::new(),
            pending,
            offered: false,
        })
    }

    pub fn reset(&mut self) {
        self.armed.clear();
        self.offered = false;
    }

    pub fn full(&self) -> bool {
        self.armed.len() + self.pending.len() >= LIMIT
    }

    pub fn arm(&mut self, ticket: &str, epoch: &str) -> Result<(), ()> {
        if !valid(ticket)
            || !valid(epoch)
            || self.full()
            || self.armed.contains_key(ticket)
            || self.pending.iter().any(|e| e.ticket == ticket)
        {
            return Err(());
        }
        self.armed.insert(ticket.into(), epoch.into());
        Ok(())
    }

    pub fn cancel(&mut self, ticket: &str) {
        self.armed.remove(ticket);
    }

    pub fn enqueue(&mut self, ticket: &str, action: &str) -> io::Result<()> {
        if !matches!(action, "snooze" | "dismiss" | "failed") {
            return Ok(());
        }
        if let Some(epoch) = self.armed.remove(ticket) {
            let entry = Entry {
                ticket: ticket.into(),
                epoch,
                action: action.into(),
            };
            // Keep a RAM copy even on I/O failure. A later pull retries publication.
            self.pending.push_back(entry);
            let dir = planner_bridge::launch::directory(&self.root)?;
            self.pending.back().unwrap().persist(&dir)?;
        }
        Ok(())
    }

    pub fn peek(&mut self) -> io::Result<Option<Value>> {
        let Some(e) = self.pending.front() else {
            return Ok(None);
        };
        e.persist(&planner_bridge::launch::directory(&self.root)?)?;
        self.offered = true;
        Ok(Some(
            json!({"ticket":e.ticket, "action":e.action, "epoch":e.epoch}),
        ))
    }

    pub fn ack(&mut self, ticket: &str) -> io::Result<()> {
        let Some(e) = self
            .pending
            .front()
            .filter(|e| self.offered && e.ticket == ticket)
        else {
            return Err(io::ErrorKind::InvalidInput.into());
        };
        let dir = planner_bridge::launch::directory(&self.root)?;
        let path = e.path(&dir);
        check(&path)?;
        fs::remove_file(path)?;
        sync_dir(&dir)?;
        self.offered = false;
        self.pending.pop_front();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const EPOCH: &str = "b6435303-643e-4779-a209-990ae9915b4a";
    fn ticket(i: usize) -> String {
        format!("00000000-0000-4000-8000-{i:012x}")
    }

    #[test]
    fn reservation_retry_restart_ack_and_stale_callbacks() {
        let root = std::env::temp_dir().join(format!("queue-{:032x}", rand::random::<u128>()));
        fs::create_dir(&root).unwrap();
        let mut q = Queue::open(&root).unwrap();
        for i in 0..LIMIT {
            q.arm(&ticket(i), EPOCH).unwrap();
        }
        assert!(q.arm(&ticket(LIMIT), EPOCH).is_err());
        q.enqueue(&ticket(0), "snooze").unwrap();
        q.enqueue(&ticket(0), "dismiss").unwrap();
        assert!(q.arm(&ticket(LIMIT), EPOCH).is_err());
        q.cancel(&ticket(0));
        q.cancel(&ticket(1));
        q.enqueue(&ticket(1), "dismiss").unwrap();
        let head = q.peek().unwrap().unwrap();
        assert_eq!(head["action"], "snooze");
        assert_eq!(head["epoch"], EPOCH);
        assert_eq!(q.peek().unwrap().unwrap(), head);
        q.reset();
        q.enqueue(&ticket(2), "dismiss").unwrap();
        assert!(q.ack(&ticket(0)).is_err());
        drop(q);
        let mut q = Queue::open(&root).unwrap();
        assert_eq!(q.peek().unwrap().unwrap(), head);
        assert!(q.ack(&ticket(1)).is_err());
        q.arm(&ticket(3), EPOCH).unwrap();
        q.enqueue(&ticket(3), "dismiss").unwrap();
        q.ack(&ticket(0)).unwrap();
        assert!(q.ack(&ticket(0)).is_err());
        assert_eq!(q.peek().unwrap().unwrap()["action"], "dismiss");
        q.ack(&ticket(3)).unwrap();
        assert!(Queue::open(&root).unwrap().peek().unwrap().is_none());
        fs::remove_dir(root.join("owner-launch")).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
