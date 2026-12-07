export function createQuotaView({ status, refresh, headers }) {
  const percent = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const resetTime = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  let session;
  let nextUpdate = 0;
  let loading;

  refresh.addEventListener("click", () => {
    if (session !== undefined) void load();
  });

  async function load() {
    if (loading) return;
    const request = new AbortController();
    loading = request;
    refresh.disabled = true;
    try {
      const response = await fetch(`/codex-quota?session=${encodeURIComponent(session)}`, {
        headers, signal: AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]),
      });
      if (!response.ok) throw new Error();
      const quota = await response.json();
      if (loading !== request) return;
      switch (quota.kind) {
        case "ready":
          status.textContent = `${windowText("5小时", quota.fiveHours)}\n${windowText("一周", quota.oneWeek)}`;
          break;
        case "not_connected":
          status.textContent = "请在 Pi 中用 /login 登录 OpenAI Codex";
          break;
        case "auth_failed":
          status.textContent = "Codex 账号验证失败，请检查 Pi 中的登录状态";
          break;
        default:
          status.textContent = "暂时取不到额度";
      }
    } catch {
      if (loading === request) status.textContent = "暂时取不到额度";
    } finally {
      if (loading === request) {
        loading = undefined;
        nextUpdate = Date.now() + 60_000;
        refresh.disabled = false;
      }
    }
  }

  function windowText(label, quota) {
    if (!quota) return `${label}：未提供`;
    const reset = quota.resetsAt ? ` · ${resetTime.format(quota.resetsAt)} 重置` : "";
    return `${label} ${percent.format(quota.remaining)}%${reset}`;
  }

  return (currentSession) => {
    if (currentSession !== session) {
      loading?.abort();
      loading = undefined;
      session = currentSession;
      nextUpdate = 0;
      refresh.disabled = true;
      status.textContent = currentSession === undefined ? "未连接" : "读取中…";
    }
    if (session !== undefined && Date.now() >= nextUpdate) void load();
  };
}
