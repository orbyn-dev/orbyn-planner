import { afterEach, describe, expect, it, vi } from "vitest";
import { accountHost, accountPageUrl, accountUrl, type AccountPage } from "./site";

afterEach(() => vi.unstubAllEnvs());

describe("accountUrl", () => {
  it("defaults to https://account.orbyn.dev when unset", () => {
    expect(accountUrl()).toBe("https://account.orbyn.dev");
  });

  it("falls back to the default when VITE_ACCOUNT_URL is empty or blank", () => {
    vi.stubEnv("VITE_ACCOUNT_URL", "");
    expect(accountUrl()).toBe("https://account.orbyn.dev");

    vi.stubEnv("VITE_ACCOUNT_URL", "   ");
    expect(accountUrl()).toBe("https://account.orbyn.dev");
  });

  it("uses VITE_ACCOUNT_URL with and without trailing slashes", () => {
    vi.stubEnv("VITE_ACCOUNT_URL", "https://account-staging.orbyn.dev");
    expect(accountUrl()).toBe("https://account-staging.orbyn.dev");

    vi.stubEnv("VITE_ACCOUNT_URL", "https://account-staging.orbyn.dev/");
    expect(accountUrl()).toBe("https://account-staging.orbyn.dev");

    vi.stubEnv("VITE_ACCOUNT_URL", "https://account-staging.orbyn.dev///");
    expect(accountUrl()).toBe("https://account-staging.orbyn.dev");
  });
});

describe("accountPageUrl", () => {
  const pages: readonly AccountPage[] = [
    "/protection",
    "/protection/two-factor",
    "/devices",
    "/delete-account",
    "/sign-in",
    "/sign-up",
    "/cancel-deletion",
    "/delete-unused",
  ];

  it("builds canonical paths against the default account portal", () => {
    for (const page of pages) {
      expect(accountPageUrl(page)).toBe(`https://account.orbyn.dev${page}`);
    }
  });

  it("builds canonical paths against an overridden account portal without double slashes", () => {
    vi.stubEnv("VITE_ACCOUNT_URL", "https://account-staging.orbyn.dev/");
    for (const page of pages) {
      expect(accountPageUrl(page)).toBe(`https://account-staging.orbyn.dev${page}`);
    }
  });
});

describe("accountHost", () => {
  it("returns the default or overridden host", () => {
    expect(accountHost()).toBe("account.orbyn.dev");

    vi.stubEnv("VITE_ACCOUNT_URL", "https://account-staging.orbyn.dev/");
    expect(accountHost()).toBe("account-staging.orbyn.dev");
  });
});
