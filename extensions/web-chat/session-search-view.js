import { projectHeaders } from "./project-view.js";

const limit = 50;
const hint = "搜索工作台中所有项目当前分支里的提问和回复。";

export function groupSearchMatches(directories, matches) {
  const projects = new Map(directories.map((cwd) => [cwd, { cwd, count: 0, sessions: new Map() }]));
  const visible = matches.filter(({ cwd }) => projects.has(cwd));
  const order = new Map(directories.map((cwd, index) => [cwd, index]));
  // Keep the newest sessions under the existing global cap, then display projects in sidebar order.
  visible.sort((a, b) => (b.modified ?? "").localeCompare(a.modified ?? "") || order.get(a.cwd) - order.get(b.cwd));
  for (const hit of visible.slice(0, limit)) {
    const project = projects.get(hit.cwd);
    if (!project.sessions.has(hit.sessionId)) project.sessions.set(hit.sessionId, { name: hit.name, hits: [] });
    project.sessions.get(hit.sessionId).hits.push(hit);
    project.count++;
  }
  const groups = [...projects.values()].filter(({ count }) => count).map((project) => ({
    ...project, sessions: [...project.sessions.values()],
  }));
  return { groups, total: visible.length };
}

export function createSessionSearchView(headers, getProjects, projectName, openMatch, onClose) {
  const panel = document.querySelector("#message-search-panel");
  const input = document.querySelector("#message-search-query");
  const form = input.form;
  const feedback = document.querySelector("#message-search-feedback");
  const results = document.querySelector("#message-search-results");
  let search;
  let opening = false;
  let previousFocus;
  const collapsedProjects = new Set();

  function cancelSearch() {
    search?.abort();
    search = undefined;
  }

  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey === event.metaKey || event.altKey || event.shiftKey
      || event.key.toLowerCase() !== "f" || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    if (panel.hidden) previousFocus = document.activeElement;
    panel.hidden = false;
    if (!input.disabled) {
      input.focus({ preventScroll: true });
      input.select();
    }
  });
  document.querySelector("#close-message-search").addEventListener("click", () => {
    if (search) feedback.textContent = hint;
    cancelSearch();
    panel.hidden = true;
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    onClose();
  });
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--message-search-height", `${panel.offsetHeight}px`);
  }).observe(panel);
  input.addEventListener("input", () => {
    cancelSearch();
    results.replaceChildren();
    feedback.textContent = hint;
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (opening) return;
    cancelSearch();
    results.replaceChildren();
    const query = input.value.trim();
    if (!query) { feedback.textContent = "请输入关键词。"; return; }
    const directories = getProjects();
    if (!directories.length) { feedback.textContent = "请先添加项目。"; return; }
    const request = search = new AbortController();
    const matches = [];
    let cursor = 0;
    let incomplete = 0;
    let truncated = false;
    feedback.textContent = "正在搜索各项目的消息…";
    await Promise.all(Array.from({ length: Math.min(4, directories.length) }, async () => {
      while (!request.signal.aborted && cursor < directories.length) {
        const cwd = directories[cursor++];
        try {
          const response = await fetch(`/search-messages?${new URLSearchParams({ q: query })}`, {
            headers: projectHeaders(headers, cwd),
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(16_000)]),
          });
          if (!response.ok) throw new Error();
          const data = await response.json();
          matches.push(...data.matches.map((hit) => ({ ...hit, cwd })));
          truncated ||= data.truncated;
          if (data.incomplete) incomplete++;
        } catch { incomplete++; }
      }
    }));
    if (search !== request || panel.hidden) return;
    search = undefined;
    const { groups, total } = groupSearchMatches(getProjects(), matches);
    results.replaceChildren(...groups.map(projectGroup));
    feedback.textContent = incomplete === directories.length && !total ? "未能完成搜索，请重试。"
      : (truncated || total > limit ? `仅显示前 ${limit} 条匹配，可缩小关键词范围。`
        : total ? `${groups.length} 个项目，${total} 条匹配消息。` : "没有匹配的消息。")
        + (incomplete ? " 部分项目未能完整搜索。" : "");
  });

  function projectGroup({ cwd, count, sessions }) {
    const item = document.createElement("li");
    const group = document.createElement("details");
    group.className = "message-search-project";
    group.open = !collapsedProjects.has(cwd);
    group.addEventListener("toggle", () => {
      if (!group.isConnected) return;
      if (group.open) collapsedProjects.delete(cwd);
      else collapsedProjects.add(cwd);
    });
    const summary = document.createElement("summary");
    summary.className = "disclosure";
    summary.title = cwd;
    const name = document.createElement("strong");
    name.textContent = projectName(cwd);
    const badge = document.createElement("small");
    badge.textContent = `${count} 条`;
    summary.append(name, badge);
    const list = document.createElement("ul");
    list.className = "message-search-sessions";
    for (const session of sessions) {
      const section = document.createElement("li");
      const title = document.createElement("h3");
      title.textContent = title.title = session.name;
      const hits = document.createElement("ul");
      hits.className = "message-search-hits";
      hits.append(...session.hits.map(resultRow));
      section.append(title, hits);
      list.append(section);
    }
    group.append(summary, list);
    item.append(group);
    return item;
  }

  function resultRow(hit) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "message-search-result";
    const excerpt = document.createElement("span");
    const mark = document.createElement("mark");
    mark.textContent = hit.match;
    excerpt.append(hit.role === "user" ? "提问：" : "回复：", hit.before, mark, hit.after);
    button.append(excerpt);
    button.addEventListener("click", async () => {
      if (opening) return;
      opening = true;
      input.disabled = true;
      feedback.textContent = "正在打开会话…";
      try {
        if (await openMatch(hit)) {
          results.querySelector("[aria-current]")?.removeAttribute("aria-current");
          button.setAttribute("aria-current", "true");
          feedback.textContent = "可继续选择其他匹配消息。";
        } else feedback.textContent = "无法打开会话，可能已移除或删除。";
      } catch {
        feedback.textContent = "无法打开会话，请重试。";
      } finally {
        opening = false;
        input.disabled = false;
      }
    });
    row.append(button);
    return row;
  }
}
