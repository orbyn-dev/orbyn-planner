//! Private, label-routed editor channel. No sockets, event broadcasts or caller-provided endpoints.
use crate::forward::Action;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::{
    Mutex,
    atomic::{AtomicBool, AtomicU64, Ordering},
};
use tokio::sync::{mpsc, oneshot};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Ready { binding: Value },
    Next,
    Live { id: u64 },
    Finish { id: u64, result: Value },
    Open { version: u8 },
    Call { session: String, body: Value },
    Manage { session: String },
    Closing { session: String },
    Release { session: String },
    AbortOpen { session: String },
}

type Reply = oneshot::Sender<Value>;
struct Job {
    session: String,
    body: Value,
    reply: Reply,
}
#[derive(Default)]
struct State {
    binding: Option<Value>,
    session: Option<String>,
    pending: Option<(u64, Reply)>,
}

pub struct Channel {
    state: Mutex<State>,
    send: mpsc::Sender<Job>,
    recv: tokio::sync::Mutex<mpsc::Receiver<Job>>,
    next: AtomicU64,
    pub closing: AtomicBool,
    pub released: AtomicBool,
    pub ready: AtomicBool,
    pub reopen: AtomicBool,
    pub account: AtomicBool,
    pub prompted: AtomicBool,
    manage: AtomicBool,
}

fn valid_account(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            14 => matches!(b, b'1'..=b'8'),
            19 => matches!(b.to_ascii_lowercase(), b'8' | b'9' | b'a' | b'b'),
            _ => b.is_ascii_hexdigit(),
        })
}

impl Channel {
    pub fn new() -> Self {
        let (send, recv) = mpsc::channel(8);
        Self {
            state: Mutex::default(),
            send,
            recv: tokio::sync::Mutex::new(recv),
            next: AtomicU64::new(1),
            closing: AtomicBool::new(false),
            released: AtomicBool::new(false),
            ready: AtomicBool::new(false),
            reopen: AtomicBool::new(false),
            account: AtomicBool::new(false),
            prompted: AtomicBool::new(false),
            manage: AtomicBool::new(false),
        }
    }
    pub fn invalidate(&self) {
        if let Ok(mut s) = self.state.lock() {
            s.session = None;
            s.pending = None;
        }
        self.closing.store(false, Ordering::Release);
        self.released.store(false, Ordering::Release);
    }
    pub async fn handle(&self, owner: bool, req: Request) -> Result<Value, ()> {
        use Request::*;
        let state = || self.state.lock().map_err(|_| ());
        match (owner, req) {
            (true, Ready { binding })
                if binding["version"] == 1
                    && binding["profile"]
                        .as_str()
                        .is_some_and(|p| p == "device" || valid_account(p))
                    && ["generation", "epoch"]
                        .iter()
                        .all(|key| binding[*key].as_str().is_some_and(|v| !v.is_empty())) =>
            {
                let mut s = state()?;
                if s.binding.is_some() || binding.to_string().len() > 512 {
                    return Err(());
                }
                s.binding = Some(binding);
                self.ready.store(true, Ordering::Release);
                Ok(Value::Null)
            }
            (true, Next) => {
                let mut rx = self.recv.try_lock().map_err(|_| ())?;
                if self.account.swap(false, Ordering::AcqRel) {
                    state()?.binding = None;
                    return Ok(json!({"account":true}));
                }
                let Ok(Some(job)) =
                    tokio::time::timeout(std::time::Duration::from_secs(3), rx.recv()).await
                else {
                    return Ok(Value::Null);
                };
                let mut s = state()?;
                if s.session.as_ref() != Some(&job.session) || job.reply.is_closed() {
                    return Ok(Value::Null);
                }
                let id = self.next.fetch_add(1, Ordering::Relaxed);
                s.pending = Some((id, job.reply));
                Ok(json!({"id":id,"binding":s.binding,"body":job.body,"session":job.session}))
            }
            (true, Live { id }) => Ok(json!(
                state()?
                    .pending
                    .as_ref()
                    .is_some_and(|(key, tx)| *key == id && !tx.is_closed())
            )),
            (true, Finish { id, result }) => {
                let mut s = state()?;
                if s.pending.as_ref().is_some_and(|(key, _)| *key == id)
                    && let Some((_, tx)) = s.pending.take()
                    && result.to_string().len() <= 1024 * 1024
                {
                    let _ = tx.send(result);
                }
                Ok(Value::Null)
            }
            (false, Open { version: 1 })
                if self.ready.load(Ordering::Acquire) && !self.closing.load(Ordering::Acquire) =>
            {
                let mut s = state()?;
                s.session = Some(format!("{:032x}", rand::random::<u128>()));
                s.pending = None;
                Ok(json!({"binding":s.binding,"session":s.session}))
            }
            (false, Call { session, body }) => {
                if state()?.session.as_ref() != Some(&session)
                    || body.to_string().len() > 1024 * 1024
                {
                    return Err(());
                }
                let (reply, rx) = oneshot::channel();
                self.send
                    .try_send(Job {
                        session: session.clone(),
                        body,
                        reply,
                    })
                    .map_err(|_| ())?;
                let result = tokio::time::timeout(std::time::Duration::from_secs(20), rx)
                    .await
                    .map_err(|_| ())?
                    .map_err(|_| ())?;
                if state()?.session.as_ref() != Some(&session) {
                    return Err(());
                }
                Ok(result)
            }
            (false, Manage { session }) if state()?.session.as_ref() == Some(&session) => {
                self.manage.store(true, Ordering::Release);
                Ok(Value::Null)
            }
            (false, Closing { session }) if state()?.session.as_ref() == Some(&session) => {
                Ok(json!(self.closing.load(Ordering::Acquire)))
            }
            (false, AbortOpen { session }) => {
                let mut s = state()?;
                if s.session.as_ref() != Some(&session) {
                    return Err(());
                }
                s.session = None;
                s.pending = None;
                self.closing.store(true, Ordering::Release);
                self.released.store(true, Ordering::Release);
                Ok(Value::Null)
            }
            (false, Release { session }) if self.closing.load(Ordering::Acquire) => {
                let mut s = state()?;
                if s.session.as_ref() != Some(&session) {
                    return Err(());
                }
                s.session = None;
                s.pending = None;
                self.released.store(true, Ordering::Release);
                Ok(Value::Null)
            }
            _ => Err(()),
        }
    }
}

