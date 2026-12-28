(() => {
  const inflight = new Set();
  window.addEventListener("message", async (e) => {
    const m = e.data;
    if (
      e.source !== window ||
      e.origin !== location.origin ||
      m?.source !== "ghost-page" ||
      m.type !== "request"
    )
      return;
    if (
      typeof m.id !== "string" ||
      m.id.length > 80 ||
      typeof m.method !== "string" ||
      JSON.stringify(m).length > 41000 ||
      inflight.has(m.id)
    )
      return;
    if (inflight.size >= 12) {
      window.postMessage(
        {
          source: "ghost-extension",
          type: "response",
          id: m.id,
          error: { code: -32002, message: "Too many pending requests" },
        },
        location.origin,
      );
      return;
    }
    inflight.add(m.id);
    let r;
    try {
      r = await chrome.runtime.sendMessage({
        target: "provider",
        method: m.method,
        params: m.params ?? [],
      });
      if (!r) throw Error("Wallet unavailable");
    } catch {
      r = {
        ok: false,
        error: { code: 4900, message: "GHOST disconnected. Reload this page." },
      };
    }
    inflight.delete(m.id);
    window.postMessage(
      {
        source: "ghost-extension",
        type: "response",
        id: m.id,
        ...(r.ok ? { result: r.result } : { error: r.error }),
      },
      location.origin,
    );
  });
  chrome.runtime.onMessage.addListener((m) => {
    if (m?.target === "ghost-events" && m.event === "refreshAccounts")
      chrome.runtime
        .sendMessage({ target: "provider", method: "eth_accounts", params: [] })
        .then((r) =>
          window.postMessage(
            {
              source: "ghost-extension",
              type: "event",
              event: "accountsChanged",
              args: r?.ok ? r.result : [],
            },
            location.origin,
          ),
        )
        .catch(() => {});
  });
})();
