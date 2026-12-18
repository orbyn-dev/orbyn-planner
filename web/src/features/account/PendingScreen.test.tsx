import { StrictMode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiFailure, plainMessage } from "../../core/account/errors";
import { createAuthApi } from "../../data/remote/auth";
import { AuthProvider } from "../../state/account";
import { createRig } from "../../testing/authRig";
import { UiProvider } from "../../ui/product/UiProvider";
import { AuthGate } from "./AuthGate";
import { PendingScreen } from "./PendingScreen";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("approval email API", () => {
  it("posts sendApprovalEmail and verifyApprovalEmail with Bearer auth and hardened fetch options", async () => {
    const doFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ email: "a@b.co", trusted_devices: 2, state: "trusted" }));
    const api = createAuthApi({
      baseUrl: "https://engine.test",
      fetch: doFetch,
      token: () => "tok-pending",
      onUnauthorized: vi.fn(),
    });
    const signal = new AbortController().signal;

    await api.sendApprovalEmail("code", signal);
    await api.sendApprovalEmail("link", signal);
    const verified = await api.verifyApprovalEmail("01234567", signal);

    expect(verified).toEqual({ email: "a@b.co", trusted_devices: 2, state: "trusted" });
    expect(doFetch.mock.calls.map(([url, init]) => [url, init?.body])).toEqual([
      ["https://engine.test/v1/devices/approval-email", '{"method":"code"}'],
      ["https://engine.test/v1/devices/approval-email", '{"method":"link"}'],
      ["https://engine.test/v1/devices/approval-email/verify", '{"code":"01234567"}'],
    ]);
    for (const [, init] of doFetch.mock.calls) {
      expect(init).toMatchObject({
        method: "POST",
        headers: { authorization: "Bearer tok-pending", "content-type": "application/json" },
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "strict-origin",
        signal,
      });
    }
  });
});

