import { orderKey, readDirectories, saveDirectories, projectHeaders, recentDirectories, recentKey, rememberDirectory, removedDirectories, removedKey, rememberRemovedDirectories } from "./project-view.js";
import { parseSessionRef, sessionRef } from "./session-ref.js";

export function createWorkspaceView(headers, onSelect, onFeedback, onGroups) {
  const projects = new Map();
  let initialized = false;
  let defaultDirectory;
  let removed = new Set();
  let activeDirectory;
  let selected;

  let order = readDirectories(orderKey);

  function orderedDirectories() {
    const paths = new Set(order.filter((cwd) => projects.has(cwd)));
    for (const cwd of projects.keys()) paths.add(cwd);
    return [...paths];
  }

  function publish() {
    onGroups(orderedDirectories().map((cwd) => {
      const { sessions, loaded, error } = projects.get(cwd);
      return { cwd, sessions, loaded, error };
    }));
  }

  function add(cwd) {
    if (!cwd || removed.has(cwd) || projects.has(cwd)) return;
    projects.set(cwd, { cwd, sessions: [], loaded: false, error: "", nextRefresh: 0, version: 0, loading: false });
  }

  function showSelection(cwd, id) {
    if (activeDirectory === cwd && selected === id) return;
    activeDirectory = cwd;
    selected = id;
    onSelect();
  }

  function storageKey(cwd) { return `pi.workspace-session:${cwd}`; }

  function select(cwd, id) {
    try { sessionStorage.setItem(storageKey(cwd), parseSessionRef(id)?.id ?? ""); } catch { /* Optional tab-local restore. */ }
    showSelection(cwd, id);
  }

  function invalidate(project) {
    if (!project) return;
    project.version++;
    project.nextRefresh = 0;
  }

  async function request(method, id, cwd) {
    const query = id ? `?${new URLSearchParams({ session: id })}` : "";
    const response = await fetch(`/workspace${query}`, {
      method, headers: id ? headers : projectHeaders(headers, cwd),
      signal: AbortSignal.timeout(method === "GET" ? 8000 : 36_000),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => undefined);
      throw Object.assign(new Error(body?.error || "无法操作会话，请重试。"), { status: response.status });
    }
    return response.json();
  }

  function reconcile() {
    for (const cwd of projects.keys()) if (removed.has(cwd)) projects.delete(cwd);
    for (const cwd of [defaultDirectory, ...recentDirectories()]) add(cwd);
    if (activeDirectory && !projects.has(activeDirectory)) showSelection(undefined, undefined);
    publish();
  }

  window.addEventListener("storage", (event) => {
    if (event.key === orderKey) {
      order = readDirectories(orderKey);
      if (initialized) publish();
      return;
    }
    if (!initialized || (event.key !== recentKey && event.key !== removedKey)) return;
    removed = new Set(removedDirectories());
    reconcile();
  });

  return {
    get initialized() { return initialized; },
    get activeDirectory() { return activeDirectory; },
    get selected() { return selected; },
    initialize(cwd, fallback) {
      if (initialized) return;
      initialized = true;
      defaultDirectory = fallback;
      removed = new Set(removedDirectories());
      for (const dir of [fallback, ...recentDirectories(), cwd]) add(dir);
      if (projects.has(cwd)) {
        rememberDirectory(cwd);
        let saved;
        try {
          saved = sessionStorage.getItem(storageKey(cwd)) ?? (cwd === fallback ? sessionStorage.getItem("pi.workspace-session") : null);
        } catch { /* No remembered selection. */ }
        showSelection(cwd, saved ? sessionRef(cwd, saved) : undefined);
      } else onSelect();
      publish();
    },
    addDirectory(cwd) {
      if (removed.delete(cwd)) rememberRemovedDirectories(removed);
      rememberDirectory(cwd);
      add(cwd);
      if (!activeDirectory) showSelection(cwd, undefined);
      publish();
      this.tick();
    },
    moveDirectory(cwd, target) {
      if (cwd === target || !projects.has(cwd) || !projects.has(target)) return;
      order = orderedDirectories();
      const destination = order.indexOf(target);
      order.splice(order.indexOf(cwd), 1);
      order.splice(destination, 0, cwd);
      saveDirectories(orderKey, order);
      publish();
    },
    removeDirectory(cwd) {
      if (!projects.has(cwd)) return false;
      removed.add(cwd);
      rememberRemovedDirectories(removed);
      // Visibility only: do not send a stop, delete, or other request to the server.
      reconcile();
      return true;
    },
    unavailable(id, message) {
      if (selected !== id) return;
      showSelection(activeDirectory, undefined);
      onFeedback(message);
    },
    async restore(id) {
      const { cwd } = parseSessionRef(id);
      try {
        await request("POST", id);
        invalidate(projects.get(cwd));
      } catch (error) {
        if (selected !== id) return 0;
        if (error.status === 404) { select(cwd, undefined); return 0; }
        if (error.status === 422) {
          // Let the user pick another session without forgetting this one on reload.
          showSelection(cwd, undefined);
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
      const project = projects.get(parseSessionRef(id)?.cwd);
      if (project) {
        invalidate(project);
        project.sessions = project.sessions.map((session) => session.id === id ? { ...session, name } : session);
        publish();
      }
    },
    forget(id) {
      const project = projects.get(parseSessionRef(id)?.cwd);
      if (!project) return;
      invalidate(project);
      project.sessions = project.sessions.filter((session) => session.id !== id);
      if (selected === id) select(project.cwd, undefined);
      publish();
    },
    tick() {
      for (const project of projects.values()) {
        if (project.loading || Date.now() < project.nextRefresh) continue;
        project.loading = true;
        const version = project.version;
        void request("GET", undefined, project.cwd).then(({ sessions }) => {
          if (projects.get(project.cwd) !== project || version !== project.version) return;
          project.sessions = sessions.map((item) => ({ ...item, id: sessionRef(project.cwd, item.id) }));
          project.loaded = true;
          project.error = "";
          publish();
        }).catch((error) => {
          if (projects.get(project.cwd) !== project || version !== project.version) return;
          project.error = error.status === 422 ? error.message : "暂时无法读取会话。";
          publish();
        }).finally(() => {
          project.loading = false;
          project.nextRefresh = version === project.version ? Date.now() + (project.error ? 5000 : 1500) : 0;
        });
      }
    },
    selectFork(id) {
      const { cwd } = parseSessionRef(id);
      if (!projects.has(cwd)) return;
      invalidate(projects.get(cwd));
      select(cwd, id);
    },
    async open(id, cwd = activeDirectory) {
      if (id) cwd = parseSessionRef(id)?.cwd;
      const project = projects.get(cwd);
      if (!project) return false;
      const existing = id && project.sessions.find((session) => session.id === id && session.state !== "history");
      if (existing) { select(cwd, id); return true; }
      try {
        const { id: opened } = await request("POST", id, cwd);
        if (projects.get(cwd) !== project) return false;
        invalidate(project);
        select(cwd, id ?? sessionRef(cwd, opened));
        onFeedback("");
        return true;
      } catch (error) {
        onFeedback(error.message);
        return false;
      }
    },
  };
}
