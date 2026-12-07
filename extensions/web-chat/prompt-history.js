const DEFAULT_EDITOR_KEYBINDINGS = {
  historyPrevious: "ArrowUp",
  historyNext: "ArrowDown",
};

export function createPromptHistory(input, readPrompts) {
  let browsing;
  const reset = () => { browsing = undefined; };
  input.addEventListener("input", reset);

  return {
    draft: () => browsing?.draft ?? input.value,
    reset,
    handleKey(event) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
      const { historyPrevious, historyNext } = DEFAULT_EDITOR_KEYBINDINGS;
      if (event.key !== historyPrevious && event.key !== historyNext) return false;
      const older = event.key === historyPrevious;
      if (!browsing) {
        // While editing a draft, let the browser move the caret until it reaches the start.
        if (!older || input.selectionStart !== 0 || input.selectionEnd !== 0) return false;
        const prompts = readPrompts();
        if (!prompts.length) return false;
        browsing = { prompts, index: prompts.length, draft: input.value };
      }
      const { prompts } = browsing;
      browsing.index = Math.max(0, browsing.index + (older ? -1 : 1));
      if (browsing.index === prompts.length) {
        input.value = browsing.draft;
        input.setSelectionRange(0, 0);
        reset();
      } else {
        const prompt = prompts[browsing.index];
        // Saved user text starting with / was a message, not a slash command.
        input.value = prompt.trimStart().startsWith("/") ? `/${prompt.trimStart()}` : prompt;
        input.setSelectionRange(input.value.length, input.value.length);
      }
      return true;
    },
  };
}
