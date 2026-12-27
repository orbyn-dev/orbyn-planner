//! Only opaque, random tickets cross this boundary. The OS gets fixed text.
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::Notify;
mod queue;

#[cfg(windows)]
#[path = "reminders/windows.rs"]
mod platform;
#[cfg(target_os = "macos")]
#[path = "reminders/macos.rs"]
mod platform;
#[cfg(target_os = "linux")]
#[path = "reminders/linux.rs"]
mod platform;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Permission { ask: bool },
    Pull { healthy: bool },
    Reset,
    Show { ticket: String, epoch: String },
    Ack { ticket: String },
    Cancel { ticket: String },
}

fn allowed(label: &str, ready: bool, request: &Request) -> bool {
    match request {
        Request::Permission { .. } => ready && label == "main",
        _ => label == crate::owner::LABEL,
    }
}

fn valid(ticket: &str) -> bool {
    ticket.len() == 36
        && ticket.bytes().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            14 => byte == b'4',
            19 => matches!(byte, b'8' | b'9' | b'a' | b'b'),
            _ => byte.is_ascii_hexdigit(),
        })
}

struct Inbox {
    queue: Mutex<queue::Queue>,
    wake: Notify,
}

impl Inbox {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, queue::Queue>, ()> {
        self.queue.lock().map_err(|_| ())
    }
    fn peek(&self) -> Result<Option<Value>, ()> {
        self.lock()?.peek().map_err(|_| ())
    }
}

static ACTIONS: OnceLock<Inbox> = OnceLock::new();

fn action(ticket: &str, name: &str) {
    if let Some(inbox) = ACTIONS.get()
        && let Ok(mut queue) = inbox.lock()
    {
        // I/O failures keep the head in memory for retry on the next pull.
        let _ = queue.enqueue(ticket, name);
        inbox.wake.notify_one();
    }
}

type Active = HashMap<String, (Instant, platform::Handle)>;
pub struct Channel {
    active: Arc<Mutex<Active>>,
    pulse: Mutex<Option<Instant>>,
    observation: Arc<std::sync::atomic::AtomicU8>,
    root: std::path::PathBuf,
    pulling: tokio::sync::Mutex<()>,
}

impl Channel {
    pub fn new(root: std::path::PathBuf) -> Self {
        Self {
            active: Arc::default(),
            pulse: Mutex::default(),
            observation: Arc::default(),
            root,
            pulling: tokio::sync::Mutex::new(()),
        }
    }

    #[cfg(feature = "owner-package")]
    pub fn observation(&self) -> u8 {
        self.observation.load(std::sync::atomic::Ordering::Relaxed)
    }

    #[cfg(feature = "owner-package")]
    pub fn healthy(&self) -> bool {
        self.pulse
            .lock()
            .is_ok_and(|last| last.is_some_and(|at| at.elapsed() < Duration::from_secs(30)))
    }

