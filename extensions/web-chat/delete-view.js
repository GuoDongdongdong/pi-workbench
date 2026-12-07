export function createDeleteView(headers, isCurrent, onDeleted) {
  const dialog = document.querySelector("#delete-dialog");
  const name = document.querySelector("#delete-name");
  const cancel = document.querySelector("#cancel-delete");
  const confirm = document.querySelector("#confirm-delete");
  const feedback = document.querySelector("#delete-feedback");
  let target;
  let pending = false;

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
  dialog.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (pending || confirm.disabled) return;
    if (!isCurrent(target)) {
      feedback.textContent = "当前会话或内容已变化，请关闭后重新确认。";
      confirm.disabled = true;
      return;
    }
    pending = confirm.disabled = cancel.disabled = true;
    feedback.textContent = "正在删除会话…";
    try {
      const { id, leaf } = target;
      const response = await fetch(`/session?${new URLSearchParams({ session: id, leaf })}`, {
        method: "DELETE", headers, signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 204) {
        dialog.close();
        onDeleted(id);
      } else {
        const body = await response.json().catch(() => ({}));
        feedback.textContent = body.error ?? "未能删除会话，请关闭后检查会话状态。";
      }
    } catch {
      feedback.textContent = "无法确认是否已删除，请关闭后检查会话列表。";
    } finally {
      pending = cancel.disabled = false;
    }
  });

  return (session) => {
    if (dialog.open) return;
    target = session;
    name.textContent = session.name;
    feedback.textContent = "";
    confirm.disabled = false;
    dialog.showModal();
  };
}
