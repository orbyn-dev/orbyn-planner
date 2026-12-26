// Rust integration test peer. All storage is ephemeral, even on a developer desktop.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { registerHooks } from "node:module";
import { createInterface } from "node:readline";
globalThis.indexedDB = new IDBFactory();
registerHooks({
  resolve(name, context, next) {
    return next(name.startsWith(".") && !name.endsWith(".ts") ? name + ".ts" : name, context);
  },
});
const { LocalStore } = await import("../src/data/local/LocalStore.ts");
const store = new LocalStore({ broadcast: false });
await store.ready;
await store.flush();
await store.applyRemote([{ type: "tag", id: "b01cd126-640d-48b5-8929-cef11aa28901",
  fields: { name: "Fixture", colour: "c1", deletedAt: null } }]);
// Node 22 has no Web Locks. This private, single-process test peer owns its
// disposable IDBFactory. The browser runtime requires a real exclusive lease.
store.close();
const { startOwner } = await import("../src/state/services/plannerOwner.ts");
const owner = await startOwner({
  profile: "device", identity: async () => "device",
  locks: { request: (name, _options, run) => run({ name }) },
});
// Keep the same editor projection mounted for the whole cross-application test.
// Only this fixture's private stdin accepts test operations.
const { editorStore } = await import("../src/state/services/editorStore.ts");
const editor = editorStore(owner.binding, message => owner.editor(owner.binding, message, async () => true));
await editor.ready;
let requests = 0;
async function dispatch(input) {
  if (input.fixture === "snapshot" || input.fixture === "complete") {
    await editor.refreshEditor();
    if (input.fixture === "complete") {
      const task = editor.getState().tasks[0];
      editor.commands.ui.complete(task.id, task.checklist[0].id, true);
      await editor.flush();
      if (editor.getState().persistence.status !== "ok") throw new Error("editor write failed");
    }
    return { tasks: editor.getState().tasks, requests };
  }
  if (input.action !== "pair" && input.action !== "revoke") requests++;
  return owner.dispatch(input, new AbortController().signal);
}
for await (const message of createInterface({ input: process.stdin })) {
  try {
    const reply = await dispatch(JSON.parse(message));
    console.log(JSON.stringify(reply));
  } catch (error) {
    console.log(JSON.stringify({ error: error.code ?? "fixture_failed" }));
  }
}
editor.close();
await owner.stop();
