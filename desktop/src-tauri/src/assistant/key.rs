//! The keyring entry is device-wide. Bind the key to its provider so even
//! an edited settings file cannot send one provider's key to another.
use super::*;
pub(super) trait Store: Send + Sync {
    fn get(&self) -> Result<Option<String>>;
    fn set(&self, value: Option<&str>) -> Result<()>;
}
use FailReason::Store as Unavailable;
use std::{
    fs,
    io::{ErrorKind, Read, Write},
    path::Path,
};

pub(super) struct System;
fn entry() -> Result<keyring::Entry> {
    keyring::Entry::new("dev.orbyn.planner.assistant.v1", "provider").map_err(|_| Unavailable)
}

impl Store for System {
    fn get(&self) -> Result<Option<String>> {
        match entry()?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(Unavailable),
        }
    }

    fn set(&self, value: Option<&str>) -> Result<()> {
        let entry = entry()?;
        match value {
            Some(s) => entry.set_password(s).map_err(|_| Unavailable),
            None => match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(_) => Err(Unavailable),
            },
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Config {
    pub provider: Provider,
    pub address: Option<String>,
    pub model: Option<String>,
}

impl Config {
    fn read(path: &Path) -> Result<Option<Self>> {
        let file = match fs::File::open(path) {
            Ok(f) => f,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(Unavailable),
        };
        let mut buf = Vec::new();
        file.take(8193)
            .read_to_end(&mut buf)
            .map_err(|_| Unavailable)?;
        if buf.len() > 8192 {
            return Ok(None);
        }
        Ok(serde_json::from_slice::<Self>(&buf).ok().filter(|c| {
            c.model.as_deref().is_none_or(transport::valid_id)
                && match (c.provider, c.address.as_deref()) {
                    (Provider::Local, Some(s)) => transport::local_base(s).is_ok(),
                    (Provider::Local, None) | (_, Some(_)) => false,
                    (_, None) => true,
                }
        }))
    }

    fn write(&self, path: &Path) -> Result<()> {
        fs::create_dir_all(path.parent().ok_or(Unavailable)?).map_err(|_| Unavailable)?;
        let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
        let mut file = fs::File::create_new(&tmp).map_err(|_| Unavailable)?;
        let result = (|| {
            file.write_all(&serde_json::to_vec(self)?)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&tmp, path)
        })();
        if result.is_err() {
            let _ = fs::remove_file(tmp);
        }
        result.map_err(|_| Unavailable)
    }
}

