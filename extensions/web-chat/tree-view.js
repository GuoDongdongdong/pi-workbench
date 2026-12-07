export function createTreeView(headers, endpoint, isCurrent, onSwitch) {
  const dialog = document.querySelector("#tree-dialog");
  const list = document.querySelector("#tree-options");
  const close = document.querySelector("#close-tree");
  const status = document.querySelector("#tree-feedback");
  const help = document.querySelector("#tree-help");
  const summary = document.querySelector("#tree-summary");
  const actions = document.querySelector("#tree-summary-actions");
  const form = document.querySelector("#tree-summary-form");
  const instructions = document.querySelector("#tree-summary-instructions");
  const none = document.querySelector("#tree-summary-none");
  const standard = document.querySelector("#tree-summary-default");
  const custom = document.querySelector("#tree-summary-custom");
  let request;
  let selection;

  function dismiss() {
    request?.abort();
    request = undefined;
    selection = undefined;
    dialog.close();
  }

  close.addEventListener("click", dismiss);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (close.disabled) return;
    if (selection) back();
    else dismiss();
  });
  document.querySelector("#tree-summary-back").addEventListener("click", back);
  none.addEventListener("click", () => void commit({ kind: "none" }));
  standard.addEventListener("click", () => void commit({ kind: "summary" }));
  custom.addEventListener("click", () => {
    actions.hidden = true;
    form.hidden = false;
    instructions.focus();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = instructions.value.trim();
    if (!text) { instructions.focus(); return; }
    void commit({ kind: "custom", instructions: text });
  });

  function back() {
    if (!selection || request) return;
    if (!form.hidden) {
      form.hidden = true;
      actions.hidden = false;
      status.textContent = "";
      custom.focus();
      return;
    }
    const { button } = selection;
    selection = undefined;
    summary.hidden = true;
    help.hidden = list.hidden = false;
    status.textContent = "";
    button.focus({ preventScroll: true });
  }

  function choose(session, leaf, target, button) {
    if (request || !isCurrent(session)) return;
    if (leaf === target) { dismiss(); return; }
    selection = { session, leaf, target, button };
    help.hidden = list.hidden = form.hidden = true;
    summary.hidden = actions.hidden = false;
    instructions.value = "";
    status.textContent = "";
    none.focus();
  }

  async function commit(choice) {
    if (request || !selection || !isCurrent(selection.session)) return;
    const { session, leaf, target } = selection;
    const focused = document.activeElement;
    const controller = new AbortController();
    request = controller;
    status.textContent = choice.kind === "none" ? "正在切换分支…" : "正在生成分支总结…";
    summary.inert = close.disabled = true;
    try {
      const response = await fetch(endpoint("tree", session), {
        method: "POST", headers, body: JSON.stringify({ leaf, target, choice }), signal: controller.signal,
      });
      const result = await response.json();
      if (controller.signal.aborted || !isCurrent(session)) return;
      if (!response.ok) {
        status.textContent = result.message || "无法切换分支。";
        return;
      }
      dismiss();
      onSwitch(result.draft);
    } catch {
      if (!controller.signal.aborted) status.textContent = "未能确认切换结果，请重新打开 /tree。";
    } finally {
      if (request === controller) {
        request = undefined;
        summary.inert = close.disabled = false;
        if (dialog.open) focused?.focus({ preventScroll: true });
      }
    }
  }

  return {
    close: () => { if (dialog.open) dismiss(); },
    async open(session) {
      if (dialog.open) return;
      const controller = new AbortController();
      request = controller;
      list.replaceChildren();
      selection = undefined;
      help.hidden = list.hidden = summary.inert = close.disabled = false;
      summary.hidden = true;
      status.textContent = "正在读取会话分支…";
      dialog.showModal();
      try {
        const response = await fetch(endpoint("tree", session), {
          headers, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error();
        const tree = await response.json();
        if (controller.signal.aborted || !isCurrent(session)) return;
        renderTree(list, tree, (id, button) => choose(session, tree.leaf, id, button));
        status.textContent = tree.nodes.length ? "" : "当前会话还没有对话消息。";
      } catch {
        if (!controller.signal.aborted) status.textContent = "无法读取会话分支。";
      } finally {
        if (request === controller) request = undefined;
      }
    },
  };
}

function renderTree(list, { current, nodes }, choose) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const path = new Set();
  for (let id = current; id; id = byId.get(id)?.parent) path.add(id);
  const children = new Map();
  for (const node of nodes) {
    if (!children.has(node.parent)) children.set(node.parent, []);
    children.get(node.parent).push(node);
  }
  const pending = [];
  function visit(parent, depth) {
    const siblings = children.get(parent) ?? [];
    for (const node of [...siblings].reverse()) pending.push({ node, depth: depth + Number(siblings.length > 1), fork: siblings.length > 1 });
  }
  visit(null, 0);
  let currentRow;
  while (pending.length) {
    const { node, depth, fork } = pending.pop();
    visit(node.id, depth);
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tree-node";
    // Cap the indentation so deeply branched sessions still fit a phone screen.
    const indent = document.createElement("span");
    indent.className = "tree-indent";
    indent.setAttribute("aria-hidden", "true");
    indent.textContent = "│ ".repeat(Math.min(depth, 4)) + (fork ? "├ " : "");
    const label = document.createElement("span");
    label.textContent = `${node.role === "user" ? "你" : "Pi"}：${node.text || "（无文字）"}`;
    button.append(indent, label);
    if (fork) button.setAttribute("aria-label", `分支：${label.textContent}`);
    if (path.has(node.id)) button.classList.add("tree-current-path");
    if (node.id === current) {
      button.setAttribute("aria-current", "step");
      const badge = document.createElement("span");
      badge.className = "tree-current";
      badge.textContent = "当前位置";
      button.append(badge);
      currentRow = li;
    }
    button.addEventListener("click", () => choose(node.id, button));
    li.append(button);
    list.append(li);
  }
  currentRow?.scrollIntoView({ block: "nearest" });
}
