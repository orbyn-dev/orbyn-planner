import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { createAuthServices } from "../state/services/auth";
import { createMemoryKeyStore } from "../data/account/keyStore";
import { promptAccount } from "./ownerAccounts";

it.each(["trusted", "pending"] as const)("renders the existing %s owner prompt without handing credentials to native code", async deviceState => {
  const keys = createMemoryKeyStore();
  const auth = createAuthServices({ keys, fetch: async () => { throw new TypeError("offline"); } });
  const session = { accountId: crypto.randomUUID(), deviceId: crypto.randomUUID(), deviceState, email: "test@example.invalid",
    token: "private-test-session", expiresAt: "2099-01-01T00:00:00.000Z", name: "Fixture" };
  await auth.tokens.set(session);
  const messages: unknown[] = [];
  let visible = false;
  let done!: Promise<boolean>;
  await act(async () => {
    done = promptAccount(auth, new AbortController().signal, async (_, { message }) => {
      messages.push(message);
      if (typeof message.visible === "boolean") visible = message.visible;
      return visible;
    });
  });
  try {
    if (deviceState === "pending") {
      expect(await screen.findByRole("heading", { name: "Approve this device" })).toBeInTheDocument();
    } else {
      await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
      await userEvent.click(await screen.findByRole("button", { name: "Keep on this browser" }));
      expect(await keys.loadSession()).toBeNull();
    }
  } finally {
    visible = false;
    await act(async () => { expect(await done).toBe(false); });
  }
  expect(JSON.stringify(messages)).not.toContain(session.token);
  expect(messages.every(m => Object.keys(m as object).every(k => k === "visible" || k === "kind"))).toBe(true);
});
