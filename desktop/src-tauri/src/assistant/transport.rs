//! HTTP stays in the shell. Only the harness codecs see provider payloads.
use super::*;
use FailReason::{Key, Limit, Model, Offline, Other};
use orbyn_harness::{
    AdmittedProviderPlan, AnthropicMessagesStreamParser, AuthMode, ChatCompletionsStreamParser,
    ChatRequestOptions, DEFAULT_ANTHROPIC_VERSION, ModelChunk, ModelTransport, ProviderProtocol,
    build_anthropic_request, build_chat_request_with_options,
};
use reqwest::{
    Client, RequestBuilder, Response,
    header::{HeaderMap, HeaderValue},
    redirect,
};
use url::{Host, Url};

pub(super) fn valid_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && !s.chars().any(|c| c.is_control() || c.is_whitespace())
}

pub(super) fn local_base(s: &str) -> Result<String> {
    if s.len() > 2048 || s.contains(['@', '\\']) || s.chars().any(char::is_whitespace) {
        return Err(Other);
    }
    let url = Url::parse(s).map_err(|_| Other)?;
    let local = match url.host() {
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        Some(Host::Domain("localhost")) => true,
        _ => false,
    };
    if !local
        || !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(Other);
    }
    let mut base = url.as_str().trim_end_matches('/').to_owned();
    if url.path() == "/" {
        base.push_str("/v1")
    }
    if base.len() > 2048 {
        return Err(Other);
    }
    Ok(base)
}

pub(super) struct Endpoint {
    client: Client,
    base: String,
    provider: Provider,
    pub failure: Mutex<Option<FailReason>>,
}

impl Engine {
    pub(super) fn endpoint(&self, config: &key::Config, key: Option<&str>) -> Result<Endpoint> {
        let provider = config.provider;
        let base = match provider {
            Provider::Anthropic => "https://api.anthropic.com/v1".into(),
            Provider::OpenAi => "https://api.openai.com/v1".into(),
            Provider::DeepSeek => "https://api.deepseek.com/v1".into(),
            Provider::Local => local_base(config.address.as_deref().ok_or(Other)?)?,
        };
        #[cfg(test)]
        let base = if provider != Provider::Local && !self.base.is_empty() {
            self.base.clone()
        } else {
            base
        };

        let mut headers = HeaderMap::new();
        if provider != Provider::Local {
            let key = key
                .filter(|k| !k.trim().is_empty() && k.len() <= 4096)
                .ok_or(Key)?;
            let (name, value) = if provider == Provider::Anthropic {
                headers.insert(
                    "anthropic-version",
                    HeaderValue::from_static(DEFAULT_ANTHROPIC_VERSION),
                );
                ("x-api-key", HeaderValue::from_str(key))
            } else {
                (
                    "authorization",
                    HeaderValue::from_str(&format!("Bearer {key}")),
                )
            };
            let mut value = value.map_err(|_| Key)?;
            value.set_sensitive(true);
            headers.insert(name, value);
        }
        let client = Client::builder()
            .no_proxy()
            .redirect(redirect::Policy::none())
            .resolve_to_addrs(
                "localhost",
                &[
                    "127.0.0.1:0".parse().map_err(|_| Other)?,
                    "[::1]:0".parse().map_err(|_| Other)?,
                ],
            )
            .connect_timeout(Duration::from_secs(15))
            .default_headers(headers)
            .build()
            .map_err(|_| Other)?;
        Ok(Endpoint {
            client,
            base,
            provider,
            failure: Mutex::new(None),
        })
    }
}

async fn bounded(mut response: Response) -> Result<Value> {
    let mut body = Vec::new();
    while let Some(bytes) = response.chunk().await.map_err(|_| Offline)? {
        if body.len() + bytes.len() > 1024 * 1024 {
            return Err(Other);
        }
        body.extend_from_slice(&bytes);
    }
    serde_json::from_slice(&body).map_err(|_| Other)
}

async fn checked(request: RequestBuilder) -> Result<Response> {
    let response = request.send().await.map_err(|_| Offline)?;
    match response.status().as_u16() {
        200..=299 => Ok(response),
        401 | 403 => Err(Key),
        429 => Err(Limit),
        404 => Err(Model),
        400 | 422 => {
            let body = bounded(response).await?;
            let error = &body["error"];
            if error["code"] == "model_not_found"
                || error["param"] == "model"
                || error["type"] == "model_not_found"
            {
                Err(Model)
            } else {
                Err(Other)
            }
        }
        _ => Err(Other),
    }
}

