const numberFormat = new Intl.NumberFormat("zh-CN");
const currencyFormat = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 });
const timeFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "medium" });

export const count = (value) => value == null ? "—" : numberFormat.format(value);
export const cost = (value) => value == null ? "—" : currencyFormat.format(value);
export const duration = (value) => value == null ? "—" : value < 1000 ? `${Math.round(value)} 毫秒` : `${(value / 1000).toFixed(2)} 秒`;
export const time = (value) => value && Number.isFinite(Date.parse(value)) ? timeFormat.format(new Date(value)) : "—";
export const sessionName = (session) => session.session_name || session.agent_name || session.session_id;

export function viewUrl(view, values = {}) {
  const params = new URLSearchParams();
  if (view !== "overview") params.set("view", view);
  const page = new URLSearchParams(location.search);
  for (const key of ["range", "cwd"]) {
    const value = page.get(key);
    if (value) params.set(key, value);
  }
  for (const [key, value] of Object.entries(values)) if (value) params.set(key, value);
  return params.size ? `/observability?${params}` : "/observability";
}

export function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

export function link(text, url, className = "obs-link") {
  const node = el("a", className, text);
  node.href = url;
  return node;
}

export function button(text, action, className = "quiet") {
  const node = el("button", className, text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

export function section(title, ...contents) {
  return el("section", "obs-section", el("h2", "", title), ...contents);
}

export function fields(pairs, className = "obs-fields") {
  const items = pairs.map(([key, value]) => [el("dt", "", key), el("dd", "", value ?? "—")]);
  return el("dl", className, ...(className === "obs-metrics" ? items.map((pair) => el("div", "", ...pair)) : items.flat()));
}

export function table(label, columns, rows, empty = "暂无记录。") {
  if (!rows.length) return el("p", "obs-note", empty);
  const headings = columns.map((column, index) => {
    const th = el("th", index ? "obs-number" : "", column);
    th.scope = "col";
    return th;
  });
  const result = el("table", "", el("thead", "", el("tr", "", ...headings)), el("tbody", "", ...rows.map((row) =>
    el("tr", "", ...row.map((cell, index) => el("td", index ? "obs-number" : "obs-name", cell))))));
  result.setAttribute("aria-label", label);
  const wrapper = el("div", "obs-table", result);
  wrapper.tabIndex = 0;
  wrapper.setAttribute("role", "region");
  wrapper.setAttribute("aria-label", label);
  return wrapper;
}

export function bar(scale, segments) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${Math.max(1, scale)} 1`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  for (const [start, width, className] of segments) {
    const rect = document.createElementNS(ns, "rect");
    rect.setAttribute("x", String(start));
    rect.setAttribute("width", String(Math.min(scale - start, Math.max(scale / 250, width))));
    rect.setAttribute("height", "1");
    if (className) rect.setAttribute("class", className);
    svg.append(rect);
  }
  return svg;
}

export function showDetail(title, ...contents) {
  const dialog = document.querySelector("#obs-detail");
  document.querySelector("#obs-detail-title").textContent = title;
  document.querySelector("#obs-detail-body").replaceChildren(...contents);
  if (!dialog.open) dialog.showModal();
  return dialog;
}
