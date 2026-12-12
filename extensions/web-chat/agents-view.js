import { projectHeaders } from "./project-view.js";

export function createAgentsView(headers, activeDirectory) {
  const dialog = document.querySelector("#agents-dialog");
  const files = document.querySelector("#agents-files");
  const template = document.querySelector("#agents-editor");
  const close = dialog.querySelector("button");

  function canClose() {
    if (files.querySelector("[aria-busy=true]")) return false;
    const dirty = [...files.querySelectorAll("textarea")].some((field) => field.value !== field.defaultValue);
    return !dirty || window.confirm("放弃未保存的 AGENTS.md 修改？");
  }
  close.addEventListener("click", () => { if (canClose()) dialog.close(); });
  dialog.addEventListener("cancel", (event) => { if (!canClose()) event.preventDefault(); });
  document.querySelector("#open-agents").addEventListener("click", () => {
    files.replaceChildren();
    editor("global", "全局");
    editor("project", "当前项目", activeDirectory());
    dialog.showModal();
  });

  function editor(scope, label, cwd) {
    const section = template.content.firstElementChild.cloneNode(true);
    files.append(section);
    section.querySelector("h3").textContent = label;
    const path = section.querySelector("code");
    const field = section.querySelector("textarea");
    const button = section.querySelector("button");
    const status = section.querySelector("[role=status]");
    field.setAttribute("aria-label", `${label} AGENTS.md`);
    if (scope === "project" && !cwd) {
      path.textContent = "请先打开项目会话。";
      field.hidden = button.hidden = true;
      return;
    }
    let version;
    function updateButton() {
      button.disabled = !version || (version !== "missing" && field.value === field.defaultValue);
    }
    field.addEventListener("input", () => {
      updateButton();
      status.textContent = button.disabled ? "" : "未保存";
    });
    button.addEventListener("click", () => request(true));
    void request(false);

    async function request(save) {
      const scoped = projectHeaders(headers, cwd);
      if (save) scoped["x-pi-version"] = version;
      section.setAttribute("aria-busy", String(save));
      field.disabled = button.disabled = true;
      status.textContent = save ? "正在保存…" : "正在查找…";
      try {
        const response = await fetch(`/agents-file?scope=${scope}`, {
          method: save ? "POST" : "GET", headers: scoped, body: save ? field.value : undefined,
          signal: AbortSignal.timeout(10000),
        });
        const data = await response.json();
        if (!response.ok) {
          status.textContent = data.error || "操作失败，请重试。";
          return;
        }
        path.textContent = data.path;
        version = data.version;
        field.defaultValue = field.value = data.text.replace(/\r\n?/g, "\n");
        button.textContent = version === "missing" ? "创建" : "保存";
        status.textContent = save ? "已保存" : version === "missing" ? "尚未创建" : "已找到";
      } catch {
        status.textContent = save ? "无法确认是否保存，请检查本地文件。" : "读取失败，请重新打开。";
      } finally {
        section.removeAttribute("aria-busy");
        field.disabled = !version;
        updateButton();
      }
    }
  }
}
