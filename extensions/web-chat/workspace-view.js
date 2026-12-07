export function createWorkspaceView(headers, onSelect, onFeedback, onSessions) {
  let storageKey;
  let loading = false;
  let nextRefresh = 0;
  let listVersion = 0;
  let selected;
  let sessions = [];

  function showSelection(id) {
    if (selected === id) return;
    selected = id;
    onSelect();
  }

  function select(id) {
    try { sessionStorage.setItem(storageKey, id ?? ""); } catch { /* Optional tab-local restore. */ }
    showSelection(id);
  }

  async function request(method = "GET", id) {
    const query = id ? `?${new URLSearchParams({ session: id })}` : "";
    const response = await fetch(`/workspace${query}`, { method, headers, signal: AbortSignal.timeout(method === "GET" ? 8000 : 36_000) });
    if (!response.ok) {
      const body = await response.json().catch(() => undefined);
      throw Object.assign(new Error(body?.error || "无法操作会话，请重试。"), { status: response.status });
    }
    return response.json();
  }

  return {
    get selected() { return selected; },
    restoreSelection(cwd, isDefault) {
      if (storageKey) return;
      storageKey = `pi.workspace-session:${cwd}`;
      try {
        const saved = sessionStorage.getItem(storageKey) ?? (isDefault ? sessionStorage.getItem("pi.workspace-session") : null);
        select(saved || undefined);
      } catch { /* No remembered selection. */ }
    },
    async restore(id) {
      // The tab remembers the ID, but a restarted host has no worker for it yet.
      try {
        await request("POST", id);
        listVersion++;
        nextRefresh = 0;
      } catch (error) {
        if (selected !== id) return 0;
        if (error.status === 404) {
          select(undefined);
          return 0;
        }
        if (error.status === 422) {
          // Let the user pick another session without forgetting this one on reload.
          showSelection(undefined);
          onFeedback(error.message);
          return 0;
        }
        return 1000;
      }
      return 0;
    },
    async rename(id, name) {
      const response = await fetch(`/session?${new URLSearchParams({ session: id })}`, {
        method: "POST", headers, body: name, signal: AbortSignal.timeout(35_000),
      }).catch(() => { throw new Error("无法确认标题是否已保存，请查看会话列表或重试。"); });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message ?? (response.status === 413 ? "会话标题太长。" : "无法保存会话标题，请重试。"));
      }
      listVersion++;
      nextRefresh = 0;
      sessions = sessions.map((session) => session.id === id ? { ...session, name } : session);
      onSessions(sessions);
    },
    forget(id) {
      listVersion++;
      nextRefresh = 0;
      sessions = sessions.filter((session) => session.id !== id);
      if (selected === id) select(undefined);
      onSessions(sessions);
    },
    tick() {
      if (loading || Date.now() < nextRefresh) return;
      loading = true;
      const version = listVersion;
      void request().then((result) => {
        if (version !== listVersion) return;
        sessions = result.sessions;
        onSessions(sessions);
      }).catch(() => { onSessions(undefined); }).finally(() => {
        loading = false;
        nextRefresh = version === listVersion ? Date.now() + 1500 : 0;
      });
    },
    selectFork(id) {
      listVersion++;
      nextRefresh = 0;
      select(id);
    },
    async open(id) {
      const existing = id && sessions.find((session) => session.id === id && session.state !== "history");
      if (existing) { select(id); return true; }
      try {
        const { id: opened } = await request("POST", id);
        listVersion++;
        nextRefresh = 0;
        select(opened);
        onFeedback("");
        return true;
      } catch (error) {
        onFeedback(error.message);
        return false;
      }
    },
  };
}
