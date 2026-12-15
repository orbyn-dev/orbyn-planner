import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiFailure } from "../../core/account/errors";
import { useAuth } from "../../state/account";

/**
 * Lets a pending device request and verify an 8-digit approval code by email,
 * then refreshes the real session from the server to check if the device is now trusted.
 */
export function EmailApproval({ onRefresh }: { onRefresh?: () => Promise<boolean | void> }) {
  const auth = useAuth()!;
  const { services, session } = auth;
  const refresh = onRefresh ?? auth.refreshSession;
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (seconds <= 0) return;
    const timer = window.setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  async function sendCode() {
    if (request.current || services.tokens.getSession() !== session) return;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && services.tokens.getSession() === session;
    request.current = controller;
    setBusy(true);
    setError("");
    setStatusNote("");
    try {
      await services.api.sendApprovalEmail("code", controller.signal);
      if (!isCurrent()) return;
      setSent(true);
      setCode("");
      setSeconds(60);
    } catch (failure) {
      if (!isCurrent()) return;
      if (failure instanceof ApiFailure && failure.status === 429) {
        setSeconds(failure.retryAfter !== null ? Math.ceil(failure.retryAfter) : 60);
        setError(failure.message);
      } else if (failure instanceof ApiFailure) {
        setError(failure.message);
      } else {
        setError("Couldn’t send the email. Try again.");
      }
    } finally {
      request.current = null;
      if (isCurrent()) setBusy(false);
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault();
    if (code.length !== 8 || request.current || services.tokens.getSession() !== session) return;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && services.tokens.getSession() === session;
    request.current = controller;
    setBusy(true);
    setError("");
    setStatusNote("");
    try {
      const result = await services.api.verifyApprovalEmail(code, controller.signal);
      if (!isCurrent()) return;
      const trusted = await refresh();
      if (!isCurrent()) return;
      setCode("");
      if (trusted === false) {
        setStatusNote(
          typeof result?.email === "string" && Number.isSafeInteger(result.trusted_devices)
            ? `Account: ${result.email} · Trusted devices: ${result.trusted_devices}. Still waiting for approval.`
            : "Code verified. Still waiting for this device to become trusted.",
        );
      }
    } catch (failure) {
      if (!isCurrent()) return;
      if (failure instanceof ApiFailure && failure.status === 429) {
        setSeconds(failure.retryAfter !== null ? Math.ceil(failure.retryAfter) : 60);
        setError(failure.message);
      } else if (failure instanceof ApiFailure) {
        setError(failure.message);
      } else {
        setError("Couldn’t verify the code. Check the 8 digits or request a new code.");
      }
    } finally {
      request.current = null;
      if (isCurrent()) setBusy(false);
    }
  }

  return (
    <section aria-label="Email approval" className="card">
      {!sent ? (
        <button type="button" className="btn" disabled={busy || seconds > 0} onClick={() => void sendCode()}>
          {busy ? "Sending code…" : "Email an 8-digit code"}
        </button>
      ) : (
        <form className="form" onSubmit={(event) => void submitCode(event)}>
          <p className="t3" role="status">
            We emailed an 8-digit code to {session?.email}. It expires in 10 minutes.
          </p>
          <label htmlFor="approval-email-code">8-digit email code</label>
          <input
            id="approval-email-code"
            className="field mono-input"
            autoComplete="one-time-code"
            inputMode="numeric"
            autoFocus
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 8))}
          />
          <button type="submit" className="btn" disabled={busy || code.length !== 8}>
            {busy ? "Verifying…" : "Approve this device"}
          </button>
          <button type="button" className="link-btn quiet-link" disabled={busy || seconds > 0} onClick={() => void sendCode()}>
            {seconds > 0 ? `Resend code in ${seconds}s` : "Resend code"}
          </button>
        </form>
      )}
      {!sent && seconds > 0 && <p className="t3">Request another email in {seconds}s.</p>}
      {statusNote && <p className="t3" role="status">{statusNote}</p>}
      {error && <p className="err" role="alert">{error}</p>}
    </section>
  );
}
