export function createModelPicker(headers, onChanged) {
  const dialog = document.querySelector("#model-picker");
  const search = document.querySelector("#model-search");
  const list = document.querySelector("#model-options");
  const feedback = document.querySelector("#model-feedback");
  const dismiss = document.querySelector("#close-models");
  let current;

  dismiss.addEventListener("click", close);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (!current?.pending) close();
  });
  search.addEventListener("input", render);
  list.addEventListener("click", (event) => {
    const option = event.target.closest("button[data-model]");
    if (option && !option.disabled) void select(option.dataset.model);
  });

  function close() {
    current = undefined;
    if (dialog.open) dialog.close();
  }

  function render() {
    const filter = search.value.trim().toLocaleLowerCase();
    const fragment = document.createDocumentFragment();
    for (const model of current.models) {
      const key = `${model.provider}/${model.id}`;
      if (filter && !`${model.name} ${key}`.toLocaleLowerCase().includes(filter)) continue;
      const option = document.createElement("button");
      option.type = "button";
      option.className = "session-option";
      option.dataset.model = key;
      const name = document.createElement("span");
      name.textContent = model.name;
      const detail = document.createElement("small");
      detail.textContent = key;
      option.append(name, detail);
      if (key === current.currentModel) {
        option.disabled = true;
        option.setAttribute("aria-current", "true");
        detail.textContent += " · 当前模型";
      }
      fragment.append(option);
    }
    feedback.textContent = fragment.childElementCount ? "" : filter ? "没有匹配的模型。" : "没有可用模型。请在 Pi 中登录或配置模型提供商。";
    list.replaceChildren(fragment);
    list.scrollTop = 0;
  }

  async function select(key) {
    const picker = current;
    if (!picker || picker.pending) return;
    picker.pending = true;
    search.disabled = dismiss.disabled = list.inert = true;
    feedback.textContent = "正在切换模型…";
    try {
      const response = await fetch(`/command?${new URLSearchParams({ session: picker.session })}`, {
        method: "POST", headers, body: `/model ${key}`, signal: AbortSignal.timeout(35_000),
      });
      if (current !== picker) return;
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        if (current === picker) feedback.textContent = result.message ?? "未能切换模型，请确认当前会话空闲。";
        return;
      }
      close();
      onChanged();
    } catch {
      if (current === picker) feedback.textContent = "无法确认模型是否已切换，请检查连接。";
    } finally {
      if (current === picker) {
        picker.pending = false;
        search.disabled = dismiss.disabled = list.inert = false;
        search.focus({ preventScroll: true });
      }
    }
  }

  return {
    open(session, { models, currentModel }) {
      current = { session, models, currentModel, pending: false };
      search.value = "";
      search.disabled = dismiss.disabled = list.inert = false;
      render();
      if (!dialog.open) dialog.showModal();
    },
    close,
  };
}
