import { useState } from "react";
import { useEngineering, unsupported } from "../../state/engineeringLink";

export function ConnectedApps() {
  const engineering = useEngineering();
  const [code, setCode] = useState("");
  const connected = !!engineering.snapshot;
  return (
    <div className="card">
      <div className="ap-line">
        <span>Orbyn Engineering</span>
        {connected && <button className="ghost red" onClick={engineering.disconnect}>Disconnect</button>}
      </div>
      {engineering.status === "unsupported" ? <p>{unsupported}</p> : <>
        {engineering.error && <p className="red-text" role="alert">{engineering.error}</p>}
        {(!connected || engineering.error) && <form className="engineering-code" onSubmit={event => {
          event.preventDefault();
          setCode("");
          void engineering.connect(code);
        }}>
          <p>In Orbyn Engineering, open Settings → General → Connected apps → Connect Orbyn Planner.</p>
          <input aria-label="Connection code" placeholder="Connection code" type="password" autoComplete="off"
            value={code} onChange={event => setCode(event.target.value)} />
          <button className="btn" disabled={engineering.busy || !code.trim()}>Connect</button>
        </form>}
        {engineering.status === "live" && <p>Connected</p>}
      </>}
    </div>
  );
}