#[derive(PartialEq, Debug)]
pub enum Step {
    Wait,
    Open,
    Destroy,
    Exit,
}

pub struct Lifecycle {
    opening: bool,
    disabling: bool,
    destroying: bool,
    managing: bool,
    attached: bool,
}

impl Lifecycle {
    pub fn new() -> Self {
        Self {
            opening: true,
            disabling: false,
            destroying: false,
            managing: false,
            attached: false,
        }
    }

    pub fn background(&mut self) {
        self.opening = false;
    }

    // A launch during close is served only after the old window is destroyed.
    // Disable always wins and waits for the editor to drain outstanding writes.
    pub fn tick(&mut self, channel: &Channel, action: Option<Action>, present: bool) -> Step {
        self.opening |=
            channel.reopen.swap(false, Ordering::AcqRel) || action == Some(Action::Show);
        self.disabling |= action == Some(Action::Disable);
        let ready = channel.ready.load(Ordering::Acquire);
        // Keep a request made while the owner starts: its launcher was told it arrived.
        // After that, not ready means account management is already open.
        self.managing |= (channel.manage.swap(false, Ordering::AcqRel)
            || action == Some(Action::Account))
            && (ready || !self.attached);
        if ready && !self.attached {
            self.attached = true;
            // Sign-in can already have served the launch before the first binding.
            if channel.prompted.load(Ordering::Acquire) {
                self.managing = false;
            }
        }
        if self.managing && ready && !self.disabling {
            if present {
                channel.closing.store(true, Ordering::Release);
            } else if !channel.closing.load(Ordering::Acquire) {
                channel.ready.store(false, Ordering::Release);
                channel.account.store(true, Ordering::Release);
                self.managing = false;
                self.opening = true;
                return Step::Wait;
            }
        }
        if self.disabling {
            if !present {
                return Step::Exit;
            }
            channel.closing.store(true, Ordering::Release);
        }
        if channel.closing.load(Ordering::Acquire) {
            // A failed page load before the handshake has no client to drain.
            if present
                && !self.destroying
                && (channel.released.swap(false, Ordering::AcqRel)
                    || channel.state.lock().is_ok_and(|s| s.session.is_none()))
            {
                self.destroying = true;
                return Step::Destroy;
            }
            return Step::Wait;
        }
        self.destroying = false;
        if self.opening && channel.ready.load(Ordering::Acquire) {
            self.opening = false;
            return Step::Open;
        }
        Step::Wait
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn login_waits_for_explicit_reopen() {
        let mut lifecycle = Lifecycle::new();
        let channel = Channel::new();
        channel.ready.store(true, Ordering::Release);
        lifecycle.background();
        assert_eq!(lifecycle.tick(&channel, None, false), Step::Wait);
        assert_eq!(
            lifecycle.tick(&channel, Some(Action::Show), false),
            Step::Open
        );
    }
    #[test]
    fn an_account_launch_during_startup_waits_for_the_owner() {
        let mut lifecycle = Lifecycle::new();
        let channel = Channel::new();
        lifecycle.background();
        let account = || Some(Action::Account);
        assert_eq!(lifecycle.tick(&channel, account(), false), Step::Wait);
        assert!(!channel.account.load(Ordering::Acquire));
        channel.ready.store(true, Ordering::Release);
        assert_eq!(lifecycle.tick(&channel, None, false), Step::Wait);
        assert!(channel.account.swap(false, Ordering::AcqRel));
        // Another launch while account management is open does not queue a second round.
        assert_eq!(lifecycle.tick(&channel, account(), false), Step::Wait);
        channel.ready.store(true, Ordering::Release);
        assert_eq!(lifecycle.tick(&channel, None, false), Step::Open);
        assert!(!channel.account.load(Ordering::Acquire));
    }

    #[test]
    fn the_first_sign_in_prompt_serves_pending_account_launches() {
        let mut lifecycle = Lifecycle::new();
        let channel = Channel::new();
        lifecycle.tick(&channel, Some(Action::Account), false);
        channel.prompted.store(true, Ordering::Release);
        lifecycle.tick(&channel, Some(Action::Account), false);
        channel.ready.store(true, Ordering::Release);
        assert_eq!(lifecycle.tick(&channel, None, false), Step::Open);
        assert!(!channel.account.load(Ordering::Acquire));
        lifecycle.tick(&channel, Some(Action::Account), false);
        assert!(channel.account.load(Ordering::Acquire));
    }

    #[test]
    fn disable_during_startup_wins_over_an_account_launch() {
        let mut lifecycle = Lifecycle::new();
        let channel = Channel::new();
        lifecycle.tick(&channel, Some(Action::Account), false);
        let step = lifecycle.tick(&channel, Some(Action::Disable), false);
        assert_eq!(step, Step::Exit);
        assert!(!channel.account.load(Ordering::Acquire));
    }

    #[tokio::test]
    async fn management_detaches_before_a_new_account_can_open() {
        let mut lifecycle = Lifecycle::new();
        let editor = Channel::new();
        let id = "00000000-0000-4000-8000-0000000000a1";
        let ready = |profile| Request::Ready {
            binding: json!({"version":1,"profile":profile,"generation":"current","epoch":"epoch"}),
        };
        assert!(editor.handle(true, ready("invalid")).await.is_err());
        editor.handle(true, ready(id)).await.unwrap();
        assert_eq!(lifecycle.tick(&editor, None, false), Step::Open);
        editor
            .handle(false, Request::Open { version: 1 })
            .await
            .unwrap();
        assert_eq!(
            lifecycle.tick(&editor, Some(Action::Account), true),
            Step::Wait
        );
        assert!(editor.closing.load(Ordering::Acquire));
        editor.invalidate();
        assert_eq!(lifecycle.tick(&editor, None, false), Step::Wait);
        assert!(
            editor
                .handle(false, Request::Open { version: 1 })
                .await
                .is_err()
        );
        assert_eq!(
            editor.handle(true, Request::Next).await.unwrap(),
            json!({"account":true})
        );
        editor.handle(true, ready("device")).await.unwrap();
        assert_eq!(lifecycle.tick(&editor, None, false), Step::Open);
    }

    #[test]
    fn startup_close_relaunch_and_disable_require_drained_editor() {
        let mut lifecycle = Lifecycle::new();
        let editor = Channel::new();
        assert_eq!(lifecycle.tick(&editor, None, false), Step::Wait);
        editor.ready.store(true, Ordering::Release);
        assert_eq!(lifecycle.tick(&editor, None, false), Step::Open);
        editor.state.lock().unwrap().session = Some("first".into());
        editor.closing.store(true, Ordering::Release);
        assert_eq!(
            lifecycle.tick(&editor, Some(Action::Show), true),
            Step::Wait
        );
        editor.released.store(true, Ordering::Release);
        assert_eq!(lifecycle.tick(&editor, None, true), Step::Destroy);
        assert_eq!(lifecycle.tick(&editor, None, true), Step::Wait);
        editor.invalidate();
        assert_eq!(lifecycle.tick(&editor, None, false), Step::Open);
        editor.state.lock().unwrap().session = Some("second".into());
        assert_eq!(
            lifecycle.tick(&editor, Some(Action::Disable), true),
            Step::Wait
        );
        assert!(editor.closing.load(Ordering::Acquire));
        assert_eq!(
            lifecycle.tick(&editor, Some(Action::Show), true),
            Step::Wait
        );
        editor.released.store(true, Ordering::Release);
        assert_eq!(lifecycle.tick(&editor, None, true), Step::Destroy);
        editor.invalidate();
        assert_eq!(lifecycle.tick(&editor, None, false), Step::Exit);
    }

    #[tokio::test]
    async fn role_capacity_epoch_close_and_reopen() {
        let c = Channel::new();
        let open = || Request::Open { version: 1 };
        assert!(c.handle(false, open()).await.is_err());
        assert!(c.handle(false, Request::Next).await.is_err());
        let ready = || Request::Ready {
            binding: json!({"version":1,"profile":"device","generation":"test","epoch":"launch"}),
        };
        assert!(c.handle(false, ready()).await.is_err());
        c.handle(true, ready()).await.unwrap();
        assert!(c.handle(true, open()).await.is_err());
        assert!(c.handle(false, Request::Open { version: 2 }).await.is_err());
        let first = c.handle(false, open()).await.unwrap()["session"]
            .as_str()
            .unwrap()
            .to_string();
        let call = |body| Request::Call {
            session: first.clone(),
            body,
        };
        assert!(
            c.handle(false, call(json!("x".repeat(1024 * 1024))))
                .await
                .is_err()
        );
        let (reply, ()) =
            tokio::join!(c.handle(false, call(json!({"method":"snapshot"}))), async {
                let job = c.handle(true, Request::Next).await.unwrap();
                let id = job["id"].as_u64().unwrap();
                assert_eq!(c.handle(true, Request::Live { id }).await.unwrap(), true);
                assert!(
                    c.handle(
                        false,
                        Request::Finish {
                            id,
                            result: json!(1)
                        }
                    )
                    .await
                    .is_err()
                );
                c.handle(
                    true,
                    Request::Finish {
                        id,
                        result: json!(2),
                    },
                )
                .await
                .unwrap();
            });
        assert_eq!(reply.unwrap(), 2);
        c.closing.store(true, Ordering::Release);
        c.handle(
            false,
            Request::Release {
                session: first.clone(),
            },
        )
        .await
        .unwrap();
        assert!(c.released.load(Ordering::Acquire));
        c.invalidate();
        let second = c.handle(false, open()).await.unwrap();
        assert_ne!(second["session"], first);
        assert!(c.handle(false, call(json!(null))).await.is_err());
    }
}
