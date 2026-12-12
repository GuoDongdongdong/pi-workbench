// Confirms a new prompt version without changing the composer's unsent draft.
export function createEditPromptView(headers, isCurrent, isRunning) {
  const dialog = document.querySelector("#edit-prompt-dialog");
  const input = document.querySelector("#edit-prompt-text");
  const feedback = document.querySelector("#edit-prompt-feedback");
  const runningWarning = document.querySelector("#edit-prompt-running");
  const cancel = document.querySelector("#cancel-edit-prompt");
  const confirm = document.querySelector("#confirm-edit-prompt");
  let target;
  let pending = false;

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
  const form = dialog.querySelector("form");
  input.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.key !== "Enter"
      || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    if (!event.repeat && !pending && !confirm.disabled) form.requestSubmit(confirm);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (confirm.disabled) return;
    if (!isCurrent(target)) {
      feedback.textContent = "当前会话已变化，请关闭后重新编辑。";
      confirm.disabled = true;
      return;
    }
    const text = input.value.trim();
    if (!text && !target.hasImages) {
      feedback.textContent = "请输入要重发的内容。";
      input.focus();
      return;
    }
    const allowAbort = !runningWarning.hidden;
    pending = input.readOnly = cancel.disabled = confirm.disabled = true;
    feedback.textContent = allowAbort ? "正在终止任务，停稳后将创建新版本并重发…" : "正在创建新版本并重发…";
    let retry = false;
    try {
      const query = new URLSearchParams({ session: target.session, leaf: target.leaf, target: target.id });
      if (allowAbort) query.set("abort", "1");
      const response = await fetch(`/edit-prompt?${query}`, {
        method: "POST", headers, body: text, signal: AbortSignal.timeout(155_000),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 202 && result.kind === "sent") dialog.close();
      else {
        retry = response.status === 413 || result.kind === "failed";
        feedback.textContent = result.message ?? (response.status === 413 ? "提问文字超过 64 KiB。" : "无法确认重发，请先查看正文。");
      }
    } catch {
      feedback.textContent = "连接中断，无法确认是否重发。修改文字仍在此处，请先查看正文。";
    } finally {
      pending = input.readOnly = cancel.disabled = false;
      confirm.disabled = !retry;
      update();
    }
  });

  function update() {
    if (!dialog.open || pending) return;
    const running = isRunning();
    runningWarning.hidden = !running;
    if (running) dialog.setAttribute("aria-describedby", runningWarning.id);
    else dialog.removeAttribute("aria-describedby");
    const label = running ? "终止并重发" : "确认";
    if (confirm.textContent !== label) confirm.textContent = label;
  }

  return {
    open(entry) {
      if (dialog.open) return;
      target = entry;
      input.value = entry.text;
      confirm.disabled = false;
      feedback.textContent = "";
      dialog.showModal();
      update();
    },
    update,
  };
}
