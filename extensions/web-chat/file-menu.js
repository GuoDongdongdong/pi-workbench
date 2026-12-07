// Completes the @ reference immediately before the composer caret.
const boundary = /[\s'"=，．：；！？（）［］｛｝、。「」『』【】《》〈〉“”‘’…—]/u;
const wrappers = /[([{<`]/u;

export function createFileMenu(input, menu, search) {
  let active;
  let timer;
  let request;
  let items = [];
  let selected = 0;
  let composing = false;

  input.addEventListener("focus", refresh);
  input.addEventListener("input", refresh);
  input.addEventListener("selectionchange", refresh);
  input.addEventListener("blur", close);
  input.addEventListener("compositionstart", () => { composing = true; close(); });
  input.addEventListener("compositionend", () => { composing = false; active = undefined; refresh(); });

  function refresh() {
    if (composing || document.activeElement !== input) return;
    const end = input.selectionStart;
    const prefix = end === input.selectionEnd ? mentionPrefix(input.value, end) : undefined;
    if (active?.end === end && active.prefix === prefix && active.draft === input.value) return;
    close();
    active = prefix ? { prefix, end, draft: input.value } : undefined;
    if (!active) return;
    const context = active;
    timer = setTimeout(async () => {
      const controller = new AbortController();
      request = controller;
      try {
        const result = await search(context.prefix, controller.signal);
        if (controller.signal.aborted || active !== context || context.draft !== input.value || context.end !== input.selectionStart) return;
        if (result) render(result.items, result.message);
      } catch {
        if (!controller.signal.aborted) render([], "暂时无法搜索文件。");
      }
    }, 100);
  }

  function close() {
    clearTimeout(timer);
    request?.abort();
    menu.hidden = true;
    items = [];
  }

  function render(results, message) {
    items = results;
    selected = 0;
    const fragment = document.createDocumentFragment();
    for (const [index, item] of items.entries()) {
      const option = document.createElement("button");
      option.type = "button";
      option.tabIndex = -1;
      option.className = "command-option";
      const label = document.createElement("strong");
      label.textContent = item.label;
      const path = document.createElement("small");
      path.textContent = item.path;
      option.append(label, path);
      option.addEventListener("pointerdown", (event) => event.preventDefault());
      option.addEventListener("click", () => complete(index));
      fragment.append(option);
    }
    if (message) {
      const hint = document.createElement("div");
      hint.textContent = message;
      fragment.append(hint);
    }
    menu.replaceChildren(fragment);
    menu.hidden = !menu.childElementCount;
    if (items.length) highlight();
  }

  function highlight() {
    for (const [index, option] of [...menu.children].entries()) option.classList.toggle("command-selected", index === selected);
    const option = menu.children[selected];
    if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = option.offsetTop + option.offsetHeight - menu.clientHeight;
    }
  }

  function complete(index) {
    const item = items[index];
    if (!item || !active || active.draft !== input.value || active.end !== input.selectionStart || active.end !== input.selectionEnd) return close();
    const { prefix, end } = active;
    const start = end - prefix.length;
    // A quoted directory leaves the caret inside its closing quote, just as in the terminal.
    const replaceQuote = prefix.startsWith('@"') && item.text.trimEnd().endsWith('"') && input.value[end] === '"';
    input.setRangeText(item.text, start, end + Number(replaceQuote), "end");
    const cursor = start + item.cursor;
    input.setSelectionRange(cursor, cursor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  return {
    close,
    reset() { close(); active = undefined; },
    handleKey(event) {
      if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
      if (event.key === "Escape" && !menu.hidden) { close(); return true; }
      if (menu.hidden || !items.length) return false;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        selected = (selected + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        highlight();
        return true;
      }
      if (event.key === "Tab" || event.key === "Enter") { complete(selected); return true; }
      return false;
    },
  };
}

function mentionPrefix(draft, end) {
  const before = draft.slice(draft.lastIndexOf("\n", end - 1) + 1, end);
  if (/^\s*\/[^/\s]*$/u.test(draft.slice(0, end))) return;
  const quoted = /@"[^"\r]*$/u.exec(before);
  const unquoted = /@[^\s'"=，．：；！？（）［］｛｝、。「」『』【】《》〈〉“”‘’…—]*$/u.exec(before);
  const token = quoted ?? unquoted;
  if (!token) return;
  let start = token.index;
  while (start > 0 && wrappers.test(before[start - 1])) start--;
  if (start === 0 || boundary.test(before[start - 1])) return token[0];
}
