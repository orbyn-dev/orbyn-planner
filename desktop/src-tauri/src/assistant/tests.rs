//! A scripted loopback provider and an isolated credential store.
use super::*;
use std::{
    fs,
    sync::atomic::{AtomicBool, Ordering},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};

pub const SECRET: &str = "fixture-credential";
pub const MODELS: &str = r#"{"data":[{"id":"z"},{"id":"m"},{"id":"m"}]}"#;
pub const ANSWER: &str = "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"hello\"}}]}\n\ndata: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"!\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
pub const TOOL: &str = r#"data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c","type":"function","function":{"name":"read_day","arguments":"{\"day\":\"2026-12-29\"}"}}]},"finish_reason":"tool_calls"}]}

data: [DONE]

"#;

#[derive(Default)]
pub struct Fake {
    value: Mutex<Option<String>>,
    pub broken: AtomicBool,
}

impl Store for Fake {
    fn get(&self) -> Result<Option<String>> {
        if self.broken.load(Ordering::Relaxed) {
            return Err(FailReason::Store);
        }
        Ok(self.value.lock().unwrap().clone())
    }

    fn set(&self, s: Option<&str>) -> Result<()> {
        *self.value.lock().unwrap() = s.map(str::to_owned);
        Ok(())
    }
}

pub struct Fixture {
    pub engine: Arc<Engine>,
    pub store: Arc<Fake>,
    pub path: PathBuf,
    pub requests: mpsc::UnboundedReceiver<String>,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
        let _ = fs::remove_dir(&self.path);
        let _ = fs::remove_dir(self.path.parent().unwrap());
    }
}

