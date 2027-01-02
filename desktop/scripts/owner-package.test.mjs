import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { plan, stage, verifyPair } from "./owner-package.mjs";

const engine = "https://engine.example.invalid";
const versions = Array(5).fill("0.1.0");
const target = fileURLToPath(new URL("../src-tauri/target/", import.meta.url));
for (const [os, triple, bundle, bin] of [
  ["win32","x86_64-pc-windows-msvc","nsis",""],
  ["darwin","x86_64-apple-darwin","app","Orbyn Planner.app/Contents/MacOS"],
  ["darwin","aarch64-apple-darwin","app","Orbyn Planner.app/Contents/MacOS"],
  ["linux","x86_64-unknown-linux-gnu","deb","usr/bin"],
]) {
  test("locked native staging, mismatch and interrupted recovery on " + triple, () => {
    const p = plan(os, triple, engine, versions);
    assert.equal(p.bundle,bundle);
    assert.equal(p.bin,bin);
    assert.ok(p.cargo.includes("--locked") && p.tauri.includes("--locked"));
    assert.deepEqual(p.config.bundle.externalBin, ["target/owner-sidecar/orbyn-planner-mcp"]);
    assert.equal(p.stage, p.config.bundle.externalBin[0] + "-" + triple + (os === "win32" ? ".exe" : ""));
    assert.ok(p.tauri.includes("owner-package"));
    const directives = p.config.app.security.csp.split(";").map(part => part.trim().split(/\s+/));
    const allowing = directives.filter(([, ...sources]) => sources.some(source => source === "http://ipc.localhost")).map(([name]) => name);
    assert.deepEqual(allowing, os === "win32" ? ["connect-src"] : []);
    mkdirSync(target, { recursive: true });
    const root = mkdtempSync(join(target, "package-fixture-"));
    try {
      const release = join(root, "target", triple, "release");
      mkdirSync(release, { recursive: true });
      const source = join(release, p.adapter);
      writeFileSync(source, "ORB-PAIR[adapter:older]");
      assert.throws(() => stage(root,p), /incompatible/);
      writeFileSync(source, "ORB-PAIR[adapter:" + p.contract + "]");
      stage(root,p);
      const installed = join(root,"synthetic",bin);
      mkdirSync(installed,{ recursive:true });
      writeFileSync(join(installed,p.adapter),readFileSync(join(root,p.stage)));
      assert.throws(() => verifyPair(installed,p));
      writeFileSync(join(installed,p.owner),"ORB-PAIR[owner:" + p.contract + "]");
      const first = verifyPair(installed,p);
      writeFileSync(join(root,p.stage),"partial");
      stage(root,p);
      assert.deepEqual(readFileSync(join(root,p.stage)),readFileSync(source));
      assert.deepEqual(verifyPair(installed,p),first);
    } finally { rmSync(root,{recursive:true,force:true}); }
  });
}
test("ordinary config stays independent, refuse mixed versions, cross builds and local engines", () => {
  const ordinary = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json",import.meta.url)));
  assert.equal(ordinary.bundle.externalBin,undefined);
  const triple = "x86_64-unknown-linux-gnu";
  assert.throws(() => plan("win32",triple,engine,versions));
  assert.throws(() => plan("linux",triple,engine,[...versions.slice(1),"0.2.0"]));
  assert.throws(() => plan("linux",triple,"http://localhost:8080",versions));
});