impl Engine {
    // Disk and credential prompts must never run on the webview thread.
    async fn storage<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Path, &dyn Store) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let path = self.path.clone();
        let store = self.store.clone();
        tokio::task::spawn_blocking(move || f(&path, store.as_ref()))
            .await
            .map_err(|_| Unavailable)?
    }

    pub(super) async fn load(&self) -> Result<Option<(Config, Option<String>)>> {
        self.storage(|path, store| {
            let Some(config) = Config::read(path)? else {
                return Ok(None);
            };
            let secret = if config.provider == Provider::Local {
                None
            } else {
                let prefix = format!("{}:", json!(config.provider));
                store.get()?.and_then(|mut raw| {
                    if !raw.starts_with(&prefix) {
                        return None;
                    }
                    raw.drain(..prefix.len());
                    (!raw.is_empty()).then_some(raw)
                })
            };
            Ok(Some((config, secret)))
        })
        .await
    }

    pub(super) async fn status(&self) -> Result<Status> {
        let _lock = self.settings.lock().await;
        let Some((config, secret)) = self.load().await? else {
            return Ok(Status::default());
        };
        if config.provider != Provider::Local && secret.is_none() {
            return Ok(Status::default());
        }
        Ok(Status {
            provider: Some(config.provider),
            connected: config.model.is_some(),
            model: config.model,
        })
    }

    async fn save(&self, config: Option<Config>, secret: Option<String>) -> Result<()> {
        self.storage(move |path, store| {
            // A fresh Local setup and a Local disconnect need no keyring.
            // Switching away from a hosted provider still removes its key.
            let previous = if secret.is_none()
                && ((!path.try_exists().map_err(|_| Unavailable)? && config.is_some())
                    || Config::read(path)?.is_some_and(|old| old.provider == Provider::Local))
            {
                None
            } else {
                store.get()?
            };
            let change_key = previous.is_some() || secret.is_some();
            if change_key {
                store.set(secret.as_deref())?;
            }
            let result = match config {
                Some(c) => c.write(path),
                None => match fs::remove_file(path) {
                    Ok(()) => Ok(()),
                    Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
                    Err(_) => Err(Unavailable),
                },
            };
            if result.is_err() && change_key {
                store.set(previous.as_deref())?;
            }
            result
        })
        .await
    }

    pub(super) async fn connect(&self, provider: Provider, secret: String) -> Result<Vec<String>> {
        let _lock = self.settings.lock().await;
        let (address, key) = if provider == Provider::Local {
            (Some(transport::local_base(&secret)?), None)
        } else {
            (None, Some(secret))
        };
        let config = Config {
            provider,
            address,
            model: None,
        };
        let ids = self.list(&config, key.as_deref()).await?;
        self.save(
            Some(config),
            key.map(|k| format!("{}:{k}", json!(provider))),
        )
        .await?;
        Ok(ids)
    }

    pub(super) async fn models(&self) -> Result<Vec<String>> {
        let _lock = self.settings.lock().await;
        let (config, key) = self.load().await?.ok_or(FailReason::Model)?;
        self.list(&config, key.as_deref()).await
    }

    pub(super) async fn choose(&self, id: String) -> Result<()> {
        if !transport::valid_id(&id) {
            return Err(FailReason::Model);
        }
        let _lock = self.settings.lock().await;
        let (mut config, key) = self.load().await?.ok_or(FailReason::Model)?;
        let ids = self.list(&config, key.as_deref()).await?;
        drop(key);
        if !ids.contains(&id) {
            return Err(FailReason::Model);
        }
        config.model = Some(id);
        self.storage(move |path, _| config.write(path)).await
    }

    pub(super) async fn disconnect(&self) -> Result<()> {
        let _lock = self.settings.lock().await;
        self.save(None, None).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assistant::tests::*;
    use std::{fs, sync::atomic::Ordering};

    #[tokio::test]
    async fn never_shows_the_key() {
        let f = fixture(vec![(200, MODELS), (200, MODELS), (401, SECRET)]).await;
        let e = &f.engine;
        assert_eq!(
            e.connect(Provider::OpenAi, SECRET.into()).await.unwrap(),
            ["m", "z"]
        );
        assert_eq!(
            json!(e.status().await.unwrap()),
            json!({"provider":"openai","model":null,"connected":false})
        );
        e.choose("m".into()).await.unwrap();
        assert_eq!(
            json!(e.status().await.unwrap()),
            json!({"provider":"openai","model":"m","connected":true})
        );
        assert!(!fs::read_to_string(&f.path).unwrap().contains(SECRET));
        assert_eq!(f.events().await, [json!({"type":"failed","reason":"Key"})]);
    }

    #[tokio::test]
    async fn saves_nothing_when_the_key_is_refused() {
        let f = fixture(vec![(403, SECRET)]).await;
        assert_eq!(
            f.engine.connect(Provider::Anthropic, SECRET.into()).await,
            Err(FailReason::Key)
        );
        assert!(!f.path.exists());
        assert!(f.store.get().unwrap().is_none());
    }

    #[tokio::test]
    async fn disconnect_deletes_the_key() {
        let f = ready(Provider::OpenAi, vec![]).await;
        f.engine.disconnect().await.unwrap();
        assert!(f.store.get().unwrap().is_none());
        assert!(!f.path.exists());
    }

    #[tokio::test]
    async fn replaces_or_restores_the_previous_key() {
        let f = fixture(vec![(200, MODELS), (200, MODELS), (200, MODELS)]).await;
        f.engine
            .connect(Provider::OpenAi, SECRET.into())
            .await
            .unwrap();
        f.engine
            .connect(Provider::DeepSeek, "replacement".into())
            .await
            .unwrap();
        let saved = f.store.get().unwrap().unwrap();
        assert!(saved.contains("replacement") && !saved.contains(SECRET));
        fs::remove_file(&f.path).unwrap();
        fs::create_dir(&f.path).unwrap();
        assert_eq!(
            f.engine.connect(Provider::Anthropic, SECRET.into()).await,
            Err(FailReason::Store)
        );
        assert_eq!(f.store.get().unwrap().unwrap(), saved);
    }

    #[tokio::test]
    async fn distinguishes_missing_and_unreadable_and_rechecks_config() {
        let f = ready(Provider::OpenAi, vec![(200, MODELS)]).await;
        assert_eq!(
            f.engine.choose("unknown".into()).await,
            Err(FailReason::Model)
        );
        f.store.set(None).unwrap();
        assert!(!f.engine.status().await.unwrap().connected);
        f.store.broken.store(true, Ordering::Relaxed);
        assert!(matches!(f.engine.status().await, Err(FailReason::Store)));
        for bad in [
            "{",
            r#"{"provider":"local","address":"https://other.invalid","model":"m"}"#,
            r#"{"provider":"openai","address":"http://localhost","model":"m"}"#,
        ] {
            fs::write(&f.path, bad).unwrap();
            assert!(f.engine.status().await.unwrap().provider.is_none());
        }
    }
}
