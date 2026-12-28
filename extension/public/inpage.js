(() => {
  const requests = new Map(),
    listeners = new Map();
  const emit = (name, args) => {
    for (const fn of listeners.get(name) ?? []) {
      try {
        fn(args);
      } catch {}
    }
  };
  const provider = {
    isGhost: true,
    request({ method, params = [] } = {}) {
      if (typeof method !== "string" || !Array.isArray(params))
        return Promise.reject(
          Object.assign(Error("Invalid request"), { code: -32602 }),
        );
      return new Promise((resolve, reject) => {
        const id = crypto.randomUUID(),
          timer = setTimeout(() => {
            requests.delete(id);
            reject(
              Object.assign(Error("Wallet request expired"), { code: 4001 }),
            );
          }, 130000);
        requests.set(id, { resolve, reject, timer });
        window.postMessage(
          { source: "ghost-page", type: "request", id, method, params },
          location.origin,
        );
      });
    },
    on(name, fn) {
      if (typeof fn === "function") {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name).add(fn);
      }
      return provider;
    },
    removeListener(name, fn) {
      listeners.get(name)?.delete(fn);
      return provider;
    },
  };
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (
      e.source !== window ||
      e.origin !== location.origin ||
      m?.source !== "ghost-extension"
    )
      return;
    if (m.type === "event") {
      emit(m.event, m.args);
      return;
    }
    const p = requests.get(m.id);
    if (!p) return;
    clearTimeout(p.timer);
    requests.delete(m.id);
    m.error
      ? p.reject(Object.assign(Error(m.error.message), { code: m.error.code }))
      : p.resolve(m.result);
  });
  Object.defineProperty(window, "ghost", {
    value: provider,
    writable: false,
    configurable: false,
  });
  if (!window.ethereum)
    Object.defineProperty(window, "ethereum", {
      value: provider,
      writable: false,
      configurable: true,
    });
  Object.freeze(provider);
  const detail = Object.freeze({
    info: Object.freeze({
      uuid: "df92de1a-047a-4c64-995d-ab885dafad9a",
      name: "GHOST: Hegota Stealth Wallet",
      icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="%23ff6c2f"/><text x="6" y="24" font-size="24">G</text></svg>',
      rdns: "io.github.vincenzofamoso.ghost",
    }),
    provider,
  });
  const announce = () =>
    window.dispatchEvent(
      new CustomEvent("eip6963:announceProvider", { detail }),
    );
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
})();
