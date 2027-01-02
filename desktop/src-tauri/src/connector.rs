//! A local single-consumer mailbox. No credential, socket or filesystem command is exposed.
use crate::owner::{Mode, Watch};
use planner_bridge::Job;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Instant;
use tokio::sync::{Mutex, mpsc, oneshot};

pub struct Mailbox {
    mode: Mode,
    login: bool,
    pub stopping: AtomicBool,
    pub watch: Watch,
    pub editor: crate::editor::Channel,
    reminders: crate::reminders::Channel,
    connector: mpsc::WeakSender<Job>,
    jobs: Mutex<mpsc::Receiver<Job>>,
    pending: Mutex<HashMap<u64, oneshot::Sender<Value>>>,
    next: AtomicU64,
}

#[cfg(feature = "owner-package")]
impl Mailbox {
    pub fn health(&self) -> u8 {
        u8::from(self.editor.ready.load(Ordering::Acquire))
            | (u8::from(self.connector.upgrade().is_some()) << 1)
            | (u8::from(self.reminders.healthy()) << 2)
            | (self.reminders.observation() << 3)
    }
}

pub fn start(mode: Mode, login: bool, root: std::path::PathBuf) -> Mailbox {
    let (tx, rx) = mpsc::channel(16);
    let connector = tx.downgrade();
    tauri::async_runtime::spawn(async move {
        let _ = planner_bridge::listen(tx).await;
    });
    Mailbox {
        mode,
        login,
        stopping: AtomicBool::new(false),
        watch: Watch::new(Instant::now()),
        editor: crate::editor::Channel::new(),
        reminders: crate::reminders::Channel::new(root),
        connector,
        jobs: Mutex::new(rx),
        pending: Mutex::new(HashMap::new()),
        next: AtomicU64::new(1),
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Message {
    Reminders { request: crate::reminders::Request },
    Editor { request: crate::editor::Request },
    Begin { version: u8 },
    Account { visible: Option<bool> },
    Stop,
    Next,
    Live { id: u64 },
    Finish { id: u64, result: Value },
}

#[tauri::command]
pub async fn planner_bridge(
    window: tauri::WebviewWindow,
    mailbox: tauri::State<'_, Mailbox>,
    message: Message,
) -> Result<Value, ()> {
    mailbox.watch.before_ipc(Instant::now());
    if let Message::Reminders { request } = message {
        if mailbox.mode != Mode::Persistent || !mailbox.watch.active(Instant::now()) {
            return Err(());
        }
        return mailbox
            .reminders
            .handle(
                window.label(),
                mailbox.editor.ready.load(Ordering::Acquire),
                mailbox.connector.upgrade().is_some(),
                request,
            )
            .await;
    }
    if let Message::Editor { request } = message {
        if mailbox.mode == Mode::Editor
            && window.label() == "main"
            && matches!(request, crate::editor::Request::Open { version: 1 })
        {
            return Ok(Value::Null);
        }
        if mailbox.mode != Mode::Persistent || !mailbox.watch.active(Instant::now()) {
            return Err(());
        }
        let owner = match window.label() {
            crate::owner::LABEL => true,
            "main" => false,
            _ => return Err(()),
        };
        return mailbox.editor.handle(owner, request).await;
    }
    if !mailbox.mode.accepts(window.label()) {
        return Err(());
    }
    if mailbox.mode == Mode::Persistent {
        if let Message::Account { visible } = message {
            if mailbox.editor.ready.load(Ordering::Acquire) || !mailbox.watch.active(Instant::now())
            {
                return Err(());
            }
            match visible {
                Some(true) => {
                    window.set_skip_taskbar(false).map_err(|_| ())?;
                    window.show().map_err(|_| ())?;
                    window.set_focus().map_err(|_| ())?;
                    mailbox.editor.prompted.store(true, Ordering::Release);
                }
                Some(false) => {
                    window.hide().map_err(|_| ())?;
                    window.set_skip_taskbar(true).map_err(|_| ())?;
                }
                None => {}
            }
            return Ok(json!(window.is_visible().map_err(|_| ())?));
        }
        if matches!(message, Message::Stop) {
            use tauri::Manager;
            window.app_handle().exit(0);
            return Ok(Value::Null);
        }
        let version = match &message {
            Message::Begin { version } => Some(*version),
            _ => None,
        };
        // Live is a cancellation poll. A ticking timer does not prove the writer is moving.
        if matches!(message, Message::Live { .. }) {
            if !mailbox.watch.active(Instant::now()) {
                return Err(());
            }
        } else {
            mailbox.watch.contact(Instant::now(), version)?;
        }
        if version.is_some() {
            return Ok(
                json!({"version":1,"login":mailbox.login,"reminders":true,"account":mailbox.editor.account.swap(false, Ordering::AcqRel)}),
            );
        }
    }
    match message {
        Message::Account { .. }
        | Message::Reminders { .. }
        | Message::Editor { .. }
        | Message::Begin { .. }
        | Message::Stop => Err(()),
        Message::Next => {
            if mailbox.stopping.load(Ordering::Acquire) {
                return Ok(json!({"shutdown":true}));
            }
            let mut jobs = mailbox.jobs.lock().await;
            let Ok(job) =
                tokio::time::timeout(std::time::Duration::from_secs(5), jobs.recv()).await
            else {
                return Ok(Value::Null);
            };
            let Some(job) = job else {
                // Losing the optional connector must not take down the local owner.
                if mailbox.mode != Mode::Persistent {
                    return Err(());
                }
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                return Ok(Value::Null);
            };
            if job.reply.is_closed() {
                return Ok(Value::Null);
            }
            let id = mailbox.next.fetch_add(1, Ordering::Relaxed);
            let mut pending = mailbox.pending.lock().await;
            pending.retain(|_, reply| !reply.is_closed());
            pending.insert(id, job.reply);
            Ok(json!({"id":id, "call":job.call}))
        }
        Message::Live { id } => Ok(json!(
            mailbox
                .pending
                .lock()
                .await
                .get(&id)
                .is_some_and(|reply| !reply.is_closed())
        )),
        Message::Finish { id, result } => {
            if let Some(reply) = mailbox.pending.lock().await.remove(&id) {
                let _ = reply.send(result);
            }
            Ok(Value::Null)
        }
    }
}
