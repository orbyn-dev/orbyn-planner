import { ApiFailure } from "../../core/account/errors";
import { CommandError, operationId } from "../../core/planner/commands";
import type { StoredSession } from "../../data/account/keyStore";
import { loginProof } from "./bridgeSession";
import type { AuthServices } from "./auth";
import { startOwner, type LeaseProvider } from "./plannerOwner";
import { SyncController, type SyncOptions } from "./syncController";

const refused = () => new CommandError("unavailable");

function trusted(session: StoredSession | null, now: number): session is StoredSession {
  return !!session && operationId(session.accountId) && operationId(session.deviceId) &&
    session.deviceState === "trusted" && !!session.token && Date.parse(session.expiresAt) > now;
}

// The key is non-extractable. A memory-only challenge detects its replacement
// without calling the normal create-on-miss wrapping key helper.
async function cryptoKeyProof(key: CryptoKey | null, sealed: Uint8Array) {
  if (!key || key.extractable) throw refused();
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, Uint8Array.from(sealed)));
}

// Prove the key material can be opened before granting access, also when offline.
// Avoid EngineHost recovery writes, key creation and quarantine on this path.
async function checkKeys(auth: AuthServices) {
  const [keys, key] = await Promise.all([auth.keys.loadKeys(), auth.keys.loadWrapKey()]);
  if (!keys || !key) throw refused();
  const wrap = await auth.wrapSecret();
  try {
    const crypto = auth.crypto();
    const material = crypto.deviceKeys.import(keys, wrap);
    try {
      const sealed = await auth.keys.loadSnapshot();
      if (sealed) crypto.engine.restore(material, sealed, wrap, auth.now()).free();
      return { signing: material.signingKey(), agreement: material.agreementKey(), keys, proof: await cryptoKeyProof(key, keys) };
    } finally { material.free(); }
  } finally { wrap.fill(0); }
}

export async function startAccountOwner(auth: AuthServices, locks: LeaseProvider, parent: AbortSignal, sync?: SyncOptions) {
  const session = auth.tokens.getSession();
  if (!trusted(session, auth.now()) || auth.keys.inMemory) throw refused();
  await auth.ensureCrypto();
  const bound = await checkKeys(auth);
  const generation = auth.tokens.getGeneration();
  const lifetime = new AbortController();
  const abort = () => lifetime.abort();
  const signal = AbortSignal.any([parent, lifetime.signal]);
  const identity = async () => {
    if (signal.aborted || auth.tokens.getGeneration() !== generation ||
        auth.tokens.getSession() !== session || auth.keys.inMemory) return null;
    const [saved, identity, keys, wrap] = await Promise.all([
      auth.keys.loadSession(), auth.keys.loadIdentity(), auth.keys.loadKeys(), auth.keys.loadWrapKey(),
    ]);
    const proof = await cryptoKeyProof(wrap, bound.keys);
    // Evaluate both expiries at the same instant after all asynchronous reads.
    const now = auth.now();
    if (Date.parse(session.expiresAt) <= now) {
      if (saved?.token === session.token && auth.tokens.getSession() === session) await auth.tokens.clear();
      return null;
    }
    return proof.every((byte, index) => byte === bound.proof[index]) && trusted(saved, now) &&
      saved.token === session.token && saved.accountId === session.accountId &&
      saved.deviceId === session.deviceId && saved.expiresAt === session.expiresAt && identity?.accountId === session.accountId &&
      identity.deviceId === session.deviceId && identity.email === session.email && wrap && keys?.length === bound.keys.length &&
      keys.every((byte, index) => byte === bound.keys[index]) ? session.accountId : null;
  };
  if (!await identity()) throw refused();

  // A network outage leaves the locally authenticated device usable. A refusal
  // or change to this device must fence it before any upload or command.
  const confirm = async () => {
    try {
      const { device } = await auth.api.currentDevice();
      if (device.id !== session.deviceId || device.state !== "trusted" ||
          device.signing_key !== bound.signing ||
          device.agreement_key !== bound.agreement) {
        if (auth.tokens.getSession() === session) await auth.tokens.clear();
        abort();
        throw refused();
      }
    } catch (error) {
      if (error instanceof ApiFailure && (error.status === 401 || error.status === 403)) {
        if (auth.tokens.getSession() === session) await auth.tokens.clear();
        abort();
      }
      throw error;
    }
  };
  try { await confirm(); }
  catch (error) {
    if (!(error instanceof ApiFailure && (error.status === 0 || error.status >= 500 || error.status === 429))) throw refused();
  }
  const loginBinding = await loginProof(session);
  const owner = await startOwner({ profile: session.accountId, identity, locks, signal, loginBinding });
  const unlisten = auth.signedOut.listen(abort);
  const unsubscribe = auth.tokens.subscribe(abort);
  const memory = auth.keys.subscribe(abort);
  let checking = false;
  const watch = setInterval(() => {
    if (checking) return;
    checking = true;
    void identity().then(id => { if (!id) abort(); }, abort).finally(() => { checking = false; });
  }, 2000);
  let expiry: ReturnType<typeof setTimeout>;
  const expire = () => {
    const delay = Date.parse(session.expiresAt) - auth.now();
    if (delay > 0) expiry = setTimeout(expire, Math.min(delay, 2_000_000_000));
    else {
      if (auth.tokens.getSession() === session) void auth.tokens.clear();
      abort();
    }
  };
  let controller: SyncController | undefined;
  function cleanup() {
    clearTimeout(expiry);
    clearInterval(watch);
    unsubscribe();
    memory();
    unlisten();
    controller?.stop();
  }
  owner.signal.addEventListener("abort", cleanup, { once: true });
  try {
    expire();
    await owner.sync(async store => {
      controller = new SyncController(auth, store, {
        ...sync,
        // The process and profile leases are already exclusive.
        lock: hold => hold(),
        exclusive: cycle => owner.sync(async (_, cancelled) => {
          await confirm();
          if (cancelled.aborted || !await identity()) throw refused();
          return cycle();
        }),
      });
      controller.start();
    });
    return owner;
  } catch (error) {
    await owner.stop();
    throw error;
  }
}
