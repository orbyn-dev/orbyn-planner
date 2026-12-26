import { CommandError } from "../../core/planner/commands";
import type { PlannerCommands } from "../../core/planner/types";
import type { StoredSession } from "../../data/account/keyStore";
import { digestOf } from "../../data/local/bridge";
import type { AuthServices } from "./auth";

export const loginProof = (session: StoredSession) =>
  digestOf(["planner-owner-v1", session.accountId, session.deviceId, session.token]);

/** Ordinary desktop windows share the owner's pairing boundary. Never take
 * identity from MCP arguments or send the local proof through the mailbox. */
export function signedInBridge(commands: PlannerCommands, auth: AuthServices): Pick<PlannerCommands, "dispatch"> {
  const session = auth.tokens.getSession();
  const generation = auth.tokens.getGeneration();
  return {
    async dispatch(call, signal) {
      if (!session || !session.token || session.accountId !== commands.profileId || session.deviceState !== "trusted")
        throw new CommandError("unavailable");
      const changed = new AbortController();
      const unsubscribe = auth.tokens.subscribe(() => changed.abort());
      const live = AbortSignal.any([signal, changed.signal]);
      const verify = async () => {
        const saved = await auth.keys.loadSession();
        if (live.aborted || auth.keys.inMemory || auth.tokens.getGeneration() !== generation ||
            auth.tokens.getSession() !== session || !saved || saved.accountId !== session.accountId ||
            saved.deviceId !== session.deviceId || saved.token !== session.token || saved.deviceState !== "trusted" ||
            saved.expiresAt !== session.expiresAt || !(Date.parse(saved.expiresAt) > auth.now()))
          throw new CommandError("grant_revoked");
      };
      try {
        const proof = await loginProof(session);
        await verify();
        const result = await commands.dispatch(call, live, proof);
        await verify();
        return result;
      } finally { unsubscribe(); }
    },
  };
}
