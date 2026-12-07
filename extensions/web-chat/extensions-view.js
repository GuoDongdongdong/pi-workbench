export function createExtensionsView(headers) {
  const panel = document.querySelector("#extensions-panel");
  const toggle = panel.querySelector("summary");
  const list = document.querySelector("#extensions-list");
  const feedback = document.querySelector("#extensions-feedback");
  let session;
  let pending;
  feedback.textContent = "请先选择一个会话。";

  panel.addEventListener("toggle", () => { if (panel.open) void load(); });
  panel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !panel.open) return;
    event.preventDefault();
    panel.open = false;
    toggle.focus();
  });
  panel.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !panel.contains(event.relatedTarget)) panel.open = false;
  });
  document.addEventListener("pointerdown", (event) => {
    if (panel.open && !panel.contains(event.target)) panel.open = false;
  });

  async function load() {
    if (!session) return;
    pending?.abort();
    const request = new AbortController();
    pending = request;
    feedback.textContent = "正在读取扩展…";
    list.replaceChildren();
    try {
      const response = await fetch(`/extensions?${new URLSearchParams({ session })}`, {
        headers, signal: AbortSignal.any([request.signal, AbortSignal.timeout(5000)]),
      });
      if (!response.ok) throw new Error();
      const { paths, complete } = await response.json();
      if (pending !== request) return;
      list.replaceChildren(...paths.map((path) => {
        const row = document.createElement("li");
        row.textContent = path;
        return row;
      }));
      feedback.textContent = !complete ? "当前 Pi 版本只能列出注册了命令的扩展。" : paths.length ? `共 ${paths.length} 个扩展` : "没有已加载的扩展。";
    } catch {
      if (pending === request) feedback.textContent = "未能读取扩展，请关闭后重试。";
    } finally {
      if (pending === request) pending = undefined;
    }
  }

  return (next) => {
    if (session === next) return;
    session = next;
    pending?.abort();
    pending = undefined;
    list.replaceChildren();
    feedback.textContent = session ? "" : "请先选择一个会话。";
    if (session && panel.open) void load();
  };
}
