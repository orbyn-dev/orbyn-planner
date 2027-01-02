import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AssistantContext } from "../../state/assistantIdentity";
import { DEFAULT_ASSISTANT } from "../../state/assistantProfile";
import { assistantShell } from "../../testing/assistantShell";
import { ModelSettings } from "./ModelSettings";

afterEach(() => vi.unstubAllGlobals());
const key = "test-secret-marker";
const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

it("never keeps the key in the page", async () => {
  const shell = assistantShell();
  shell.invoke.mockResolvedValueOnce({ provider: null, model: null, connected: false })
    .mockRejectedValueOnce(key);
  render(<AssistantContext value={{ ...DEFAULT_ASSISTANT, name: "Ada" }}><ModelSettings /></AssistantContext>);
  await screen.findByText("Ada’s four starter questions work without a model.");
  pick("Provider", "openai");
  const input = screen.getByLabelText("API key");
  expect(input).toHaveAttribute("type", "password");
  expect(input).toHaveAttribute("autocomplete", "off");
  expect(input).toHaveAttribute("spellcheck", "false");
  pick("API key", "  " + key + " ");
  click("Save");
  expect(input).toHaveValue("");
  expect(shell.calls("assistant_connect")).toEqual([{ provider: "openai", secret: key }]);
  expect(await screen.findByRole("alert")).toHaveTextContent("OpenAI couldn’t answer.");
  expect(document.body.innerHTML + location.href + JSON.stringify([localStorage, sessionStorage])).not.toContain(key);
});

it("uses the returned list, waits for a model and removes the saved key", async () => {
  const shell = assistantShell();
  const models = Array.from({ length: 512 }, (_, i) => "m" + i);
  shell.invoke.mockResolvedValueOnce({ provider: null, model: null, connected: false })
    .mockResolvedValueOnce(models).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
  render(<ModelSettings />);
  await screen.findByLabelText("Provider");
  pick("Provider", "deepseek");
  pick("API key", key);
  click("Save");
  await screen.findByText("Saved on this computer");
  expect(document.body.innerHTML).not.toContain(key);
  expect(screen.getByLabelText("Model")).toHaveValue("");
  expect(shell.calls("assistant_choose_model")).toHaveLength(0);
  pick("Model", "m511");
  await waitFor(() => expect(screen.getByLabelText("Model")).toHaveValue("m511"));
  expect(shell.calls("assistant_choose_model")).toEqual([{ model: "m511" }]);
  click("Remove");
  await screen.findByText("Orb’s four starter questions work without a model.");
  expect(shell.calls("assistant_disconnect")).toHaveLength(1);
});

it("keeps the old key if a replacement provider fails", async () => {
  const shell = assistantShell();
  shell.invoke.mockResolvedValueOnce({ provider: "anthropic", model: "m", connected: true })
    .mockResolvedValueOnce(["m"]).mockRejectedValueOnce("Offline");
  render(<ModelSettings />);
  await screen.findByText("Saved on this computer");
  pick("Provider", "local");
  expect(screen.getByText(/replace.*Anthropic key/)).toBeVisible();
  expect(screen.getByText("Your messages stay on this computer.")).toBeVisible();
  pick("Address", "http://localhost:11434");
  click("Connect");
  await screen.findByText("Couldn’t reach the server on this computer.");
  expect(shell.calls("assistant_disconnect")).toHaveLength(0);
  pick("Provider", "anthropic");
  expect(screen.getByText("Saved on this computer")).toBeVisible();
  expect(screen.getByLabelText("Model")).toHaveValue("m");
});

it("shows only chats in browser settings", () => {
  const { container } = render(<ModelSettings />);
  expect(container).toBeEmptyDOMElement();
});
