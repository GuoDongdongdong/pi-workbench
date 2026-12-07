const directoryHeader = "x-pi-workbench-directory";
export const recentKey = "pi.workbench.recent-directories";
export const removedKey = "pi.workbench.removed-projects";
export const requestedDirectory = new URLSearchParams(location.search).get("cwd");

export function projectHeaders(headers, cwd) {
  return cwd == null ? { ...headers } : { ...headers, [directoryHeader]: encodeURIComponent(cwd) };
}

function readDirectories(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(saved)) return saved.filter((path) => typeof path === "string" && path);
  } catch { /* Browser storage is optional. */ }
  return [];
}

export const recentDirectories = () => readDirectories(recentKey);
export const removedDirectories = () => readDirectories(removedKey);

export function rememberRemovedDirectories(paths) {
  try { localStorage.setItem(removedKey, JSON.stringify([...paths])); } catch { /* Optional. */ }
}

export function rememberDirectory(cwd) {
  const saved = recentDirectories();
  if (saved.includes(cwd)) return;
  try { localStorage.setItem(recentKey, JSON.stringify([...saved, cwd])); } catch { /* Optional. */ }
}

export function createProjectView(headers, onAdd) {
  const button = document.querySelector("#add-project");
  const dialog = document.querySelector("#project-dialog");
  const input = document.querySelector("#project-directory");
  const feedback = document.querySelector("#project-feedback");
  const cancel = document.querySelector("#cancel-project");
  const submit = document.querySelector("#confirm-project");
  let busy = false;

  button.addEventListener("click", () => {
    input.value = "";
    feedback.textContent = "";
    dialog.showModal();
  });
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
  dialog.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = input.disabled = submit.disabled = cancel.disabled = true;
    feedback.textContent = "正在检查项目路径…";
    try {
      const response = await fetch("/state", { headers: projectHeaders(headers, input.value), signal: AbortSignal.timeout(5000) });
      const state = await response.json().catch(() => undefined);
      if (!response.ok || !state?.cwd) throw new Error(state?.error || "无法检查项目路径，请确认工作台已连接。");
      onAdd(state.cwd);
      dialog.close();
    } catch (error) {
      feedback.textContent = error.message || "无法检查项目路径，请重试。";
    } finally {
      busy = input.disabled = submit.disabled = cancel.disabled = false;
      if (dialog.open) input.focus();
    }
  });
}
