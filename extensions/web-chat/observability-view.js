import { trackBrowserPage } from "./browser-presence.js";
import { readLocalAccessToken } from "./local-access.js";
import { loadSession, renderSession } from "./observability-session.js";
import { bar, cost, count, duration, el, fields, link, section, sessionName, table, time, viewUrl } from "./observability-ui.js";

const params = new URLSearchParams(location.search);
const cwd = params.get("cwd");
if (cwd) document.querySelector(".primary-nav-link").href = `/?${new URLSearchParams({ cwd })}`;
const view = ["sessions", "tools", "session"].includes(params.get("view")) ? params.get("view") : "overview";
const session = params.get("session");
const content = document.querySelector("#obs-content");
const status = document.querySelector("#obs-status");
const range = document.querySelector("#obs-range");
const auto = document.querySelector("#obs-live");
const refresh = document.querySelector("#obs-refresh");
const titles = { overview: "可观测性", sessions: "会话", tools: "工具", session: "会话详情" };
const serviceError = "无法连接观测服务。请确认已启用 pi-observability，并启动一个加载了该扩展的 Pi 会话。";
let token = await readLocalAccessToken();
if (!token) {
  try { token = localStorage.getItem("pi.web-chat-token"); } catch { /* Browser storage may be disabled. */ }
}

if (/^[a-f0-9]{64}$/.test(token ?? "")) trackBrowserPage(token);

let snapshot;
let loading = false;
let live = true;
let project = "";
let query = "";

if (["1", "7", "14", "all"].includes(params.get("range"))) range.value = params.get("range");
document.querySelector("#obs-range-label").hidden = view === "session";
document.querySelector("#obs-title").textContent = titles[view];
for (const anchor of document.querySelectorAll("[data-view]")) {
  anchor.href = viewUrl(anchor.dataset.view);
  if (anchor.dataset.view === (view === "session" ? "sessions" : view)) anchor.setAttribute("aria-current", "page");
}
range.addEventListener("change", () => {
  const url = new URL(location.href);
  url.searchParams.set("range", range.value);
  location.assign(url);
});
auto.addEventListener("click", () => {
  live = !live;
  auto.setAttribute("aria-pressed", String(live));
  if (live) void update();
  else if (snapshot) status.textContent = "已暂停自动刷新。";
});
refresh.addEventListener("click", () => void update());

if (!/^[a-f0-9]{64}$/.test(token ?? "")) {
  status.textContent = "无法连接本机工作台，请确认服务正在运行并刷新页面。";
} else if (view === "session" && !/^[a-zA-Z0-9_-]{1,128}$/.test(session ?? "")) {
  status.textContent = "会话链接无效。请从会话列表重新打开。";
} else {
  auto.disabled = refresh.disabled = false;
  void update();
  window.setInterval(refreshIfIdle, 5000);
  document.addEventListener("visibilitychange", refreshIfIdle);
}

function refreshIfIdle() {
  if (live && !document.hidden && !content.contains(document.activeElement) && !document.querySelector("dialog[open]")) void update();
}

