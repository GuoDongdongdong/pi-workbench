// Hold a connection for each open workbench page, independent of its selected session.
export function trackBrowserPage(token) {
  let connection;
  window.addEventListener("pagehide", () => {
    connection?.abort();
    connection = undefined;
  });
  window.addEventListener("pageshow", connect);
  connect();

  function connect() {
    if (connection) return;
    connection = new AbortController();
    void watch(connection.signal);
  }

  async function watch(signal) {
    while (!signal.aborted) {
      try {
        const response = await fetch("/browser-presence", { headers: { Authorization: `Bearer ${token}` }, signal });
        if (response.status === 204 || response.status === 403 || response.status === 404) return;
        if (response.ok && response.body) {
          const reader = response.body.getReader();
          try { while (!(await reader.read()).done) { /* Presence is the connection itself. */ } }
          finally { reader.releaseLock(); }
        }
      } catch { /* Reconnect after a workspace restart. */ }
      if (!signal.aborted) await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}