    pub async fn handle(
        &self,
        label: &str,
        ready: bool,
        connector: bool,
        request: Request,
    ) -> Result<Value, ()> {
        if !allowed(label, ready, &request) {
            return Err(());
        }
        // Ordinary editors never open the durable action queue.
        if matches!(request, Request::Reset) && ACTIONS.get().is_none() {
            let queue = queue::Queue::open(&self.root).map_err(|_| ())?;
            ACTIONS
                .set(Inbox {
                    queue: Mutex::new(queue),
                    wake: Notify::new(),
                })
                .map_err(|_| ())?;
        }
        let inbox = ACTIONS.get().ok_or(())?;
        if let Request::Pull { healthy } = request {
            let _guard = self.pulling.try_lock().map_err(|_| ())?;
            *self.pulse.lock().map_err(|_| ())? = healthy.then(Instant::now);
            if !healthy {
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
            if matches!(inbox.peek(), Ok(None)) {
                let _ = tokio::time::timeout(Duration::from_secs(5), inbox.wake.notified()).await;
            }
            return match inbox.peek() {
                Ok(action) => Ok(action.unwrap_or(Value::Null)),
                Err(()) => {
                    *self.pulse.lock().map_err(|_| ())? = None;
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    Ok(Value::Null)
                }
            };
        }
        let worker = {
            let mut pulse = self.pulse.lock().map_err(|_| ())?;
            if matches!(request, Request::Reset) {
                *pulse = None;
            }
            pulse.is_some_and(|t| t.elapsed() < Duration::from_secs(30))
        };
        let active = self.active.clone();
        let observation = self.observation.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if let Request::Permission { ask } = request {
                let permission = platform::permission(ask);
                let value = match permission {
                    "granted" => 1,
                    "denied" => 2,
                    "unsupported" => 3,
                    _ => 0,
                };
                observation.store(value, std::sync::atomic::Ordering::Relaxed);
                return Ok(json!({"permission":permission,"worker":worker,"connector":connector}));
            }
            let mut handles = active.lock().map_err(|_| ())?;
            match request {
                Request::Reset => {
                    inbox.lock()?.reset();
                    handles.clear();
                    observation.store(0, std::sync::atomic::Ordering::Relaxed);
                }
                Request::Ack { ticket } if valid(&ticket) => {
                    inbox.lock()?.ack(&ticket).map_err(|_| ())?;
                }
                Request::Cancel { ticket } if valid(&ticket) => {
                    inbox.lock()?.cancel(&ticket);
                    handles.remove(&ticket);
                }
                Request::Show { ticket, epoch } if valid(&ticket) && valid(&epoch) => {
                    handles.retain(|id, (start, _)| {
                        if start.elapsed() < Duration::from_secs(86400) {
                            return true;
                        }
                        if let Ok(mut queue) = inbox.lock() {
                            queue.cancel(id);
                        }
                        false
                    });
                    if handles.contains_key(&ticket) || handles.len() >= 128 {
                        return Err(());
                    }
                    inbox.lock()?.arm(&ticket, &epoch)?;
                    match platform::show(&ticket) {
                        Ok(handle) => {
                            observation.store(4, std::sync::atomic::Ordering::Relaxed);
                            handles.insert(ticket, (Instant::now(), handle));
                            return Ok(json!("accepted"));
                        }
                        Err(status) => {
                            inbox.lock()?.cancel(&ticket);
                            let value = match status {
                                "blocked" => 2,
                                "failed" => 5,
                                _ => 6,
                            };
                            observation.store(value, std::sync::atomic::Ordering::Relaxed);
                            return Ok(json!(status));
                        }
                    }
                }
                _ => return Err(()),
            }
            Ok(Value::Null)
        })
        .await
        .map_err(|_| ())?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn owner_mailbox_redelivers_the_head_until_an_owner_acknowledges() {
        use crate::owner::LABEL;
        let root = std::env::temp_dir().join(format!("inbox-{:032x}", rand::random::<u128>()));
        std::fs::create_dir(&root).unwrap();
        let channel = Channel::new(root.clone());
        let owner = |request| channel.handle(LABEL, false, false, request);
        owner(Request::Reset).await.unwrap();
        let ticket = "b6435303-643e-4779-a209-990ae9915b4a";
        let epoch = "c6435303-643e-4779-a209-990ae9915b4b";
        // Inject only the reservation. Never call platform::show.
        ACTIONS
            .get()
            .unwrap()
            .lock()
            .unwrap()
            .arm(ticket, epoch)
            .unwrap();
        action(ticket, "snooze");
        action(ticket, "dismiss");
        let ack = || Request::Ack {
            ticket: ticket.into(),
        };
        assert!(owner(ack()).await.is_err());
        let pull = || Request::Pull { healthy: true };
        let head = owner(pull()).await.unwrap();
        assert_eq!(
            head,
            json!({"ticket":ticket, "epoch":epoch, "action":"snooze"})
        );
        assert!(channel.handle("main", true, false, ack()).await.is_err());
        owner(Request::Reset).await.unwrap();
        assert!(owner(ack()).await.is_err());
        assert_eq!(owner(pull()).await.unwrap(), head);
        owner(ack()).await.unwrap();
        assert!(owner(ack()).await.is_err());
        action(ticket, "dismiss");
        assert!(queue::Queue::open(&root).unwrap().peek().unwrap().is_none());
        std::fs::remove_dir(root.join("owner-launch")).unwrap();
        std::fs::remove_dir(root).unwrap();
    }

    #[test]
    fn only_an_attached_editor_can_request_permission_and_only_owner_can_submit() {
        let ticket = "b6435303-643e-4779-a209-990ae9915b4a";
        assert!(valid(ticket));
        assert!(!valid("task name"));
        assert!(!valid(&ticket.replace('-', "<")));
        let show = Request::Show {
            ticket: ticket.into(),
            epoch: ticket.into(),
        };
        assert!(!allowed("main", true, &show));
        assert!(allowed(crate::owner::LABEL, false, &show));
        let ask = Request::Permission { ask: true };
        assert!(!allowed("main", false, &ask));
        assert!(allowed("main", true, &ask));
        assert!(!allowed(crate::owner::LABEL, true, &ask));
        assert!(
            serde_json::from_value::<Request>(
                json!({"op":"show","ticket":ticket,"epoch":ticket,"text":"private"})
            )
            .is_err()
        );
    }
}
