export function createCommandMenu(input, menu, listCommands) {
  let commands = [];
  let loading;
  let loaded = false;
  let unavailable = false;
  let dismissed = false;
  let selection = -1;
  let options = [];
  let completingName = false;

  input.addEventListener("input", refresh);
  input.addEventListener("blur", (event) => {
    if (!menu.contains(event.relatedTarget)) close();
  });
  input.addEventListener("focus", refresh);

  function refresh() {
    dismissed = false;
    selection = -1;
    if (!input.value.startsWith("/") || input.value.startsWith("//")) return close();
    if (!loaded && !loading) {
      const request = Promise.resolve().then(listCommands);
      loading = request;
      void request.then((items) => {
        if (request !== loading) return;
        loading = undefined;
        commands = items;
        loaded = true;
        unavailable = false;
        render();
      }, () => {
        if (request !== loading) return;
        loading = undefined;
        unavailable = true;
        render();
      });
    }
    render();
  }

  function render() {
    const match = /^\/([^\s]*)(\s|$)/.exec(input.value);
    if (dismissed || !match) return close();
    const [, prefix, separator] = match;
    completingName = !separator;
    options = separator
      ? commands.filter(({ name }) => name === prefix)
      : commands.filter(({ name }) => name.startsWith(prefix)).sort((a, b) => Number(b.name === prefix) - Number(a.name === prefix));
    const items = document.createDocumentFragment();
    if (!options.length) {
      const hint = document.createElement("div");
      hint.textContent = loading ? "正在读取命令…" : unavailable ? "暂时无法读取命令。" : "没有匹配的命令。";
      items.append(hint);
    }
    for (const [index, command] of options.entries()) {
      const item = document.createElement(completingName ? "button" : "div");
      item.className = "command-option";
      if (item instanceof HTMLButtonElement) {
        item.type = "button";
        item.tabIndex = -1;
        item.addEventListener("pointerdown", (event) => event.preventDefault());
        item.addEventListener("click", () => complete(index));
      }
      const name = document.createElement("strong");
      name.textContent = `/${command.name}${command.arguments ? ` ${command.arguments}` : ""}`;
      const description = document.createElement("small");
      description.textContent = `${command.description}${command.terminal ? " · 仅终端" : ""}`;
      item.append(name, description);
      items.append(item);
    }
    menu.replaceChildren(items);
    menu.hidden = false;
    highlight();
  }

  function highlight() {
    for (const [index, button] of [...menu.querySelectorAll("button")].entries()) {
      button.classList.toggle("command-selected", index === selection);
      if (index === selection) {
        // Scroll only the suggestions, not the conversation behind the composer.
        const top = button.offsetTop;
        if (top < menu.scrollTop) menu.scrollTop = top;
        else if (top + button.offsetHeight > menu.scrollTop + menu.clientHeight) {
          menu.scrollTop = top + button.offsetHeight - menu.clientHeight;
        }
      }
    }
  }

  function complete(index) {
    const command = options[index];
    if (!command || !completingName) return;
    input.focus({ preventScroll: true });
    input.value = `/${command.name} `;
    input.setSelectionRange(input.value.length, input.value.length);
    refresh();
  }

  function close() {
    dismissed = true;
    menu.hidden = true;
  }

  return {
    reset() {
      commands = [];
      loaded = false;
      loading = undefined;
      unavailable = false;
      if (document.activeElement === input && input.value.startsWith("/")) refresh();
      else close();
    },
    close,
    handleKey(event) {
      if (menu.hidden || event.shiftKey) return false;
      if (event.key === "Escape") {
        close();
        return true;
      }
      if (!completingName || options.length === 0) return false;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        selection = selection === -1 ? (event.key === "ArrowDown" ? 0 : options.length - 1)
          : (selection + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
        highlight();
        return true;
      }
      if (event.key === "Tab" || (event.key === "Enter" && selection >= 0)) {
        complete(Math.max(selection, 0));
        return true;
      }
      return false;
    },
  };
}
