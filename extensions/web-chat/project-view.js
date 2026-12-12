const directoryHeader = "x-pi-workbench-directory";
export const orderKey = "pi.workbench.project-order";
export const collapsedKey = "pi.workbench.collapsed-projects";
export const recentKey = "pi.workbench.recent-directories";
export const removedKey = "pi.workbench.removed-projects";
export const requestedDirectory = new URLSearchParams(location.search).get("cwd");

export function projectHeaders(headers, cwd) {
  return cwd == null ? { ...headers } : { ...headers, [directoryHeader]: encodeURIComponent(cwd) };
}

export function readDirectories(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(saved)) return saved.filter((path) => typeof path === "string" && path);
  } catch { /* Browser storage is optional. */ }
  return [];
}

export const recentDirectories = () => readDirectories(recentKey);
export const removedDirectories = () => readDirectories(removedKey);

export function saveDirectories(key, paths) {
  try { localStorage.setItem(key, JSON.stringify([...paths])); } catch { /* Optional. */ }
}

export const rememberRemovedDirectories = (paths) => saveDirectories(removedKey, paths);

export function rememberDirectory(cwd) {
  const saved = recentDirectories();
  if (saved.includes(cwd)) return;
  saveDirectories(recentKey, [...saved, cwd]);
}

export function createProjectView(headers, onAdd) {
  const button = document.querySelector("#add-project");
  const dialog = document.querySelector("#project-dialog");
  const input = document.querySelector("#project-directory");
  const browse = document.querySelector("#browse-project");
  const feedback = document.querySelector("#project-feedback");
  const cancel = document.querySelector("#cancel-project");
  const submit = document.querySelector("#confirm-project");
  let busy = false;
  let picker;

  function updateControls() {
    input.disabled = submit.disabled = browse.disabled = busy || !!picker;
    cancel.disabled = busy;
  }

  function stopPicker() {
    picker?.abort();
    picker = undefined;
    updateControls();
  }

  button.addEventListener("click", () => {
    input.value = "";
    feedback.textContent = "";
    dialog.showModal();
  });
  cancel.addEventListener("click", () => { stopPicker(); dialog.close(); });
  dialog.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
    else stopPicker();
  });
  browse.addEventListener("click", async () => {
    if (busy || picker) return;
    const request = new AbortController();
    picker = request;
    updateControls();
    feedback.textContent = "请在系统窗口中选择项目文件夹。";
    try {
      const response = await fetch("/pick-project-folder", {
        method: "POST", headers, signal: AbortSignal.any([request.signal, AbortSignal.timeout(125_000)]),
      });
      const result = response.status === 204 ? undefined : await response.json().catch(() => undefined);
      if (picker !== request || !dialog.open) return;
      if (response.status === 204) { feedback.textContent = ""; return; }
      if (!response.ok || !result?.cwd) {
        feedback.textContent = result?.error || "无法使用系统文件夹选择窗口，请手动输入项目路径。";
        return;
      }
      input.value = result.cwd;
      picker = undefined;
      await addProject(result.cwd);
    } catch {
      if (picker === request) feedback.textContent = "未能选择文件夹，请重试或手动输入项目路径。";
    } finally {
      if (picker === request) {
        picker = undefined;
        updateControls();
        if (dialog.open) input.focus();
      }
    }
  });
  dialog.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    return addProject(input.value);
  });

  async function addProject(cwd) {
    if (busy || picker) return;
    busy = true;
    updateControls();
    feedback.textContent = "正在检查项目路径…";
    try {
      const response = await fetch("/state", { headers: projectHeaders(headers, cwd), signal: AbortSignal.timeout(5000) });
      const state = await response.json().catch(() => undefined);
      if (!response.ok || !state?.cwd) throw new Error(state?.error || "无法检查项目路径，请确认工作台已连接。");
      onAdd(state.cwd);
      dialog.close();
    } catch (error) {
      feedback.textContent = error.message || "无法检查项目路径，请重试。";
    } finally {
      busy = false;
      updateControls();
      if (dialog.open) input.focus();
    }
  }
}
