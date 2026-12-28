import { KeyStoreUnavailable, type KeyStore, type SessionOwner, type StoredSession } from "./keyStore";

/**
 * The signed-in session. The token is held in memory and written to IndexedDB (so a reload stays
 * signed in), sent as a Bearer header, and cleared on a 401. It is never put in localStorage or a URL.
 */
export class TokenStore {
  private session: StoredSession | null = null;
  private listeners = new Set<() => void>();
  private generation = 0;
  /** What other tabs said while the saved session was being read: whether an account's session is over. */
  private over: ((accountId: string) => boolean)[] = [];

  constructor(private readonly keys: KeyStore) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSession = (): StoredSession | null => this.session;
  /** Changes whenever this tab's identity is set or cleared, including a cross-tab sign-out. */
  getGeneration = (): number => this.generation;

  /** The token to send, if any. */
  token = (): string | null => this.session?.token ?? null;

  /** Reads the saved session on start-up. A session past its expiry is dropped. */
  async load(now = Date.now()): Promise<StoredSession | null> {
    const generation = this.generation;
    this.over = [];
    let saved: StoredSession | null;
    try {
      saved = await this.keys.loadSession();
    } catch (error) {
      if (generation !== this.generation) return this.session;
      if (error instanceof KeyStoreUnavailable) throw error;
      saved = null;
    }
    // A sign-out or successful sign-in while storage was reading owns the newer identity.
    if (generation !== this.generation) return this.session;
    const read = saved;
    if (read && this.over.some((isOver) => isOver(read.accountId))) saved = null;
    if (saved && new Date(saved.expiresAt).getTime() <= now) {
      const clearingGeneration = this.generation + 1;
      await this.clear(saved);
      if (clearingGeneration !== this.generation) return this.session;
      saved = null;
    }
    this.session = saved;
    this.emit();
    return saved;
  }

  async set(session: StoredSession): Promise<void> {
    await this.put(session, () => this.keys.saveSession(session));
  }

  /** Changes this tab's session. In storage it never replaces another account's, which another tab may have signed in to since. */
  async update(patch: Partial<StoredSession>): Promise<void> {
    if (!this.session) return;
    const next = { ...this.session, ...patch };
    await this.put(next, () => this.keys.updateSession(next));
  }

  private async put(session: StoredSession, save: () => Promise<void>): Promise<void> {
    this.generation += 1;
    this.session = session;
    this.emit();
    try {
      await save();
    } catch {
      // Still signed in for this visit; a reload will ask again.
    }
  }

  /** Another tab ended some account's session. If this tab is still reading the saved one, it must not open with it. */
  rejectLoading(isOver: (accountId: string) => boolean): void {
    this.over.push(isOver);
  }

  /** Drop a retiring runtime's in-memory copy without signing the device out. */
  release(): void {
    this.generation += 1;
    this.session = null;
    this.emit();
  }

  /**
   * Ends this tab's session. In storage only `owner`'s goes (this tab's own unless given): what is there may be another account's by
   * now, so a tab with no session removes nothing.
   */
  async clear(owner: SessionOwner | null = this.session): Promise<void> {
    this.release();
    if (!owner) return;
    try {
      await this.keys.clearSession({ accountId: owner.accountId, deviceId: owner.deviceId });
    } catch {
      // Nothing else to do: memory is already clear.
    }
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