async function get(path) {
  const response = await fetch(`/api/observability${path}`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  if (response?.status === 403) throw new Error("工作台连接已失效，请刷新页面。");
  if (!response?.ok) throw new Error(serviceError);
  return response.json().catch(() => { throw new Error(serviceError); });
}

async function update() {
  if (loading) return;
  loading = true;
  refresh.disabled = true;
  try {
    const since = range.value === "all" ? "" : `?${new URLSearchParams({ since: new Date(Date.now() - Number(range.value) * 86400000).toISOString() })}`;
    let data;
    switch (view) {
      case "session": data = await loadSession(get, session, params); break;
      case "sessions": data = await get(`/stats/sessions${since}`); break;
      case "tools": data = await Promise.all([get(`/stats/tools${since}`), get(`/stats/failures${since}`)]); break;
      default:
        data = await get(`/stats/overview${since}`);
        // The server echoes the moving range start, which doesn't change what is rendered.
        delete data.since;
    }
    const next = JSON.stringify(data);
    if (next !== snapshot) {
      const nodes = view === "session" ? renderSession(data, session, params, get)
        : view === "sessions" ? [sessionsView(data.sessions)]
        : view === "tools" ? toolsView(...data) : overviewView(data);
      content.replaceChildren(...nodes);
      snapshot = next;
    }
    const message = live ? "已连接 · 每 5 秒自动刷新" : "已暂停自动刷新。";
    if (status.textContent !== message) status.textContent = message;
  } catch (error) {
    const message = `${error.message}${snapshot ? " 下方是上次成功加载的数据。" : ""}`;
    if (status.textContent !== message) status.textContent = message;
  } finally {
    loading = false;
    refresh.disabled = false;
  }
}

function overviewView({ totals, daily, tools, sessions }) {
  const errorRate = totals.tool_calls ? `${(totals.tool_errors / totals.tool_calls * 100).toFixed(1)}%` : "—";
  const metrics = fields([
    ["总费用（美元）", cost(totals.cost_usd)], ["会话 / 轮次", `${count(totals.sessions)} / ${count(totals.turns)}`],
    ["工具调用 / 失败率", `${count(totals.tool_calls)} / ${errorRate}`],
    ["输入 / 输出 Token", `${count(totals.input_tokens)} / ${count(totals.output_tokens)}`],
    ["缓存读取 / 写入 Token", `${count(totals.cache_read_tokens)} / ${count(totals.cache_write_tokens)}`],
    ["模型延迟 P50 / P95", `${duration(totals.provider_p50_ms)} / ${duration(totals.provider_p95_ms)}`],
  ], "obs-metrics");
  return [metrics, el("div", "obs-columns",
    section("每日费用", dailyChart(daily, "cost_usd", cost)), section("每日轮次", dailyChart(daily, "turns", count))),
  section("最慢的工具（按 P95）", toolsTable([...tools].sort((a, b) => b.p95_ms - a.p95_ms).slice(0, 8))),
  section("最近会话", sessionsTable(sessions))];
}

function dailyChart(daily, key, format) {
  if (!daily.length) return el("p", "obs-note", "这个时间范围内还没有观测数据。");
  const maximum = Math.max(...daily.map((day) => day[key]));
  return el("div", "obs-chart", ...daily.map((day) => el("div", "obs-chart-row", day.day,
    bar(maximum, day[key] > 0 ? [[0, day[key]]] : []), el("span", "obs-number", format(day[key])))));
}

function sessionsView(sessions) {
  const projects = [...new Set(sessions.map((row) => row.cwd).filter(Boolean))].sort();
  const search = el("input", "");
  search.type = "search";
  search.value = query;
  search.placeholder = "名称、模型或会话 ID";
  const select = el("select", "", new Option("全部项目", ""), ...projects.map((path) => new Option(path, path)));
  select.value = projects.includes(project) ? project : "";
  const results = el("div", "");
  function renderResults() {
    project = select.value;
    query = search.value;
    const keyword = query.trim().toLowerCase();
    const matching = sessions.filter((row) => (!project || row.cwd === project) &&
      (!keyword || [sessionName(row), row.session_id, row.model, row.cwd].some((value) => value?.toLowerCase().includes(keyword))));
    results.replaceChildren(el("p", "obs-note", `${count(matching.length)} 个会话${sessions.length === 500 ? "（从最近 500 条记录中筛选）" : ""}`), sessionsTable(matching));
  }
  search.addEventListener("input", renderResults);
  select.addEventListener("change", renderResults);
  renderResults();
  return el("section", "", el("div", "obs-filters", el("label", "", "项目", select), el("label", "", "搜索", search)), results);
}

function sessionsTable(sessions) {
  return table("会话统计", ["会话 / 项目", "最近活动", "轮次", "工具调用 / 失败", "输入 / 输出 Token", "费用"], sessions.map((row) => [
    el("div", "", link(sessionName(row), viewUrl("session", { session: row.session_id })), el("small", "", row.cwd || "未记录项目"),
      ...(row.model ? [el("small", "", row.model)] : [])),
    time(row.last_ts), count(row.turns), `${count(row.tool_calls)} / ${count(row.tool_errors)}`,
    `${count(row.input_tokens)} / ${count(row.output_tokens)}`, cost(row.cost_usd),
  ]), "没有符合条件的会话。");
}

function toolsTable(tools) {
  return table("工具统计", ["工具", "调用", "失败", "P50", "P95", "最长", "总耗时"], tools.map((row) => [
    row.name, count(row.calls), count(row.errors), duration(row.p50_ms), duration(row.p95_ms), duration(row.max_ms), duration(row.total_ms),
  ]));
}

function toolsView({ tools }, { failures }) {
  return [section("工具统计", toolsTable(tools)), section("最近失败", table("最近失败", ["调用 / 错误", "发生时间", "耗时", "退出码"], failures.map((row) => [
    el("div", "", link(`${row.kind === "tool" ? "工具" : "模型"}：${row.name}`, viewUrl("session", { session: row.session_id, span: row.span_id })),
      el("small", "", sessionName(row)), ...(row.error_text ? [el("details", "", el("summary", "", "查看错误输出"), el("pre", "", row.error_text))] : [])),
    time(row.ts), duration(row.duration_ms), count(row.exit_code),
  ]), "这个时间范围内没有失败记录。"))];
}
