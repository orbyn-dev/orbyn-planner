/** Register before navigating: even a cached page can finish before the command reply. */
export async function navigatePage(send, handlers, socket, sessionId, url, timeoutMs = 15000) {
  const earlyLoads = [];
  let destination;
  let onLoad;
  let onClose;
  let deadline;
  const matches = (load) => load.frameId === destination.frameId && load.loaderId === destination.loaderId;
  const loaded = new Promise((resolve) => {
    onLoad = ({ sessionId: source, method, params }) => {
      if (source !== sessionId || method !== "Page.lifecycleEvent" || params.name !== "load") return;
      if (!destination) earlyLoads.push(params);
      else if (matches(params)) resolve();
    };
    handlers.add(onLoad);
  });
  const interrupted = new Promise((_, reject) => {
    onClose = () => reject(new Error("Chromium disconnected during navigation"));
    deadline = setTimeout(() => reject(new Error("Chromium navigation timed out")), timeoutMs);
    socket.addEventListener("close", onClose);
  });
  try {
    await Promise.race([send("Page.setLifecycleEventsEnabled", { enabled: true }, sessionId), interrupted]);
    destination = await Promise.race([send("Page.navigate", { url }, sessionId), interrupted]);
    if (destination.errorText) throw new Error(`Chromium navigation failed: ${destination.errorText}`);
    if (!earlyLoads.some(matches)) await Promise.race([loaded, interrupted]);
  } finally {
    clearTimeout(deadline);
    handlers.delete(onLoad);
    socket.removeEventListener("close", onClose);
  }
}
