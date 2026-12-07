export function createRestartView(headers) {
  const dialog = document.querySelector("#restart-dialog");
  const cancel = document.querySelector("#cancel-restart");
  const confirm = document.querySelector("#confirm-restart");
  const feedback = document.querySelector("#restart-feedback");
  let busy = false;

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
  dialog.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = cancel.disabled = confirm.disabled = true;
    feedback.textContent = "正在检查所有会话…";
    try {
      const response = await fetch("/restart", { method: "POST", headers, signal: AbortSignal.timeout(5000) });
      if (response.status === 409) {
        const { error } = await response.json();
        feedback.textContent = error;
        return;
      }
      if (response.status !== 202) throw new Error();
      const { instance } = await response.json();
      feedback.textContent = "正在重启工作台，网页会自动重新连接…";
      for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const next = await fetch("/state", { headers, signal: AbortSignal.timeout(1000) })
          .then((state) => state.ok ? state.json() : undefined).catch(() => undefined);
        if (next?.workspace && next.instance && next.instance !== instance) {
          location.reload();
          return;
        }
      }
      feedback.textContent = "未能重新连接。请确认工作台仍在运行，再刷新网页。";
    } catch {
      feedback.textContent = "未能确认重启，请检查工作台连接后重试。";
    } finally {
      busy = cancel.disabled = confirm.disabled = false;
    }
  });

  return () => {
    if (dialog.open) return;
    feedback.textContent = "";
    dialog.showModal();
  };
}