impl Engine {
    pub(super) async fn list(
        &self,
        config: &key::Config,
        key: Option<&str>,
    ) -> Result<Vec<String>> {
        let endpoint = self.endpoint(config, key)?;
        // Anthropic lists 20 models a page unless asked for more. The others send the whole list.
        let page = if config.provider == Provider::Anthropic {
            "?limit=1000"
        } else {
            ""
        };
        let request = endpoint
            .client
            .get(format!("{}/models{page}", endpoint.base))
            .timeout(Duration::from_secs(60));
        let body = bounded(checked(request).await?).await?;
        let mut ids: Vec<_> = body["data"]
            .as_array()
            .ok_or(Other)?
            .iter()
            .filter_map(|m| m["id"].as_str())
            .filter(|id| valid_id(id) && key.is_none_or(|secret| !id.contains(secret)))
            .map(str::to_owned)
            .collect();
        ids.sort_unstable();
        ids.dedup();
        ids.truncate(512);
        if ids.is_empty() {
            return Err(Model);
        }
        Ok(ids)
    }
}

impl Endpoint {
    async fn stream(&self, input: &TurnInput, chunks: mpsc::Sender<ModelChunk>) -> Result<()> {
        let messages = self.provider == Provider::Anthropic;
        let route = if messages {
            "messages"
        } else {
            "chat/completions"
        };
        let plan = AdmittedProviderPlan {
            profile_id: "planner".into(),
            revision: 1,
            protocol: if messages {
                ProviderProtocol::AnthropicMessages
            } else {
                ProviderProtocol::OpenAiChatCompletions
            },
            normalized_route: format!("{}/{route}", self.base),
            auth_mode: match self.provider {
                Provider::Anthropic => AuthMode::AnthropicApiKey,
                Provider::Local => AuthMode::NoneLocalTrusted,
                _ => AuthMode::BearerKey,
            },
            credential_ref: None,
            requested_model: input.model.clone().ok_or(Model)?,
            capabilities: Default::default(),
            capability_version: 1,
            tools_permitted: true,
            extra_headers: Default::default(),
        };
        let tools = tools();
        let body = if messages {
            build_anthropic_request(&plan, input, &tools, &Default::default())
        } else {
            build_chat_request_with_options(
                &plan,
                input,
                &tools,
                &ChatRequestOptions {
                    include_usage: false,
                    ..Default::default()
                },
            )
        }
        .map_err(|_| Other)?;
        let mut response = checked(
            self.client
                .post(&plan.normalized_route)
                .header("accept", "text/event-stream")
                .json(&body),
        )
        .await?;
        let mut anthropic = AnthropicMessagesStreamParser::new();
        let mut chat = ChatCompletionsStreamParser::new();
        let mut bytes = 0;
        let mut calls = input.tool_results.len();
        loop {
            let data = response.chunk().await.map_err(|_| Offline)?;
            bytes += data.as_ref().map_or(0, |buf| buf.len());
            if bytes > 4 * 1024 * 1024 {
                return Err(Other);
            }
            let emitted = match (&data, messages) {
                (Some(buf), true) => anthropic.push_bytes(buf),
                (Some(buf), false) => chat.push_bytes(buf),
                (None, true) => anthropic.finish(),
                (None, false) => chat.finish(),
            }
            .map_err(|_| Other)?;
            for chunk in emitted {
                match &chunk {
                    ModelChunk::Error(_) => return Err(Other),
                    ModelChunk::ToolCall(call) => {
                        calls += 1;
                        if calls > 32
                            || call.call_id.len() > 256
                            || call.name.len() > 128
                            || call.arguments.to_string().len() > 65536
                        {
                            return Err(Other);
                        }
                    }
                    _ => {}
                }
                let done = matches!(chunk, ModelChunk::Complete);
                if chunks.send(chunk).await.is_err() || done {
                    return Ok(());
                }
            }
            if data.is_none() {
                return Err(Other);
            }
        }
    }
}

#[async_trait::async_trait]
impl ModelTransport for Endpoint {
    async fn stream_turn(
        &self,
        input: &TurnInput,
        chunks: mpsc::Sender<ModelChunk>,
        cancel: CancellationToken,
    ) -> std::result::Result<(), String> {
        tokio::select! {
            biased;
            _ = cancel.cancelled() => Ok(()),
            result = self.stream(input, chunks) => result.map_err(|reason| {
                if let Ok(mut failure) = self.failure.lock() {
                    *failure = Some(reason);
                }
                "request failed".into()
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assistant::tests::*;
    const MESSAGES: &str = r#"data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}

data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hello"}}

data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"!"}}

data: {"type":"content_block_stop","index":0}

data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}

data: {"type":"message_stop"}

"#;
    const CALL: &str = r#"data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"c","name":"read_day","input":{}}}

data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"day\":\"2026-12-29\"}"}}

data: {"type":"content_block_stop","index":0}

data: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}

data: {"type":"message_stop"}