pub async fn fixture(responses: Vec<(u16, &str)>) -> Fixture {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let dir = PathBuf::from(format!(
        "target/assistant-{}-{}",
        std::process::id(),
        addr.port()
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("assistant.json");
    let store = Arc::new(Fake::default());
    let mut engine = Engine::new(path.clone(), store.clone());
    engine.base = format!("http://{addr}/v1");
    let (tx, requests) = mpsc::unbounded_channel();
    let replies: Vec<_> = responses
        .into_iter()
        .map(|(code, s)| (code, s.to_owned()))
        .collect();
    tokio::spawn(async move {
        for (code, body) in replies {
            let (socket, _) = listener.accept().await.unwrap();
            let mut stream = BufReader::new(socket);
            let mut request = String::new();
            let mut len = 0;
            loop {
                let mut line = String::new();
                if stream.read_line(&mut line).await.unwrap() == 0 {
                    return;
                }
                request.push_str(&line);
                if line == "\r\n" {
                    break;
                }
                if let Some(v) = line.to_lowercase().strip_prefix("content-length:") {
                    len = v.trim().parse().unwrap()
                }
            }
            let mut data = vec![0; len];
            stream.read_exact(&mut data).await.unwrap();
            request.push_str(&String::from_utf8(data).unwrap());
            tx.send(request).unwrap();
            if code == 0 {
                let mut byte = [0];
                let _ = stream.read(&mut byte).await;
                continue;
            }
            let response = format!(
                "HTTP/1.1 {code} Response\r\nLocation: http://{addr}/redirect\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(response.as_bytes()).await;
        }
    });
    Fixture {
        engine: Arc::new(engine),
        store,
        path,
        requests,
    }
}
pub async fn ready(provider: Provider, replies: Vec<(u16, &str)>) -> Fixture {
    let f = fixture(replies).await;
    f.store
        .set(Some(&format!(
            "{}:{SECRET}",
            serde_json::to_string(&provider).unwrap()
        )))
        .unwrap();
    fs::write(
        &f.path,
        json!({"provider":provider,"model":"m","address":null}).to_string(),
    )
    .unwrap();
    f
}

impl Fixture {
    pub fn start(&self) -> mpsc::UnboundedReceiver<ChatEvent> {
        let (tx, rx) = mpsc::unbounded_channel();
        let e = self.engine.clone();
        tokio::spawn(async move {
            e.send(
                "t".into(),
                "earlier".into(),
                "question".into(),
                Arc::new(move |event| tx.send(event).is_ok()),
            )
            .await
            .unwrap();
        });
        rx
    }

    pub async fn events(&self) -> Vec<Value> {
        let mut rx = self.start();
        let mut events = vec![];
        while let Some(ev) = next(&mut rx).await {
            events.push(json!(ev))
        }
        events
    }
}
pub async fn next<T>(rx: &mut mpsc::UnboundedReceiver<T>) -> Option<T> {
    tokio::time::timeout(Duration::from_secs(13), rx.recv())
        .await
        .unwrap()
}

#[tokio::test]
async fn local_needs_no_credential_store() {
    let mut f = fixture(vec![(200, MODELS), (200, MODELS), (200, ANSWER)]).await;
    f.store.broken.store(true, Ordering::Relaxed);
    let e = &f.engine;
    let address = e
        .base
        .trim_end_matches("/v1")
        .replace("127.0.0.1", "localhost");
    e.connect(Provider::Local, address).await.unwrap();
    e.choose("m".into()).await.unwrap();
    assert!(e.status().await.unwrap().connected);
    assert_eq!(f.events().await.last(), Some(&json!({"type":"done"})));
    for route in [
        "GET /v1/models",
        "GET /v1/models",
        "POST /v1/chat/completions",
    ] {
        let request = next(&mut f.requests).await.unwrap();
        assert!(request.starts_with(route));
        assert!(!request.contains("authorization:") && !request.contains("x-api-key:"));
    }
    e.disconnect().await.unwrap();
    assert!(!f.path.exists());
}

#[tokio::test]
async fn rejects_a_credential_echo_in_model_ids() {
    let body = json!({"data":[{"id":format!("id-{SECRET}")}]}).to_string();
    let f = fixture(vec![(200, &body)]).await;
    assert_eq!(
        f.engine.connect(Provider::OpenAi, SECRET.into()).await,
        Err(FailReason::Model)
    );
    assert!(!f.path.exists());
}

#[tokio::test]
async fn reload_cancels_and_releases_the_slot() {
    let f = ready(Provider::OpenAi, vec![(200, TOOL), (200, ANSWER)]).await;
    let mut rx = f.start();
    assert!(matches!(next(&mut rx).await, Some(ChatEvent::Tool { .. })));
    f.engine.cancel_page();
    assert!(matches!(next(&mut rx).await, Some(ChatEvent::Stopped)));
    assert!(next(&mut rx).await.is_none());
    assert_eq!(f.events().await.last(), Some(&json!({"type":"done"})));
}

#[tokio::test]
async fn bounds_page_input_and_tool_data() {
    let large = TOOL.replace("2026-12-29", &"a".repeat(65537));
    let f = ready(Provider::OpenAi, vec![(200, &large), (200, TOOL)]).await;
    for (context, message) in [
        ("a".repeat(262145), "question".into()),
        ("".into(), "b".repeat(32769)),
    ] {
        assert_eq!(
            f.engine
                .send("t".into(), context, message, Arc::new(|_| true))
                .await,
            Err(FailReason::Other)
        );
    }
    assert_eq!(
        f.events().await,
        [json!({"type":"failed","reason":"Other"})]
    );
    let mut rx = f.start();
    assert!(matches!(next(&mut rx).await, Some(ChatEvent::Tool { .. })));
    f.engine.reply("t", "c", "a".repeat(131073));
    assert!(matches!(
        next(&mut rx).await,
        Some(ChatEvent::Failed {
            reason: FailReason::Other
        })
    ));
    assert!(next(&mut rx).await.is_none());
}

#[tokio::test]
async fn six_steps_end_the_turn() {
    let steps: Vec<_> = (0..6)
        .map(|n| TOOL.replace("\"c\"", &format!("\"c{n}\"")))
        .collect();
    let f = ready(
        Provider::OpenAi,
        steps.iter().map(|s| (200, s.as_str())).collect(),
    )
    .await;
    let mut rx = f.start();
    for n in 0..6 {
        let id = format!("c{n}");
        assert!(matches!(next(&mut rx).await,Some(ChatEvent::Tool{call_id,..}) if call_id==id));
        f.engine.reply("t", &id, "result".into());
    }
    assert!(matches!(
        next(&mut rx).await,
        Some(ChatEvent::Failed {
            reason: FailReason::Other
        })
    ));
    assert!(next(&mut rx).await.is_none());
    assert_eq!(f.requests.len(), 6);
}
