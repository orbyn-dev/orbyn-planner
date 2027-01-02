import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("the owner capability has only the local mailbox", () => {
  const read = path => JSON.parse(readFileSync(new URL("../src-tauri/" + path, import.meta.url), "utf8"));
  const capability = read("capabilities/planner-owner.json");
  assert.deepEqual(capability.windows, ["planner-owner"]);
  assert.equal(capability.local, true);
  assert.equal("remote" in capability, false);
  assert.deepEqual(capability.permissions, ["allow-planner-bridge"]);
  assert.deepEqual(read("tauri.conf.json").app.security.capabilities, ["main", "planner-owner"]);
});

test("startup and titlebar capabilities stay confined to the local main window", () => {
  const capability = JSON.parse(readFileSync(new URL("../src-tauri/capabilities/main.json", import.meta.url), "utf8"));
  assert.deepEqual(capability.windows, ["main"]);
  assert.equal(capability.local, true);
  assert.equal("remote" in capability, false);
  assert.deepEqual(new Set(capability.permissions), new Set([
    "allow-open-link", "allow-save-export", "allow-desktop-shell", "allow-show-window",
    "allow-planner-bridge",
    "allow-engineering-connect", "allow-engineering-snapshot", "allow-engineering-disconnect",
    "allow-assistant-status",
    "allow-assistant-connect",
    "allow-assistant-models",
    "allow-assistant-choose-model",
    "allow-assistant-disconnect",
    "allow-assistant-send",
    "allow-assistant-tool-result",
    "allow-assistant-stop",
    "core:window:allow-start-dragging", "core:window:allow-internal-toggle-maximize",
  ]));
});
