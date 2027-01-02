import { useEffect, useState } from "react";
import { useAssistantIdentity } from "../../state/assistantIdentity";
import { choose, connect, desktop, disconnect, failure, models, providers, status, type Provider, type Status } from "../../state/assistantModel";

const empty: Status = { provider: null, model: null, connected: false };

export function ModelSettings() {
  const assistant = useAssistantIdentity();
  const [saved, setSaved] = useState<Status>();
  const [provider, setProvider] = useState<Provider | "">("");
  const [secret, setSecret] = useState("");
  const [editing, setEditing] = useState(false);
  const [list, setList] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!desktop()) return;
    let live = true;
    void status().then(async current => {
      if (!live) return;
      setSaved(current);
      setProvider(current.provider ?? "");
      if (!current.provider) return;
      setBusy(true);
      try {
        const ids = await models();
        if (live) setList(ids);
      } catch (reason) {
        if (live) setError(failure(current.provider, reason));
      } finally {
        if (live) setBusy(false);
      }
    }, () => { if (live) setError(failure("anthropic", "Store")); });
    return () => { live = false; };
  }, []);

  if (!saved) return error ? <p role="alert" className="red-text">{error}</p> : null;
  const local = provider === "local";
  const label = local ? "Address" : "API key";
  const current = provider === saved.provider;
  const name = provider && providers[provider];

  async function perform(action: () => Promise<void>) {
    if (!provider || busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(failure(provider, reason));
    } finally {
      setBusy(false);
    }
  }

  function select(value: Provider | "") {
    setSecret("");
    setProvider(value);
    setEditing(false);
    setError("");
  }

  return <>
    <div className="bh"><b>Model</b></div>
    <div className="card ap-model">
      <div className="ap-line">
        <span>Provider</span>
        <select className="field" aria-label="Provider" disabled={busy} value={provider}
          onChange={e => select(e.target.value as Provider)}>
          <option value="" disabled>Choose</option>
          {Object.entries(providers).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select>
      </div>
      {provider && (current && !editing ? <>
        <div className="ap-line">
          <span>{label}</span>
          <small>{local ? "Connected" : "Saved on this computer"}</small>
          <button className="ghost" disabled={busy} onClick={() => setEditing(true)}>Change</button>
          <button className="ghost red" disabled={busy} onClick={() => void perform(async () => {
            await disconnect();
            setSaved(empty);
            setList([]);
            select("");
          })}>Remove</button>
        </div>
        <div className="ap-line">
          <span>Model</span>
          <select className="field" aria-label="Model" value={saved.model ?? ""} disabled={busy || !list.length}
            onChange={e => {
              const model = e.target.value;
              void perform(async () => {
                await choose(model);
                setSaved({ provider, model, connected: true });
              });
            }}>
            <option value="" disabled>{list.length ? "Choose" : `The list comes from ${local ? "your server" : name}`}</option>
            {list.map(id => <option key={id}>{id}</option>)}
          </select>
        </div>
      </> : <>
        {saved.provider && !current && <p className="quiet">Connecting will replace {
          saved.provider === "local" ? "your local server connection" : `your ${providers[saved.provider]} key`
        } only after the new connection works.</p>}
        <form className="ap-line" onSubmit={e => {
          e.preventDefault();
          const value = secret.trim();
          setSecret("");
          if (value) void perform(async () => {
            setList(await connect(provider, value));
            setSaved({ provider, model: null, connected: false });
            setEditing(false);
          });
        }}>
          <span>{label}</span>
          <input className="field" aria-label={label} autoComplete="off" spellCheck={false} disabled={busy}
            type={local ? "text" : "password"} placeholder={local ? "http://localhost:11434" : `Paste your ${name} key`}
            value={secret} onChange={e => setSecret(e.target.value)} />
          <button className="btn" disabled={busy || !secret.trim()}>{local ? "Connect" : "Save"}</button>
        </form>
      </>)}
      {error && <p role="alert" className="red-text">{error}</p>}
    </div>
    <p className="quiet">{local ? "Your messages stay on this computer." : provider
      ? `When you send a message, ${name} receives it with the tasks and events needed to answer. ${name} may charge you for use.`
      : `${assistant.name}’s four starter questions work without a model.`}</p>
  </>;
}
