export function createForkView(headers, endpoint, isCurrent, onFork) {
  const dialog = document.querySelector("#fork-dialog");
  const list = document.querySelector("#fork-options");
  const feedback = document.querySelector("#fork-feedback");
  const close = document.querySelector("#close-fork");
  let controller;

  function dismiss() {
    controller?.abort();
    controller = undefined;
    dialog.close();
  }

  close.addEventListener("click", dismiss);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (!close.disabled) dismiss();
  });

  async function fork(session, leaf, node, button) {
    if (close.disabled || !isCurrent(session)) return;
    close.disabled = list.inert = true;
    feedback.textContent = "正在创建分叉会话…";
    try {
      const response = await fetch(`${endpoint("fork", session)}&${new URLSearchParams({ leaf })}`, {
        method: "POST", headers, body: node.id, signal: AbortSignal.timeout(40_000),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        feedback.textContent = result.message || "无法创建分叉会话。";
        return;
      }
      dismiss();
      onFork(session, result);
    } catch {
      feedback.textContent = "未能确认分叉结果，请检查会话列表。";
    } finally {
      close.disabled = list.inert = false;
      if (dialog.open) button.focus({ preventScroll: true });
    }
  }

  return {
    close() { if (dialog.open && !close.disabled) dismiss(); },
    async open(session) {
      if (dialog.open) return;
      const request = new AbortController();
      controller = request;
      list.replaceChildren();
      feedback.textContent = "正在读取提问…";
      dialog.showModal();
      try {
        const response = await fetch(endpoint("tree", session), {
          headers, signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error();
        const { leaf, nodes } = await response.json();
        if (request.signal.aborted || !isCurrent(session)) return;
        for (const node of nodes) {
          if (node.role !== "user" || !node.text) continue;
          const li = document.createElement("li");
          const button = document.createElement("button");
          button.className = "fork-option";
          button.type = "button";
          button.textContent = node.text;
          button.addEventListener("click", () => void fork(session, leaf, node, button));
          li.append(button);
          list.append(li);
        }
        feedback.textContent = list.childElementCount ? "" : "这场会话还没有可分叉的提问。";
      } catch {
        if (!request.signal.aborted) feedback.textContent = "无法读取提问。";
      }
    },
  };
}
