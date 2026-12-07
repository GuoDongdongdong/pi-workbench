const directoryHeader = "x-pi-workbench-directory";
const recentKey = "pi.workbench.recent-directories";
export const requestedDirectory = new URLSearchParams(location.search).get("cwd");

export function projectHeaders(headers, cwd) {
  return cwd === null ? { ...headers } : { ...headers, [directoryHeader]: encodeURIComponent(cwd) };
}

function recentDirectories() {
  try {
    const saved = JSON.parse(localStorage.getItem(recentKey) ?? "[]");
    if (Array.isArray(saved)) return saved.filter((path) => typeof path === "string" && path).slice(0, 12);
  } catch { /* Browser storage is optional. */ }
  return [];
}

export function createProjectView(headers, hasDrafts) {
  const button = document.querySelector("#switch-project");
  const label = document.querySelector("#project-path");
  const dialog = document.querySelector("#project-dialog");
  const current = document.querySelector("#current-project-path");
  const input = document.querySelector("#project-directory");
  const suggestions = document.querySelector("#recent-projects");
  const feedback = document.querySelector("#project-feedback");
  const cancel = document.querySelector("#cancel-project");
  const submit = document.querySelector("#confirm-project");
  const observability = document.querySelector("#open-observability");
  let directory;
  let defaultDirectory;
  let busy = false;
  let navigating = false;

  function show(cwd) {
    label.textContent = cwd || "未选择";
    button.title = cwd ? `切换工作目录：${cwd}` : "切换工作目录";
    button.setAttribute("aria-label", button.title);
    current.textContent = cwd || "未选择";
    if (cwd) {
      const name = cwd.split(/[\\/]/).filter(Boolean).at(-1) || cwd;
      document.title = `${name} · Pi 工作台（${cwd}）`;
    }
  }
  show(requestedDirectory);

  function open() {
    if (dialog.open) return;
    input.value = directory ?? requestedDirectory ?? "";
    feedback.textContent = "";
    const recent = new Set([defaultDirectory, ...recentDirectories()]);
    recent.delete(directory);
    suggestions.replaceChildren(...[...recent].filter(Boolean).map((cwd) => new Option(cwd, cwd)));
    dialog.showModal();
    input.select();
  }
  button.addEventListener("click", open);
  document.querySelector("#question-switch-project").addEventListener("click", open);
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
  dialog.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy || navigating) return;
    busy = input.disabled = submit.disabled = cancel.disabled = true;
    feedback.textContent = "正在检查工作目录…";
    try {
      const response = await fetch("/state", { headers: projectHeaders(headers, input.value), signal: AbortSignal.timeout(5000) });
      const state = await response.json().catch(() => undefined);
      if (!response.ok || !state?.cwd) throw new Error(state?.error || "无法检查工作目录，请确认工作台已连接。");
      if (state.cwd === directory) { dialog.close(); return; }
      if (hasDrafts() && !window.confirm("切换目录会清除这个标签页的未发送草稿和附件。继续切换？")) {
        feedback.textContent = "";
        return;
      }
      const url = new URL(location.href);
      url.searchParams.set("cwd", state.cwd);
      location.assign(url);
      navigating = true;
    } catch (error) {
      feedback.textContent = error.message || "无法检查工作目录，请重试。";
    } finally {
      if (!navigating) {
        busy = input.disabled = submit.disabled = cancel.disabled = false;
        if (dialog.open) input.focus();
      }
    }
  });

  return (cwd, fallback) => {
    defaultDirectory = fallback;
    if (!cwd || directory === cwd) return;
    directory = cwd;
    show(cwd);
    const url = new URL(location.href);
    url.searchParams.set("cwd", cwd);
    history.replaceState(history.state, "", url);
    observability.href = `/observability?${new URLSearchParams({ cwd })}`;
    try { localStorage.setItem(recentKey, JSON.stringify([cwd, ...recentDirectories().filter((item) => item !== cwd)].slice(0, 12))); } catch { /* Optional. */ }
  };
}