"#;
    async fn stream(p: Provider, body: &str, call: Option<&str>) {
        let mut replies = vec![(200, body)];
        if let Some(call) = call {
            replies.insert(0, (200, call))
        }
        let mut f = ready(p, replies).await;
        let mut rx = f.start();
        if call.is_some() {
            assert_eq!(
                json!(next(&mut rx).await.unwrap()),
                json!({"type":"tool","callId":"c","name":"read_day","arguments":{"day":"2026-12-29"}})
            );
            f.engine.reply("wrong", "c", "wrong".into());
            f.engine.reply("t", "wrong", "wrong".into());
            f.engine.reply("t", "c", "planner result".into());
        }
        for delta in ["hello", "!"] {
            assert_eq!(
                json!(next(&mut rx).await.unwrap()),
                json!({"type":"text","delta":delta})
            );
        }
        assert!(matches!(next(&mut rx).await, Some(ChatEvent::Done)));
        assert!(next(&mut rx).await.is_none());
        let request = next(&mut f.requests).await.unwrap();
        if p == Provider::Anthropic {
            assert!(
                request.starts_with("POST /v1/messages ")
                    && request.contains("x-api-key: fixture-credential")
            );
        } else {
            assert!(
                request.starts_with("POST /v1/chat/completions ")
                    && request.contains("authorization: Bearer fixture-credential")
            );
        }
        let payload: Value =
            serde_json::from_str(request.split_once("\r\n\r\n").unwrap().1).unwrap();
        assert_eq!(payload["tools"].as_array().unwrap().len(), 3);
        assert!(
            request.contains("question")
                && request.find("Apply").unwrap() < request.find("earlier").unwrap()
        );
        if call.is_some() {
            let second = next(&mut f.requests).await.unwrap();
            assert!(second.contains("planner result") && !second.contains("wrong"));
        }
    }

    #[tokio::test]
    async fn streams_an_answer_from_messages() {
        stream(Provider::Anthropic, MESSAGES, None).await
    }

    #[tokio::test]
    async fn streams_an_answer_from_chat_completions() {
        stream(Provider::OpenAi, ANSWER, None).await
    }

    #[tokio::test]
    async fn runs_a_tool_and_continues_with_messages() {
        stream(Provider::Anthropic, MESSAGES, Some(CALL)).await
    }

    #[tokio::test]
    async fn runs_a_tool_and_continues_with_chat_completions() {
        stream(Provider::DeepSeek, ANSWER, Some(TOOL)).await
    }

    #[test]
    fn refuses_a_local_address_that_is_not_loopback() {
        for s in [
            "https://example.com",
            "ftp://127.0.0.1",
            "http://127.0.0.1.example.com",
            "http://localhost.",
            "http://user@localhost",
            "http://a:b@localhost",
            "http://localhost?x",
            "http://localhost#x",
            "http://[::2]",
        ] {
            assert!(local_base(s).is_err(), "{s}")
        }
        for s in [
            "https://127.8.7.6",
            "http://[::1]:9000",
            "http://localhost:3000/v1",
        ] {
            assert!(local_base(s).is_ok())
        }
    }

    #[tokio::test]
    async fn asks_for_the_whole_model_list() {
        for (provider, line) in [
            (Provider::Anthropic, "GET /v1/models?limit=1000 "),
            (Provider::OpenAi, "GET /v1/models "),
        ] {
            let mut f = fixture(vec![(200, MODELS)]).await;
            f.engine.connect(provider, SECRET.into()).await.unwrap();
            let request = next(&mut f.requests).await.unwrap();
            assert!(request.starts_with(line), "{request}");
        }
    }

    #[tokio::test]
    async fn refuses_a_redirect() {
        let f = fixture(vec![(307, ""), (200, MODELS)]).await;
        assert!(
            f.engine
                .connect(Provider::OpenAi, SECRET.into())
                .await
                .is_err()
        );
        assert!(!f.path.exists());
        assert_eq!(f.requests.len(), 1);
    }

    async fn failure(code: u16, body: &str, reason: &str) {
        let replies = if code == 0 {
            vec![]
        } else {
            vec![(code, body)]
        };
        let f = ready(Provider::OpenAi, replies).await;
        assert_eq!(f.events().await, [json!({"type":"failed","reason":reason})]);
    }

    #[tokio::test]
    async fn names_a_refused_key() {
        failure(401, SECRET, "Key").await;
        failure(403, SECRET, "Key").await
    }

    #[tokio::test]
    async fn names_a_limit() {
        failure(429, SECRET, "Limit").await
    }

    #[tokio::test]
    async fn names_no_connection() {
        failure(0, "", "Offline").await
    }

    #[tokio::test]
    async fn names_an_unknown_model() {
        failure(404, "", "Model").await;
        failure(400, r#"{"error":{"code":"model_not_found"}}"#, "Model").await
    }

    #[tokio::test]
    async fn bounds_lists_and_answers() {
        let large = MODELS.to_owned() + &" ".repeat(1024 * 1024);
        let f = fixture(vec![(200, &large)]).await;
        assert!(
            f.engine
                .connect(Provider::OpenAi, SECRET.into())
                .await
                .is_err()
        );
        assert_eq!(f.requests.len(), 1);
        failure(200, &ANSWER.replace("hello", &"a".repeat(262145)), "Other").await;
    }
}
