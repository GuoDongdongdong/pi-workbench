import { bar, button, cost, count, duration, el, fields, link, section, sessionName, showDetail, table, time, viewUrl } from "./observability-ui.js";

const tabs = { trace: "追踪", turns: "轮次", tools: "工具", events: "事件", context: "上下文" };
const kinds = { run: "提问", turn: "轮次", model: "模型", tool: "工具" };
const eventLabels = new Map(Object.entries({
  session_start: "会话开始", session_shutdown: "会话关闭", session_info_changed: "会话信息变更", agent_start: "任务开始", agent_end: "任务结束",
  turn_start: "轮次开始", turn_end: "轮次结束", message_start: "消息开始", message_end: "消息结束", tool_call: "请求调用工具",
  tool_result: "工具结果", tool_execution_start: "工具执行开始", tool_execution_end: "工具执行结束", model_select: "选择模型",
  provider_request: "模型请求", provider_response: "模型响应", compaction: "压缩上下文", branch_nav: "切换分支", error: "错误", custom: "自定义事件",
}));
const openRuns = new Map();
let defaultOpen = true;
let failuresOnly = false;
let eventQuery = "";
let restoredSpan = false;

function sessionTab(params) {
  const tab = params.get("tab");
  return Object.hasOwn(tabs, tab) ? tab : "trace";
}

export async function loadSession(get, id, params) {
  const path = `/sessions/${encodeURIComponent(id)}`;
  const tab = sessionTab(params);
  const route = { trace: "timeline", turns: "spans", tools: "spans", events: "events", context: "timeline" }[tab];
  return Promise.all([get(`${path}/trace`), get(`${path}/${route}`)]);
}

export function renderSession([summary, data], id, params, get) {
  const session = summary.session;
  if (!session) return [el("p", "obs-note", "没有找到这条会话记录，可能已超过数据保留期限。")];
  const tab = sessionTab(params);
  document.querySelector("#obs-title").textContent = sessionName(session);
  document.querySelector("#obs-description").textContent = session.cwd || "未记录项目";
  const nav = el("nav", "obs-nav", link("返回会话列表", viewUrl("sessions"), "quiet disclosure-link"));
  nav.setAttribute("aria-label", "会话详情视图");
  for (const [key, label] of Object.entries(tabs)) {
    const anchor = link(label, viewUrl("session", { session: id, tab: key }), "quiet disclosure-link");
    if (tab === key) anchor.setAttribute("aria-current", "page");
    nav.append(anchor);
  }
  const metrics = summary.metrics;
  const context = summary.context_usage;
  const strip = fields([
    ["轮次", count(metrics.turns)], ["工具调用 / 失败", `${count(metrics.tool_calls)} / ${count(metrics.tool_failures)}`],
    ["输入 / 输出 Token", `${count(metrics.input_tokens)} / ${count(metrics.output_tokens)}`], ["费用（美元）", cost(metrics.cost_usd)],
    ["最近上下文占用", context?.percent == null ? "待估算或未记录" : `${context.percent.toFixed(1)}%`],
  ], "obs-metrics");
  let body;
  switch (tab) {
    case "trace": body = traceView(data, id, get); break;
    case "turns": body = turnsView(data.turns); break;
    case "tools": body = toolCallsView(data.tools); break;
    case "events": body = eventsView(data.events); break;
    case "context": body = contextView(session, context, data.runs); break;
  }
  return [nav, strip, body];
}

