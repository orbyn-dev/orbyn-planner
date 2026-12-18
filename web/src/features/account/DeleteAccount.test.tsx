import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deletionNotice } from "../../state/deletionNotice";
import { DeleteAccountRow } from "./DeleteAccount";
import { DeletionBanner } from "./DeletionBanner";

const cancel = vi.fn();
const showToast = vi.fn();
const auth = vi.hoisted(() => ({
  current: null as unknown,
}));
vi.mock("../../state/services/flows", () => ({ cancelDeletion: (...a: unknown[]) => cancel(...a) }));
vi.mock("../../state/account", () => ({ useAuth: () => auth.current }));
vi.mock("../../ui/product/UiProvider", () => ({ useUi: () => ({ showToast }) }));

const currentDevice = vi.fn();
const setAuth = (deviceState: "trusted" | "pending") => {
  auth.current = {
    services: { api: { currentDevice: () => currentDevice() } },
    session: { accountId: "a", deviceId: "d", deviceState, email: "sam@example.com", name: "Sam", token: "t", expiresAt: "2099-01-01T00:00:00Z" },
    overlay: null,
  };
};

beforeEach(() => {
  cancel.mockReset();
  showToast.mockReset();
  currentDevice.mockReset();
  currentDevice.mockResolvedValue({ totp_enabled: false, deletion_scheduled_at: null });
  deletionNotice.set(null);
  setAuth("trusted");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  deletionNotice.set(undefined);
});

describe("the Delete account handoff row (#settings-privacy)", () => {
  it("links to account.orbyn.dev/delete-account in a new tab with noopener noreferrer", () => {
    render(<DeleteAccountRow />);
    expect(screen.getByText("Delete account")).toBeInTheDocument();
    expect(screen.getByText("Deletes your Orbyn account across every app")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Delete account ↗" });
    expect(link).toHaveAttribute("href", "https://account.orbyn.dev/delete-account");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveStyle({ color: "var(--red)" });
  });

  it("uses VITE_ACCOUNT_URL when overridden", () => {
    vi.stubEnv("VITE_ACCOUNT_URL", "https://account-staging.orbyn.dev/");
    render(<DeleteAccountRow />);
    const link = screen.getByRole("link", { name: "Delete account ↗" });
    expect(link).toHaveAttribute("href", "https://account-staging.orbyn.dev/delete-account");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders nothing when signed out", () => {
    auth.current = { services: {}, session: null, overlay: null };
    const { container } = render(<DeleteAccountRow />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("a Cancel deletion that failed", () => {
  const failing = () => cancel.mockRejectedValueOnce(new Error("offline"));

  it("the banner stays amber, says nothing changed in red, and the button becomes Try again", async () => {
    deletionNotice.set(new Date(Date.now() + 5 * 86_400_000).toISOString());
    failing();
    render(<DeletionBanner />);
    const banner = screen.getByRole("status", { name: "Account deletion" });
    await userEvent.click(within(banner).getByRole("button", { name: "Cancel deletion" }));
    expect(await within(banner).findByRole("alert")).toHaveTextContent("Couldn’t cancel deletion. Nothing changed, so it is still scheduled.");
    expect(banner).toHaveClass("warn");
    expect(within(banner).getAllByRole("button")).toHaveLength(1);
    cancel.mockResolvedValueOnce(undefined);
    await userEvent.click(within(banner).getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => expect(screen.queryByRole("status", { name: "Account deletion" })).toBeNull()); // cancelled: the banner is gone
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenCalledWith("Deletion cancelled. Your account stays as it is.");
  });

  it("the Settings row says it too, in place of its small text, and reads Try again", async () => {
    deletionNotice.set("2026-11-14T09:00:00.000Z");
    failing();
    render(<DeleteAccountRow />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel deletion" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t cancel deletion. Nothing changed, so it is still scheduled.");
    expect(screen.queryByText("Everything still works until then. Cancel any time.")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });
});

describe("the banner and the row while a deletion is scheduled", () => {
  it("the banner has only Cancel deletion, which reads Cancelling… while it works", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    deletionNotice.set(new Date(Date.now() + 5 * 86_400_000).toISOString());
    cancel.mockReturnValue(new Promise(() => undefined));
    render(<DeletionBanner />);
    const banner = screen.getByRole("status", { name: "Account deletion" });
    expect(within(banner).getAllByRole("button")).toHaveLength(1); // no "Sign in again", no extra controls
    await userEvent.click(within(banner).getByRole("button", { name: "Cancel deletion" }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(450)));
    expect(within(banner).getByRole("button", { name: "Cancelling…" })).toBeDisabled();
  });

  it("the row becomes the date and says everything still works", () => {
    deletionNotice.set("2026-11-14T09:00:00.000Z");
    render(<DeleteAccountRow />);
    expect(screen.getByText(/^Deletion scheduled for \w+ 14 November$/)).toBeInTheDocument();
    expect(screen.getByText("Everything still works until then. Cancel any time.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel deletion" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Delete account ↗" })).toBeNull();
  });
});
