// Regenerates src-tauri/icons. Windows and Linux use app-icon.svg, which fills its canvas. macOS uses
// app-icon-macos.svg, which keeps the margin the Dock expects, so its icon matches other apps in size.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
const icons = join(root, "src-tauri", "icons");

function generate(source, output) {
  const result = spawnSync(process.execPath, [cli, "icon", join(root, source), "--output", output], { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`tauri icon failed for ${source}.`);
}

const work = mkdtempSync(join(tmpdir(), "orbyn-planner-icons-"));
try {
  generate("app-icon.svg", join(work, "desktop"));
  generate("app-icon-macos.svg", join(work, "macos"));
  // The CLI also writes android/ and ios/ folders, which this app does not use.
  for (const entry of readdirSync(join(work, "desktop"), { withFileTypes: true })) {
    if (entry.isFile()) copyFileSync(join(work, "desktop", entry.name), join(icons, entry.name));
  }
  copyFileSync(join(work, "macos", "icon.icns"), join(icons, "icon.icns"));
} finally {
  rmSync(work, { recursive: true, force: true });
}