function traceView(timeline, id, get) {
  const list = el("div", "");
  const only = el("input", "");
  only.type = "checkbox";
  only.checked = failuresOnly;
  const groups = [...timeline.runs].reverse();
  const spans = groups.flatMap(flatten);
  const failed = spans.filter((span) => span.error);
  let failureIndex = -1;
  const next = button("下一个失败", () => {
    failureIndex = (failureIndex + 1) % failed.length;
    const trigger = [...list.querySelectorAll("button[data-span]")].find((node) => node.dataset.span === failed[failureIndex].id);
    if (!trigger) return;
    trigger.closest("details").open = true;
    trigger.focus();
    trigger.click();
  });
  next.disabled = !failed.length;

  function renderRuns() {
    const matching = failuresOnly ? groups.filter(hasFailure) : groups;
    list.replaceChildren(...matching.map((run) => {
      const details = el("details", "obs-run", el("summary", "", `${time(run.start_ts)} · ${spanName(run)}`),
        renderSpan(run, Math.max(1, timeline.end_ms), (span) => openSpan(span, id, get)));
      details.open = openRuns.get(run.id) ?? defaultOpen;
      details.addEventListener("toggle", () => { if (details.isConnected) openRuns.set(run.id, details.open); });
      return details;
    }));
    if (!matching.length) list.append(el("p", "obs-note", failuresOnly ? "这条会话没有已记录的失败。" : "还没有可显示的追踪记录。"));
  }
  only.addEventListener("change", () => { failuresOnly = only.checked; renderRuns(); });
  const setOpen = (value) => {
    defaultOpen = value;
    openRuns.clear();
    for (const details of list.querySelectorAll("details")) details.open = value;
  };
  renderRuns();
  const requested = new URLSearchParams(location.search).get("span");
  if (requested && !restoredSpan) {
    restoredSpan = true;
    const span = spans.find((item) => item.id === requested);
    if (span) queueMicrotask(() => void openSpan(span, id, get));
  }
  return section("调用时间线", el("p", "obs-note", "最近提问排在最上方。条形共用会话时间轴，点击可查看调用详情。"),
    el("div", "obs-filters obs-trace-controls", button("全部折叠", () => setOpen(false)), button("全部展开", () => setOpen(true)),
      el("label", "", only, "仅显示失败"), next), list);
}

function hasFailure(span) {
  return span.error || span.children.some(hasFailure);
}

function flatten(span) {
  return [span, ...span.children.flatMap(flatten)];
}

function spanName(span) {
  if (span.kind === "run") {
    if (span.name === "Session") return "会话活动";
    if (!span.name || span.name === "Prompt") return "未记录提问";
  }
  if (span.kind === "turn") return span.name.replace(/^Turn\s*/i, "第 ") + " 轮";
  if (span.kind === "model" && span.requested_model && span.response_model && span.requested_model !== span.response_model) {
    return `${span.requested_model} → ${span.response_model}`;
  }
  return span.name || kinds[span.kind];
}

function renderSpan(span, scale, open) {
  const state = span.error ? "失败" : span.interrupted ? "已中断" : span.open ? "未结束" : "";
  const trigger = button("", () => void open(span), "obs-span");
  trigger.dataset.span = span.id;
  if (span.error) trigger.dataset.error = "";
  trigger.append(el("span", "obs-span-name", `${kinds[span.kind]} · ${spanName(span)}`, ...(state ? [el("small", "", state)] : [])),
    bar(scale, [[span.start_ms, span.end_ms - span.start_ms]]), el("span", "obs-number", duration(span.duration_ms)));
  const children = failuresOnly ? span.children.filter(hasFailure) : span.children;
  return children.length ? el("div", "", trigger, el("div", "obs-children", ...children.map((child) => renderSpan(child, scale, open)))) : trigger;
}

async function openSpan(span, id, get) {
  const url = new URL(location.href);
  url.searchParams.set("span", span.id);
  history.replaceState(null, "", url);
  const raw = el("div", "obs-note", "正在加载原始事件…");
  const dialog = showDetail(spanName(span), fields([
    ["类型", kinds[span.kind]], ["开始时间", time(span.start_ts)], ["耗时", duration(span.duration_ms)], ["详情", span.detail],
    ["请求模型", span.requested_model], ["实际响应模型", span.response_model], ["退出码", count(span.exit_code)],
    ["输入 / 输出 Token", `${count(span.input_tokens)} / ${count(span.output_tokens)}`], ["费用", cost(span.cost_usd)],
  ]), ...(span.error_text ? [section("错误输出", el("pre", "", span.error_text))] : []),
  ...(span.kind === "model" ? [section("模型回复", el("pre", "", span.response_text || "未记录可见回复（可能只有工具调用）。"),
    ...(span.response_text_truncated ? [el("p", "obs-note", "回复已截断。")] : []))] : []), section("原始事件", raw));
  dialog.addEventListener("close", () => {
    url.searchParams.delete("span");
    history.replaceState(null, "", url);
  }, { once: true });
  try {
    const { events } = await get(`/sessions/${encodeURIComponent(id)}/events`);
    const seqs = new Set(span.event_seqs);
    const matches = events.filter((event) => seqs.has(event.seq)).reverse();
    raw.replaceChildren(...matches.map(eventPayload));
    if (matches.length < seqs.size || !matches.length) raw.append(el("p", "obs-note", "部分或全部事件不在最近 1000 条记录中，或未保留。"));
  } catch {
    raw.textContent = "暂时无法载入原始事件。";
  }
}

