export function createRenameView(save) {
  const dialog = document.querySelector("#rename-dialog");
  const input = document.querySelector("#rename-title-input");
  const cancel = document.querySelector("#cancel-rename");
  const confirm = document.querySelector("#confirm-rename");
  const feedback = document.querySelector("#rename-feedback");
  let target;

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (confirm.disabled) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    const button = document.querySelector(`#sessions [data-rename-session="${CSS.escape(target)}"]:enabled`);
    (button ?? document.querySelector("#session-search")).focus({ preventScroll: true });
  });
  dialog.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (confirm.disabled) return;
    const name = input.value.trim();
    if (!name) {
      feedback.textContent = "请输入会话标题。";
      input.focus();
      return;
    }
    input.readOnly = cancel.disabled = confirm.disabled = true;
    feedback.textContent = "正在保存…";
    try {
      await save(target, name);
      dialog.close();
    } catch (error) {
      feedback.textContent = error.message;
      input.focus();
    } finally {
      input.readOnly = cancel.disabled = confirm.disabled = false;
    }
  });

  return ({ id, name }) => {
    if (dialog.open) return;
    target = id;
    input.value = name;
    feedback.textContent = "";
    dialog.showModal();
    input.select();
  };
}