describe("PendingScreen email approval", () => {
  it("sends an 8-digit code when clicked and reveals the code input", async () => {
    const { d } = await createRig();
    const send = vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue();

    render(
      <AuthProvider services={d.services}>
        <PendingScreen />
      </AuthProvider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Email an 8-digit code" }));

    expect(send).toHaveBeenCalledWith("code", expect.any(AbortSignal));
    const input = await screen.findByLabelText("8-digit email code");
    expect(input).toBeVisible();
    expect(input).toHaveAttribute("autocomplete", "one-time-code");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(screen.getByRole("button", { name: "Approve this device" })).toBeDisabled();
  });

  it("verifies a valid 8-digit code, refreshes the real session, and enters Planner once server reports trusted", async () => {
    const { d } = await createRig();
    vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue();
    const verify = vi.spyOn(d.services.api, "verifyApprovalEmail").mockImplementation(async () => {
      // Simulate the updated engine marking the device trusted on verification.
      d.device.state = "trusted";
      return { email: d.session.email, trusted_devices: 2, state: "trusted" };
    });

    render(
      <UiProvider>
        <AuthProvider services={d.services}>
          <AuthGate>
            <div data-testid="planner-ready">Planner opened</div>
          </AuthGate>
        </AuthProvider>
      </UiProvider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Email an 8-digit code" }));
    const input = await screen.findByLabelText("8-digit email code");
    await userEvent.type(input, "01234567");
    await userEvent.click(screen.getByRole("button", { name: "Approve this device" }));

    expect(verify).toHaveBeenCalledWith("01234567", expect.any(AbortSignal));
    expect(await screen.findByTestId("planner-ready")).toBeVisible();
    expect(d.services.tokens.getSession()?.deviceState).toBe("trusted");
  });

  it("invokes an explicit onRefresh callback after verify succeeds", async () => {
    const { d } = await createRig();
    vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue();
    const verify = vi.spyOn(d.services.api, "verifyApprovalEmail").mockResolvedValue({
      email: d.session.email,
      trusted_devices: 2,
    });
    const onRefresh = vi.fn().mockResolvedValue(true);

    render(
      <AuthProvider services={d.services}>
        <PendingScreen onRefresh={onRefresh} />
      </AuthProvider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Email an 8-digit code" }));
    await userEvent.type(await screen.findByLabelText("8-digit email code"), "87654321");
    await userEvent.click(screen.getByRole("button", { name: "Approve this device" }));

    expect(verify).toHaveBeenCalledWith("87654321", expect.any(AbortSignal));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("shows an accessible error on send failure and enforces 429 cooldown", async () => {
    const { d } = await createRig();
    vi.spyOn(d.services.api, "sendApprovalEmail").mockRejectedValue(
      new ApiFailure("too_many_attempts", 429, plainMessage("too_many_attempts"), "", null, 45),
    );

    render(
      <AuthProvider services={d.services}>
        <PendingScreen />
      </AuthProvider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Email an 8-digit code" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Too many attempts/);
    expect(screen.getByRole("button", { name: "Email an 8-digit code" })).toBeDisabled();
  });

  it("shows an accessible error on verify failure without crashing", async () => {
    const { d } = await createRig();
    vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue();
    vi.spyOn(d.services.api, "verifyApprovalEmail").mockRejectedValue(
      new ApiFailure("invalid_email_code", 400, plainMessage("invalid_email_code")),
    );

    render(
      <AuthProvider services={d.services}>
        <PendingScreen />
      </AuthProvider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Email an 8-digit code" }));
    await userEvent.type(await screen.findByLabelText("8-digit email code"), "11112222");
    await userEvent.click(screen.getByRole("button", { name: "Approve this device" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That code didn’t work.");
    expect(d.services.tokens.getSession()?.deviceState).toBe("pending");
  });

  it("strips formatting when pasting or typing a formatted 8-digit code", async () => {
    const { d } = await createRig();
    vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue();
    const verify = vi.spyOn(d.services.api, "verifyApprovalEmail").mockResolvedValue({
      email: d.session.email,
      trusted_devices: 2,
    });
    const onRefresh = vi.fn().mockResolvedValue(true);

    render(
      <AuthProvider services={d.services}>
        <PendingScreen onRefresh={onRefresh} />
      </AuthProvider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Email an 8-digit code" }));
    const input = await screen.findByLabelText("8-digit email code");
    expect(input).toHaveFocus();
    await userEvent.type(input, "1234-5678");
    await userEvent.click(screen.getByRole("button", { name: "Approve this device" }));

    expect(verify).toHaveBeenCalledWith("12345678", expect.any(AbortSignal));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("keeps device pending and shows a status notice when server still reports pending after verify", async () => {
    const { d } = await createRig();
    vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue();
    vi.spyOn(d.services.api, "verifyApprovalEmail").mockResolvedValue({
      email: d.session.email,
      trusted_devices: 1,
      state: "pending",
    });

    render(
      <AuthProvider services={d.services}>
        <PendingScreen />
      </AuthProvider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Email an 8-digit code" }));
    await userEvent.type(await screen.findByLabelText("8-digit email code"), "12345678");
    await userEvent.click(screen.getByRole("button", { name: "Approve this device" }));

    expect(await screen.findByText(/Still waiting for approval/)).toBeVisible();
    expect(d.services.tokens.getSession()?.deviceState).toBe("pending");
  });
});

it("reconciles a lost email response after Strict Mode replay", async () => {
  const { d } = await createRig();
  vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue();
  const verify = vi.spyOn(d.services.api, "verifyApprovalEmail").mockImplementation(async () => {
    d.device.state = "trusted";
    throw new Error("lost");
  });
  render(<StrictMode><UiProvider><AuthProvider services={d.services}>
    <AuthGate><div>Planner opened</div></AuthGate>
  </AuthProvider></UiProvider></StrictMode>);
  await userEvent.click(await screen.findByRole("button", { name: "Email an 8-digit code" }));
  await userEvent.type(await screen.findByLabelText("8-digit email code"), "01234567");
  await userEvent.click(screen.getByRole("button", { name: "Approve this device" }));
  expect(await screen.findByText("Planner opened")).toBeVisible();
  expect(verify).toHaveBeenCalledTimes(1);
});

it.each([
  ["denied", new ApiFailure("forbidden", 403, "denied")],
  ["invalid JSON", new SyntaxError("invalid response")],
])("blocks a saved grant on %s during startup", async (_, error) => {
  const { a } = await createRig();
  vi.spyOn(a.services.api, "currentDevice").mockRejectedValueOnce(error);
  render(<UiProvider><AuthProvider services={a.services}>
    <AuthGate><div>Planner opened</div></AuthGate>
  </AuthProvider></UiProvider>);
  expect(await screen.findByRole("button", { name: "Retry" })).toBeVisible();
  expect(screen.queryByText("Planner opened")).toBeNull();
});

it("retains local Planner access during a transport outage", async () => {
  const { a } = await createRig();
  vi.spyOn(a.services.api, "currentDevice").mockRejectedValue(new ApiFailure("network", 0, "offline"));
  render(<UiProvider><AuthProvider services={a.services}>
    <AuthGate><div>Planner opened</div></AuthGate>
  </AuthProvider></UiProvider>);
  expect(await screen.findByText("Planner opened")).toBeVisible();
});