function turnsView(turns) {
  const maximum = Math.max(0, ...turns.map((turn) => turn.duration_ms));
  const chart = turns.length ? el("div", "obs-chart", ...turns.map((turn) => {
    const model = turn.provider_ms ?? 0;
    const tool = turn.tool_ms ?? 0;
    const other = Math.max(0, turn.duration_ms - model - tool);
    const segments = [[0, model, "obs-model"], [model, tool, ""], [model + tool, other, "obs-unattributed"]].filter(([start, width]) => width > 0 && start < maximum);
    return el("div", "obs-chart-row", turnLabel(turn), bar(maximum, segments), duration(turn.duration_ms));
  })) : el("p", "obs-note", "还没有结束或中断的轮次。");
  return section("逐轮耗时", el("p", "obs-note", "从左到右：模型、工具、未归因时间。未归因时间是剩余耗时，不代表扩展开销。"), chart,
    table("轮次明细", ["轮次 / 开始时间", "耗时", "模型", "工具", "调用 / 失败", "输入 / 输出 Token", "费用"], turns.map((row) => [
      el("div", "", turnLabel(row), el("small", "", time(row.start_ts))), duration(row.duration_ms), duration(row.provider_ms), duration(row.tool_ms),
      `${count(row.tool_calls)} / ${count(row.tool_errors)}`, `${count(row.input_tokens)} / ${count(row.output_tokens)}`, cost(row.cost_usd),
    ])));
}

function turnLabel(turn) {
  return `第 ${turn.turn_index ?? "—"} 轮${turn.interrupted ? "（中断）" : ""}`;
}

function toolCallsView(tools) {
  return section("会话工具调用", table("会话工具调用", ["工具", "开始时间", "状态", "耗时", "退出码"], tools.map((row) => [
    el("div", "", row.tool_name || "未命名工具", ...(row.error_text ? [el("details", "", el("summary", "", "查看错误输出"), el("pre", "", row.error_text))] : [])),
    time(row.start_ts), row.is_error ? "失败" : row.end_ts ? "完成" : "未结束", duration(row.duration_ms), count(row.exit_code),
  ])));
}

function eventPayload(event) {
  const label = eventLabels.get(event.type) || event.type;
  return el("details", "", el("summary", "", `#${event.seq} · ${label} · ${time(event.ts)}`), el("pre", "", JSON.stringify(event, null, 2)));
}

function eventsView(events) {
  const search = el("input", "");
  search.type = "search";
  search.placeholder = "事件类型、模型或载荷";
  search.value = eventQuery;
  const list = el("div", "");
  function renderEvents() {
    eventQuery = search.value;
    const query = eventQuery.trim().toLowerCase();
    const matching = query ? events.filter((event) => [eventLabels.get(event.type), event.type, event.model, JSON.stringify(event.payload)].some((text) => text?.toLowerCase().includes(query))) : events;
    list.replaceChildren(table("原始事件", ["事件 / 序号", "时间"], matching.map((event) => [
      button(`${eventLabels.get(event.type) || event.type} #${event.seq}`, () => showDetail("事件载荷", el("pre", "", JSON.stringify(event, null, 2)))), time(event.ts),
    ]), "没有符合条件的事件。"));
  }
  search.addEventListener("input", renderEvents);
  renderEvents();
  return section("事件日志", el("p", "obs-note", "显示最近 1000 条事件，点击可查看原始内容。"), el("label", "obs-filters", "搜索事件", search), list);
}

function contextView(session, context, runs) {
  return section("上下文快照", fields([
    ["工作目录", session.cwd], ["会话文件", session.session_file], ["模型", context?.model ?? session.model],
    ["提供商", session.provider], ["标签", session.tags?.join("、") || "—"], ["快照时间", time(context?.ts)],
    ["已用 / 容量 Token", `${count(context?.tokens)} / ${count(context?.context_window)}`],
    ["估算占用", context?.percent == null ? "待估算或未记录" : `${context.percent.toFixed(1)}%`],
  ]), el("h3", "", "已记录的提问"), runs.length ? el("ol", "", ...runs.map((run) => el("li", "obs-note", spanName(run)))) : el("p", "obs-note", "没有记录。"));
}
