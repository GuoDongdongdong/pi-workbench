export function createShareView(headers) {
  const dialog = document.querySelector("#share-dialog");
  const confirm = document.querySelector("#confirm-share");
  const cancel = document.querySelector("#cancel-share");
  const regenerate = document.querySelector("#regenerate-share");
  const feedback = document.querySelector("#share-feedback");
  const result = document.querySelector("#share-result");
  const url = document.querySelector("#share-url");
  const openLink = document.querySelector("#open-share-link");
  const openGist = document.querySelector("#open-share-gist");
  let target;
  let uploading = false;
  let lookup;

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => { if (!dialog.open) lookup?.abort(); });
  dialog.addEventListener("cancel", (event) => { if (uploading) event.preventDefault(); });
  async function copyLink() {
    if (!url.value) return;
    url.select();
    try {
      await navigator.clipboard.writeText(url.value);
    } catch {
      // If clipboard access is blocked, leave the link selected for manual copying.
    }
  }

  url.addEventListener("click", copyLink);
  url.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void copyLink();
  });

  dialog.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!confirm.disabled && !confirm.hidden) void upload("reuse");
  });
  regenerate.addEventListener("click", () => {
    if (!result.hidden) void upload("regenerate");
  });

  async function upload(mode) {
    if (uploading) return;
    uploading = cancel.disabled = confirm.disabled = regenerate.disabled = true;
    feedback.textContent = mode === "regenerate" ? "正在重新生成分享链接…" : result.hidden ? "正在上传当前会话分支…" : "正在更新原分享链接…";
    try {
      const { session, leaf } = target;
      const response = await fetch(`/share?${new URLSearchParams({ session, mode })}`, {
        method: "POST", headers, body: leaf, signal: AbortSignal.timeout(90_000),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.kind !== "shared") {
        feedback.textContent = data.message ?? "无法确认分享结果，请先检查分享服务。";
        return;
      }
      showLink(data);
      feedback.textContent = "";
      focusLink();
    } catch {
      feedback.textContent = "无法确认分享是否成功。请先检查分享服务，再决定是否重试。";
    } finally {
      uploading = cancel.disabled = false;
      // Don't immediately retry an interrupted request: it may already have uploaded.
      regenerate.disabled = feedback.textContent !== "";
      confirm.hidden = true;
      cancel.textContent = "关闭";
    }
  }

  function showLink(data) {
    const link = new URL(data.url);
    if (link.protocol !== "https:" || link.username || link.password) throw new Error("Invalid share URL");
    url.value = openLink.href = link.href;
    const gist = URL.canParse(data.gistUrl) ? new URL(data.gistUrl) : undefined;
    openGist.hidden = true;
    openGist.removeAttribute("href");
    if (gist?.origin === "https://gist.github.com" && !gist.username && !gist.password && gist.href !== link.href) {
      openGist.href = gist.href;
      openGist.hidden = false;
    }
    result.hidden = false;
  }

  function focusLink() {
    url.focus({ preventScroll: true });
    url.select();
  }

  return async (session, leaf) => {
    if (dialog.open) return;
    target = { session, leaf };
    lookup?.abort();
    const request = new AbortController();
    lookup = request;
    feedback.textContent = "";
    url.value = "";
    openLink.removeAttribute("href");
    openGist.removeAttribute("href");
    openGist.hidden = true;
    result.hidden = true;
    regenerate.disabled = false;
    confirm.hidden = confirm.disabled = true;
    confirm.textContent = "上传并生成链接";
    cancel.textContent = "取消";
    dialog.showModal();
    try {
      const response = await fetch(`/share?${new URLSearchParams({ session })}`, {
        headers, signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
      });
      if (!response.ok) throw new Error();
      const { record } = await response.json();
      if (request.signal.aborted || !dialog.open) return;
      if (record) {
        showLink(record);
        if (record.leaf === leaf || record.destination === "radius") {
          if (record.leaf !== leaf) feedback.textContent = "此 Radius 链接仍指向原快照，无法原址更新。";
          cancel.textContent = "关闭";
          focusLink();
          return;
        }
        feedback.textContent = "当前会话有新内容，请点击更新";
        confirm.textContent = "更新";
      }
      confirm.hidden = confirm.disabled = false;
      confirm.focus({ preventScroll: true });
    } catch {
      if (!request.signal.aborted && dialog.open) feedback.textContent = "无法读取分享记录，请关闭弹窗后重试。";
    }
  };
}
