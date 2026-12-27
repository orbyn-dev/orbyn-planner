// Separate, native-only build lane. The ordinary Tauri config never references a sidecar.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { contentSecurityPolicy } from "./engine.mjs";

const desktop = fileURLToPath(new URL("../", import.meta.url));
const app = join(desktop, "src-tauri");
const adapter = "orbyn-planner-mcp";
const owner = "orbyn-planner-desktop";
const json = file => JSON.parse(readFileSync(file, "utf8"));

export function plan(os, triple, engine, versions) {
  const targets = {
    win32: ["pc-windows-msvc", "nsis", ".exe", ""],
    darwin: ["apple-darwin", "app", "", "Orbyn Planner.app/Contents/MacOS"],
    linux: ["unknown-linux-gnu", "deb", "", "usr/bin"],
  };
  const target = targets[os];
  if (!target || !["x86_64", "aarch64"].some(arch => triple === arch + "-" + target[0]))
    throw Error("Unsupported native package target");
  const [, bundle, ext, bin] = target;
  const [version] = versions;
  if (versions.length !== 5 || !/^\d+\.\d+\.\d+$/.test(version) || !versions.every(v => v === version))
    throw Error("Package version mismatch");
  if (!engine) throw Error("Set ORBYN_ENGINE_URL to a production HTTPS origin");
  const csp = contentSecurityPolicy(engine, { windows: os === "win32" });
  const base = "target/owner-sidecar/" + adapter;
  const config = {
    mainBinaryName: owner,
    app: { security: { csp, devCsp: csp } },
    bundle: { targets: [bundle], externalBin: [base],
      ...(os === "linux" ? { linux: { deb: { depends: ["libwebkit2gtk-4.1-0", "libgtk-3-0", "libnotify-bin", "libglib2.0-bin", "libdbus-1-3"] } } } : {}) },
  };
  return {
    version, triple, bundle, bin, config,
    contract: "planner-owner/1/bridge/1/mcp/2025-06-18/" + version,
    stage: base + "-" + triple + ext,
    owner: owner + ext, adapter: adapter + ext,
    cargo: ["build", "--release", "--locked", "--target", triple, "-p", adapter, "--features", "owner-package"],
    tauri: ["build", "--target", triple, "--features", "owner-package", "--bundles", bundle,
      "--config", JSON.stringify(config), "--", "--locked"],
  };
}

export function inspect(file, role, contract) {
  if (!lstatSync(file).isFile()) throw Error("Expected regular " + role + " binary");
  const bytes = readFileSync(file);
  if (!bytes.includes(Buffer.from("ORB-PAIR[" + role + ":" + contract + "]")))
    throw Error("Missing or incompatible " + role);
  return createHash("sha256").update(bytes).digest("hex");
}

export function stage(root, p) {
  const src = join(root, "target", p.triple, "release", p.adapter);
  const dest = join(root, p.stage);
  const digest = inspect(src, "adapter", p.contract);
  mkdirSync(dirname(dest), { recursive: true });
  if (existsSync(dest) && !lstatSync(dest).isFile()) throw Error("Unexpected staged file type");
  copyFileSync(src, dest);
  if (inspect(dest, "adapter", p.contract) !== digest) throw Error("Incomplete staging");
}

export function verifyPair(dir, p) {
  return { version: p.version, contract: p.contract, target: p.triple, bundle: p.bundle,
    owner: inspect(join(dir, p.owner), "owner", p.contract),
    adapter: inspect(join(dir, p.adapter), "adapter", p.contract) };
}

function build() {
  if (process.argv.length !== 3 || !["--plan", "--build"].includes(process.argv[2]))
    throw Error("Use --plan or opt in with --build");
  // Planning is read-only and needs no subprocess or installed CLI.
  const os = { win32: "pc-windows-msvc", linux: "unknown-linux-gnu", darwin: "apple-darwin" }[process.platform];
  const arch = { x64: "x86_64", arm64: "aarch64" }[process.arch];
  const triple = arch + "-" + os;
  const engine = process.env.ORBYN_ENGINE_URL;
  const cargoVersion = sub => readFileSync(join(app, sub, "Cargo.toml"), "utf8").match(/^version = "([^"]+)"/m)?.[1];
  const p = plan(process.platform, triple, engine, [json(join(desktop, "package.json")).version,
    json(join(app, "tauri.conf.json")).version, ...["", "bridge", "planner-mcp"].map(cargoVersion)]);
  if (process.argv[2] === "--plan") {
    console.log(JSON.stringify({ target: triple, contract: p.contract, bundle: p.bundle, bin: p.bin, stage: p.stage }));
    return;
  }
  const cli = join(desktop, "node_modules/@tauri-apps/cli/tauri.js");
  if (!existsSync(cli)) throw Error("Missing locked desktop CLI, run npm ci in desktop");
  const host = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(/^host: (\S+)/m)?.[1];
  if (host !== triple) throw Error("Rust and Node native targets must match");
  if (process.env.CARGO_TARGET_DIR || process.env.CARGO_BUILD_TARGET)
    throw Error("Use the default target directory and native toolchain");
  const env = { ...process.env, VITE_ENGINE_URL: engine, CARGO_INCREMENTAL: "0" };
  const run = (exe, args, cwd) => execFileSync(exe, args, { env, cwd, stdio: "inherit", windowsHide: true });
  run("cargo", p.cargo, app);
  stage(app, p);
  run(process.execPath, [cli, ...p.tauri], desktop);
  const out = join(app, "target", triple, "release");
  const bundle = join(out, "bundle", p.bundle === "app" ? "macos" : p.bundle);
  if (p.bundle !== "app" && !readdirSync(bundle).some(f => f.includes(p.version) && f.endsWith(p.bundle === "deb" ? ".deb" : "-setup.exe")))
    throw Error("Expected package missing");
  let dir = p.bundle === "app" ? join(bundle, p.bin) : out;
  if (process.env.PLANNER_EXTRACT_SMOKE === "1" && p.bundle !== "app") {
    const files = readdirSync(bundle).filter(f => f.includes(p.version) && f.endsWith(p.bundle === "deb" ? ".deb" : "-setup.exe"));
    if (files.length !== 1) throw Error("Expected exactly one installer for smoke verification");
    const fixture = mkdtempSync(join(out, "unpacked-"));
    const archive = join(bundle, files[0]);
    if (p.bundle === "deb") run("dpkg-deb", ["--extract", archive, fixture], out);
    else run("7z", ["x", "-o" + fixture, archive], out);
    dir = join(fixture, p.bin);
  }
  const report = verifyPair(dir, p);
  run(join(dir, p.adapter), ["check-package"], dir);
  writeFileSync(join(out, "owner-package.json"), JSON.stringify(report, null, 2) + "\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) build();
