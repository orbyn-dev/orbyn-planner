/** Repeatable titlebar layout regression using an existing Chromium and disposable synthetic contexts. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { resolve, join, extname, sep } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { dist: { type: "string" }, browser: { type: "string" }, out: { type: "string" } } });
if (!values.dist || !values.browser || !values.out) throw new Error("Pass --dist build/directory --browser existing/chromium --out result.json");
const dist = resolve(values.dist), output = resolve(values.out);
await mkdir(resolve(output, ".."), { recursive: true });
const stylesheet = (await readFile(join(dist, "index.html"), "utf8")).match(/href="([^"]+\.css)"/)?.[1];
assert.ok(stylesheet, "The production build must contain a stylesheet");
const server = createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/__public") {
      response.setHeader("Content-Type", "text/html");
      response.end(`<!doctype html><html data-titlebar="windows"><head><link rel="stylesheet" href="${stylesheet}"></head><body><header class="desktop-titlebar">Window controls</header><div id="root"><section class="public-page"><div class="public"><h1>Synthetic account page</h1></div></section></div></body></html>`);
      return;
    }
    const file = resolve(dist, `.${path}`);
    if (!file.startsWith(dist + sep)) { response.writeHead(403).end(); return; }
    let bytes, extension = extname(file);
    try { bytes = await readFile(file); } catch { bytes = await readFile(join(dist, "index.html")); extension = ".html"; }
    response.setHeader("Content-Type", ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".woff2": "font/woff2", ".woff": "font/woff" })[extension] ?? "application/octet-stream");
    response.end(bytes);
  } catch (error) { response.writeHead(500).end(String(error)); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(join(resolve(output, ".."), "synthetic-chromium-"));
const chrome = spawn(values.browser, ["--headless", "--disable-gpu", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
let socket;
const results = [];
try {
  const endpoint = await new Promise((done, reject) => {
    let text = "";
    const timeout = setTimeout(() => reject(new Error("Chromium did not expose DevTools")), 20000);
    chrome.once("error", error => { clearTimeout(timeout); reject(error); });
    chrome.stderr.on("data", bytes => { text += bytes; const found = text.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (found) { clearTimeout(timeout); done(found[1]); } });
  });
  socket = new WebSocket(endpoint);
  await new Promise((done, reject) => { socket.addEventListener("open", done, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  let serial = 0;
  const pending = new Map(), events = new Set();
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data), request = pending.get(message.id);
    if (request) { pending.delete(message.id); clearTimeout(request.timeout); if (message.error) request.reject(new Error(JSON.stringify(message.error))); else request.done(message.result); }
    else for (const handler of events) handler(message);
  });
  const send = (method, params = {}, sessionId) => new Promise((done, reject) => {
    const id = ++serial, timeout = setTimeout(() => { pending.delete(id); reject(new Error(`DevTools timeout: ${method}`)); }, 20000);
    pending.set(id, { done, reject, timeout }); socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const evaluate = async (sessionId, expression) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  // Navigate through the real shell so the page action and compact calendar match the available width.
  const macLayout = async (sessionId, page, width, pinned) => {
    const layout = await evaluate(sessionId, `(async () => {
      const page = ${JSON.stringify(page)};
      document.querySelector('.shell-tab[href="/' + page + '"]').click();
      const deadline = Date.now() + 5000;
      const selector = { today: ".today-head", tasks: ".tasks-head", calendar: ".cv-head", projects: ".pg-head" }[page];
      const frame = () => new Promise(requestAnimationFrame);
      while (!document.querySelector(selector) || (page !== "today" && !document.querySelector(".view-pills"))) {
        if (Date.now() > deadline) throw Error("Missing page controls on " + page);
        await frame();
      }
      await document.fonts.ready;
      await frame();
      await frame();
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const heading = box(selector + " h1");
      const tabs = box(".shell-tabs"), brand = box(".shell-brand"), tools = box(".bar-main");
      const selected = document.querySelector(".view-pills [aria-checked=true]");
      return {
        headerHeight: box(".topbar").height, tabsHeight: tabs.height, tabLeft: tabs.left, titleLeft: heading.left,
        labels: [...document.querySelectorAll(".shell-tab .lbl")].filter(el => el.getBoundingClientRect().width > 0).length,
        icons: [...document.querySelectorAll(".shell-tab .ic")].filter(el => el.getBoundingClientRect().width === 14).length,
        brandVisible: brand.width > 0, fits: tabs.right <= (brand.width ? brand.left : tools.left)
          && brand.right <= tools.left && tools.right <= innerWidth && box(".bar-controls").right <= tabs.left,
        titleSize: getComputedStyle(document.querySelector(selector + " h1")).fontSize,
        rowHeight: box(selector).height, titleTop: heading.top,
        switchHeight: selected?.getBoundingClientRect().height,
        sameSelection: !selected || getComputedStyle(selected).backgroundColor === getComputedStyle(document.querySelector(".shell-tab[aria-current]")).backgroundColor,
        actionHeight: document.querySelector(".bar-main .ghost")?.getBoundingClientRect().height,
      };
    })()`);
    const context = JSON.stringify({ page, width, pinned, layout });
    assert.equal(layout.headerHeight, 44, context);
    assert.equal(layout.tabsHeight, 28, context);
    assert.equal(layout.labels, 4, context);
    assert.equal(layout.icons, 4, context);
    assert.equal(layout.brandVisible, width >= 1100, context);
    assert.ok(layout.fits, context);
    assert.equal(layout.titleSize, "17px", context);
    assert.equal(layout.rowHeight, 48, context);
    assert.equal(layout.titleTop, 57, context);
    if (pinned) assert.ok(Math.abs(layout.tabLeft - layout.titleLeft) <= 4, context);
    if (page !== "today") assert.equal(layout.switchHeight, 24, context);
    assert.ok(layout.sameSelection, context);
    if (page === "calendar" || page === "projects") assert.equal(layout.actionHeight, 28, context);
    return layout;
  };
  for (const mode of ["windows", "mac", "browser"]) for (const width of mode === "mac" ? [900, 1100, 1280] : [900, 1280]) for (const pinned of [true, false]) for (const theme of ["light", "dark", "dim"]) {
    const { browserContextId } = await send("Target.createBrowserContext");
    try {
      const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      await send("Page.enable", {}, sessionId);
      await send("Emulation.setDeviceMetricsOverride", { width, height: 820, deviceScaleFactor: 1, mobile: false }, sessionId);
      await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('orbyn-planner.local-only','1');localStorage.setItem('orbyn-planner.first-run.local','done');localStorage.setItem('orbyn-planner.sidebar',${JSON.stringify(pinned ? "expanded" : "collapsed")});${mode === "browser" ? "" : `window.__TAURI_INTERNALS__={invoke:async()=>false};Object.defineProperty(navigator,'platform',{value:${JSON.stringify(mode === "mac" ? "MacIntel" : "Win32")}});Object.defineProperty(navigator,'userAgent',{value:${JSON.stringify(mode === "mac" ? "Mozilla/5.0 (Macintosh; Intel Mac OS X)" : "Mozilla/5.0 (Windows NT 10.0)")}});`}` }, sessionId);
      const loaded = new Promise((done, reject) => {
        const timer = setTimeout(() => { events.delete(handler); reject(new Error("Page load timed out")); }, 15000);
        const handler = message => { if (message.sessionId === sessionId && message.method === "Page.loadEventFired") { clearTimeout(timer); events.delete(handler); done(); } };
        events.add(handler);
      });
      await Promise.all([loaded, send("Page.navigate", { url: `${origin}/today` }, sessionId)]);
      await evaluate(sessionId, `(async()=>{const deadline=Date.now()+5000;while(!document.querySelector('.app .side .side-new')||document.getElementById('boot')){if(Date.now()>deadline)throw Error('Workspace did not become visible: '+document.body.innerText);await new Promise(requestAnimationFrame);}})()`);
      const themeScripts = { light: "document.documentElement.dataset.theme = 'light'", dark: "document.documentElement.dataset.theme = 'dark'", dim: "document.documentElement.dataset.theme = 'dim'" };
      await evaluate(sessionId, themeScripts[theme]);
      const metrics = await evaluate(sessionId, `(async()=>{await new Promise(requestAnimationFrame);const rect=s=>{const r=document.querySelector(s)?.getBoundingClientRect();return r?{top:r.top,bottom:r.bottom,height:r.height}:null;};return{header:rect('.desktop-titlebar'),app:rect('.app'),sidebar:rect('.side'),newTask:rect('.side .side-new'),sheet:rect('.sheet'),heading:rect('.sheet .ph h1'),viewport:innerHeight,scrollHeight:document.documentElement.scrollHeight};})()`);
      results.push({ mode, width, pinned, theme, ...metrics });
      const top = mode === "windows" ? metrics.header.bottom : 0;
      assert.ok(metrics.app.top >= top && metrics.sidebar.top >= top && metrics.sheet.top >= top, `Workspace overlapped titlebar: ${JSON.stringify(results.at(-1))}`);
      assert.ok(metrics.app.bottom <= metrics.viewport + 1, `Workspace exceeds viewport: ${JSON.stringify(results.at(-1))}`);
      assert.ok(metrics.scrollHeight <= metrics.viewport + 1, `Window chrome introduced document scrolling: ${JSON.stringify(results.at(-1))}`);
      if (mode === "windows") assert.ok(metrics.newTask.top >= top && (!metrics.heading || metrics.heading.top >= top), "First sidebar/content controls overlap the Windows header");
      if (mode === "mac") {
        assert.equal(metrics.app.top, 0, "Mac chrome must retain its overlay layout");
        const pages = {};
        for (const page of ["today", "tasks", "calendar", "projects"]) pages[page] = await macLayout(sessionId, page, width, pinned);
        results.at(-1).pages = pages;
      }
      if (mode === "windows" && width === 1280 && pinned && theme === "light") {
        const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId);
        await writeFile(output.replace(/\.json$/, ".png"), Buffer.from(shot.data, "base64"));
      }
    } finally { await send("Target.disposeBrowserContext", { browserContextId }); }
  }
  const { browserContextId } = await send("Target.createBrowserContext");
  try {
    const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Page.enable", {}, sessionId);
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false }, sessionId);
    let timer, handler;
    const loaded = new Promise((done, reject) => {
      timer = setTimeout(() => reject(new Error("Account fixture navigation timed out")), 15000);
      handler = message => { if (message.sessionId === sessionId && message.method === "Page.loadEventFired") done(); };
      events.add(handler);
    });
    try { await Promise.all([loaded, send("Page.navigate", { url: `${origin}/__public` }, sessionId)]); }
    finally { clearTimeout(timer); events.delete(handler); }
    const account = await evaluate(sessionId, `(async()=>{const deadline=Date.now()+5000;while(document.readyState!=='complete'||!document.querySelector('.public-page')){if(Date.now()>deadline)throw Error('Account fixture did not load');await new Promise(requestAnimationFrame);}return{bodyPadding:getComputedStyle(document.body).paddingTop,pagePadding:getComputedStyle(document.querySelector('.public-page')).paddingTop,top:document.querySelector('.public-page').getBoundingClientRect().top};})()`);
    // The account page is a desktop viewport: 24 px page padding plus the 44 px Windows titlebar.
    assert.equal(account.bodyPadding, "0px"); assert.equal(account.pagePadding, "68px"); assert.equal(account.top, 0);
    results.push({ accountFixture: account });
  } finally { await send("Target.disposeBrowserContext", { browserContextId }); }
  await send("Browser.close");
  console.log(`Passed ${results.length - 1} workspace geometry cases plus account padding control`);
} finally {
  socket?.close();
  if (chrome.exitCode === null) chrome.kill();
  await new Promise(done => server.close(done));
  await writeFile(output, JSON.stringify({ profile, results }, null, 2));
}
