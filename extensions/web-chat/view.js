import { createAgentsView } from "./agents-view.js";
import { createAttachmentsView } from "./attachments-view.js";
import { createRenameView } from "./rename-view.js";
import { trackBrowserPage } from "./browser-presence.js";
import { createForkView } from "./fork-view.js";
import { createTreeView } from "./tree-view.js";
import { createCommandMenu } from "./command-menu.js";
import { createFileMenu } from "./file-menu.js";
import { createEditPromptView } from "./edit-prompt-view.js";
import { createCompletionSound } from "./completion-sound.js";
import { createDeleteView } from "./delete-view.js";
import { createExtensionsView } from "./extensions-view.js";
import { createLiveUpdates } from "./live-updates.js";
import { readLocalAccessToken } from "./local-access.js";
import { renderMarkdown } from "./markdown-view.js";
import { createModelPicker } from "./model-picker.js";
import { collapsedKey, createProjectView, projectHeaders, readDirectories, requestedDirectory, saveDirectories } from "./project-view.js";
import { createPromptHistory } from "./prompt-history.js";
import { createQuestionView } from "./question-view.js";
import { createQuotaView } from "./quota-view.js";
import { createRestartView } from "./restart-view.js";
import { parseSessionRef } from "./session-ref.js";
import { createSessionSearchView } from "./session-search-view.js";
import { createShareView } from "./share-view.js";
import { createWorkspaceView } from "./workspace-view.js";

const status = document.querySelector("#status");
const messages = document.querySelector("#messages");
const messageCopyActions = document.querySelector("#message-copy-actions");
const empty = document.querySelector("#empty");
const emptyTitle = document.querySelector("#empty-title");
const activity = document.querySelector("#activity");
const activityText = document.querySelector("#activity-text");
const activityElapsed = document.querySelector("#activity-elapsed");
const index = document.querySelector("#index");
const questions = document.querySelector("#questions");
const count = document.querySelector("#count");
const conversation = document.querySelector(".conversation");
const composer = document.querySelector("#composer");
const promptInput = document.querySelector("#prompt");
const stopRun = document.querySelector("#stop-run");
const stopQuestionRun = document.querySelector("#stop-question-run");
const questionDialog = document.querySelector("#question-dialog");
const questionFeedback = document.querySelector("#question-feedback");
const showPendingQuestion = document.querySelector("#show-pending-question");
const error = document.querySelector("#error");
const attachments = createAttachmentsView(composer, (message) => { error.textContent = message; });
const usage = document.querySelector("#usage");
const usageHeading = document.querySelector("#usage-heading");
const usageFields = [...usage.querySelectorAll("dd")];
const composerModel = document.querySelector("#composer-model");
const modelName = document.querySelector("#model-id");
const modelThinking = document.querySelector("#model-thinking");
const tools = document.querySelector("#toggle-tools");
const addProject = document.querySelector("#add-project");
const observability = document.querySelector("#open-observability");
const sessionRail = document.querySelector("#session-rail");
const sessionContent = document.querySelector("#session-content");
const closeSessions = document.querySelector("#close-sessions");
const picker = document.querySelector("#session-picker");
const sessionFeedback = document.querySelector("#session-feedback");
const sessionList = document.querySelector("#sessions");
const messageSearchPanel = document.querySelector("#message-search-panel");
const tokenCount = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });
const thinkingLevel = { off: "关", minimal: "极低", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高" };
const DEFAULT_APP_KEYBINDINGS = {
  jumpBack: "ArrowLeft", jumpForward: "ArrowRight",
  thinkingLower: "ArrowLeft", thinkingHigher: "ArrowRight",
};
const cost = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" });
const mobile = matchMedia("(max-width: 700px)");
const tokenPattern = /^[a-f0-9]{64}$/;
const storageKey = "pi.web-chat-token";
const favoriteKey = "pi.web-chat.favorites:";
const favoriteIcon = document.querySelector("#favorite-star").content.firstElementChild;
const linkToken = location.hash.slice(1);
let rememberToken = tokenPattern.test(linkToken);
let token = rememberToken ? linkToken : await readLocalAccessToken();
if (!token) {
  try { token = localStorage.getItem(storageKey) ?? ""; } catch { /* Browser storage may be disabled. */ }
}
const headers = { Authorization: `Bearer ${token}` };
const updateQuestion = createQuestionView(headers);
const confirmRestart = createRestartView(headers);
const confirmShare = createShareView(headers);
const shareButton = document.querySelector("#share-session");
const modelPicker = createModelPicker(headers, requestPoll);
const updateExtensions = createExtensionsView(headers);
const updateQuota = createQuotaView({
  status: document.querySelector("#codex-quota"),
  refresh: document.querySelector("#refresh-quota"),
  headers,
});
// Pasting the pairing link into an already open tab may only change its fragment.
window.addEventListener("hashchange", () => {
  if (tokenPattern.test(location.hash.slice(1))) location.reload();
});
const rows = [];
const promptHistory = createPromptHistory(promptInput, () => rows
  .filter(({ message }) => message.role === "user")
  .map(({ message }) => message.blocks.filter(({ type }) => type === "text").map(({ text }) => text).join("\n"))
  .filter((text) => text.trim()));
const drafts = new Map();
const readingPositions = new Map();
const projectDrafts = new Map();
let previousProject;
let collapsedProjects = new Set(readDirectories(collapsedKey));
let draggedProject;
let dropEntry;
const sessionFavorites = new Map();
const jumpHistory = { entries: [null], cursor: 0 }; // null is the moving end of the conversation.
let favorites = new Set();
let sessionId;
let sessionName;
let leaf;
let liveRow;
let liveText;
let liveRound;
let selectionPointer;
let pendingReply;
let compactionRow;
let selected;
let follow = true;
let lastScrollY = window.scrollY;
let canSend = false;
let canSteer = false;
let canAbort = false;
let stopping = false;
const sending = new Set();
const changingThinking = new Set();
const aborting = new Set();
const switchingVersion = new Set();
let pollVersion = 0;
let pollTimer;
let polling = false;
let pollAgain = false;
const followUpdates = createLiveUpdates(headers, requestPoll);
let sentAt;
let switchingHere = false;
let openingWorkspace = false;
let lastNotice;
let connected = false;
let groups = [];
let sessionListSignature;
let loadingDeletePreview;
let pendingMessageJump;
let revealQuestionFor;
const seenCompletions = new Map();
const playCompletion = createCompletionSound();
const workspace = createWorkspaceView(headers, () => {
  const { activeDirectory } = workspace;
  if (pendingMessageJump && workspace.selected !== pendingMessageJump.sessionId) clearMessageJump();
  // cwd is just the initial focus on reload; it does not filter the sidebar.
  const url = new URL(location.href);
  if (activeDirectory) url.searchParams.set("cwd", activeDirectory);
  else url.searchParams.delete("cwd");
  history.replaceState(history.state, "", url);
  observability.href = activeDirectory ? `/observability?${new URLSearchParams({ cwd: activeDirectory })}` : "/observability";
  if (previousProject !== activeDirectory && sessionId === undefined && previousProject) {
    projectDrafts.set(previousProject, promptHistory.draft());
  }
  if (!workspace.selected) {
    if (sessionId !== undefined) changeSession(undefined);
    if (previousProject !== activeDirectory) {
      promptHistory.reset();
      promptInput.value = projectDrafts.get(activeDirectory) ?? "";
    }
  }
  previousProject = activeDirectory;
  forkView.close();
  treeView.close();
  modelPicker.close();
  if (workspace.selected && mobile.matches) sessionRail.open = false;
  canSend = canSteer = canAbort = stopping = false;
  revealQuestionFor = undefined;
  showPendingQuestion.hidden = true;
  updateQuestion(undefined, sessionId);
  updateExtensions(undefined);
  activity.hidden = true;
  followUpdates(workspace.selected);
  renderSessions();
  requestPoll();
  updateControls();
}, (message) => { error.textContent = message; }, (items) => {
  groups = items;
  if (connected) for (const group of items) for (const item of group.sessions) playCompletion(item);
  renderSessions();
});
createSessionSearchView(headers, () => groups.map(({ cwd }) => cwd), projectName, async (hit) => {
  if (!connected || switchingHere || openingWorkspace || !groups.some(({ cwd }) => cwd === hit.cwd)) return false;
  if (workspace.selected !== hit.sessionId && !await openWorkspace(hit.sessionId, hit.cwd)) return false;
  if (workspace.selected !== hit.sessionId) return false;
  clearMessageJump();
  const timer = setTimeout(() => {
    clearMessageJump();
    error.textContent = "未能加载目标消息，请重试。";
  }, 12_000);
  pendingMessageJump = { ...hit, timer };
  requestPoll();
  return true;
}, requestPoll);
createAgentsView(headers, () => workspace.activeDirectory);
createProjectView(headers, (cwd) => {
  workspace.addDirectory(cwd);
  expandProject(cwd);
  sessionFeedback.textContent = "";
});
const treeView = createTreeView(headers, endpoint,
  (id) => sessionId === id && workspace.selected === id, (draft) => {
    if (draft !== undefined) {
      promptHistory.reset();
      promptInput.value = draft;
      promptInput.focus({ preventScroll: true });
    }
    requestPoll();
  });
const forkView = createForkView(headers, endpoint,
  (id) => sessionId === id && workspace.selected === id, (source, { id, draft }) => {
    if (workspace.selected !== source) return;
    if (sessionId === id) {
      if (!promptInput.value) promptInput.value = draft;
    } else {
      drafts.set(id, draft);
    }
    workspace.selectFork(id);
    canSend = false;
    updateControls();
    requestPoll();
  });
const editPromptButton = document.querySelector("#edit-prompt-button").content.firstElementChild.cloneNode(true);
const editPromptDialog = document.querySelector("#edit-prompt-dialog");
const editPromptView = createEditPromptView(headers, (target) => canEditPrompt()
  && target.session === sessionId && target.id === lastEditableRow?.message.id, () => canAbort);
editPromptDialog.addEventListener("close", requestPoll);
let lastEditableRow;
editPromptButton.addEventListener("click", () => {
  if (!canEditPrompt()) return;
  const { id, blocks } = lastEditableRow.message;
  editPromptView.open({ id, session: sessionId, leaf, text: blocks.filter(({ type }) => type === "text").map(({ text }) => text).join("\n"),
    hasImages: blocks.some(({ type }) => type === "image") });
});
const renameSession = createRenameView((id, name) => workspace.rename(id, name));
const confirmDelete = createDeleteView(headers, (target) => target.fromList || (canDelete() && target.id === sessionId && target.leaf === leaf),
  (id) => {
    if (sessionId === id) {
      changeSession(undefined);
      canSend = false;
      updateControls();
    }
    drafts.delete(id);
    readingPositions.delete(id);
    attachments.forget(id);
    seenCompletions.delete(id);
    workspace.forget(id);
    sessionFeedback.textContent = "";
    requestPoll();
  });
stopRun.addEventListener("click", abortRun);
stopQuestionRun.addEventListener("click", abortRun);
window.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.isComposing || event.repeat || !event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
    || event.key.toLowerCase() !== "c" || !canAbort || !activeJumpSession() || switchingHere || openingWorkspace) return;
  // Preserve native copy, including selections inside form controls.
  const field = document.activeElement;
  if (window.getSelection()?.toString() || ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
    && field.selectionStart !== field.selectionEnd)) return;
  if (document.querySelector("dialog[open]:not(#question-dialog)")) return;
  event.preventDefault();
  void abortRun();
});

async function abortRun() {
  const target = sessionId;
  if (!target || !canAbort || stopping || aborting.has(target)) return;
  aborting.add(target);
  updateControls();
  const showFeedback = (message) => {
    if (target !== sessionId) return;
    error.textContent = message;
    if (questionDialog.open) questionFeedback.textContent = message;
  };
  showFeedback("正在终止任务…");
  try {
    const response = await fetch(endpoint("abort", target), { method: "POST", headers, signal: AbortSignal.timeout(35_000) });
    if (response.status === 409) showFeedback("任务已经结束或正在终止。");
    else if (!response.ok) throw new Error();
    else showFeedback("任务已终止。尚未执行的引导消息已清除。");
  } catch {
    showFeedback("无法确认任务是否已终止，请检查会话状态。");
  } finally {
    aborting.delete(target);
    updateControls();
  }
}
document.querySelector("#question-switch").addEventListener("click", () => {
  if (picker.open) return;
  picker.append(sessionContent);
  picker.showModal();
  closeSessions.focus();
});
showPendingQuestion.addEventListener("click", () => {
  revealQuestionFor = workspace.selected;
  requestPoll();
});
const commandMenu = createCommandMenu(promptInput, document.querySelector("#command-menu"), async () => {
  if (!sessionId) throw new Error();
  const response = await fetch(endpoint("commands", sessionId), { headers, signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error();
  return response.json();
});
const fileMenu = createFileMenu(promptInput, document.querySelector("#file-menu"), async (prefix, signal) => {
  const target = sessionId;
  if (!connected || !target || workspace.selected !== target) return;
  const response = await fetch(`${endpoint("file-mentions", target)}&${new URLSearchParams({ prefix })}`, {
    headers, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (sessionId !== target || workspace.selected !== target) return;
  if (!response.ok) throw new Error();
  return response.json();
});

new ResizeObserver(([{ target }]) => {
  document.documentElement.style.setProperty("--header-height", `${target.offsetHeight}px`);
}).observe(document.querySelector(".topbar"));
new ResizeObserver(([{ target }]) => {
  document.documentElement.style.setProperty("--composer-height", `${target.offsetHeight}px`);
}).observe(composer);
new ResizeObserver(([{ target }]) => {
  document.documentElement.style.setProperty("--usage-panel-height", `${target.offsetHeight}px`);
}).observe(document.querySelector("#usage-panel"));

index.open = sessionRail.open = !mobile.matches;
mobile.addEventListener("change", ({ matches }) => { index.open = sessionRail.open = !matches; });
document.addEventListener("visibilitychange", () => { if (!document.hidden && connected) requestPoll(); });

function messageLabel(message, round) {
  return message.role === "user" || message.role === "assistant"
    ? `第 ${Math.max(1, round)} 轮 · ${message.label}` : message.label;
}

function messageRow(message, round) {
  const row = document.createElement(message.role === "tool" ? "details" : "article");
  row.className = `message ${message.role}`;
  row.id = `message-${message.id}`;
  const label = document.createElement(message.role === "tool" ? "summary" : "div");
  label.className = "message-label";
  label.textContent = messageLabel(message, round);
  row.append(label);
  if (message.role === "exchange") {
    const pairs = document.createElement("dl");
    pairs.className = "exchange-pairs";
    row.append(pairs);
    renderExchange(pairs, message);
    return row;
  }
  if (message.role === "user") row.append(favoriteButton(message.id));
  for (const block of message.blocks) {
    if (block.type === "image") {
      const image = document.createElement("img");
      image.src = block.src;
      image.alt = "会话图片";
      row.append(image);
    } else {
      const text = document.createElement("div");
      text.className = "block";
      if (message.role === "assistant") {
        text.classList.add("markdown");
        renderMarkdown(text, block.text);
      } else text.textContent = block.text;
      row.append(text);
    }
  }
  if ((message.role === "user" || message.role === "assistant") && message.blocks.some((block) => block.type === "text" && block.text)) {
    const actions = messageCopyActions.content.firstElementChild.cloneNode(true);
    const button = actions.querySelector("button");
    const feedback = actions.querySelector("[role=status]");
    button.title = message.role === "user" ? "复制提问" : "复制回复";
    button.setAttribute("aria-label", button.title);
    let resetFeedback;
    button.addEventListener("click", async () => {
      const text = row === liveRow ? liveText : message.blocks.filter((block) => block.type === "text").map((block) => block.text).join("\n");
      try {
        await navigator.clipboard.writeText(text);
        feedback.textContent = "已复制";
      } catch {
        feedback.textContent = "复制失败，请手动选择正文复制";
      }
      clearTimeout(resetFeedback);
      resetFeedback = setTimeout(() => { feedback.textContent = ""; }, 2500);
    });
    row.append(actions);
  } else if (message.role === "user") {
    const actions = document.createElement("div");
    actions.className = "message-actions";
    row.append(actions);
  }
  return row;
}

function renderExchange(pairs, { questions, answers }) {
  const entries = questions.map((question, index) => {
    const pair = document.createElement("div");
    const title = document.createElement("dt");
    title.textContent = question;
    const answer = document.createElement("dd");
    if (answers[index] !== undefined) {
      const label = document.createElement("span");
      label.className = "exchange-answer-label";
      label.textContent = "你的回答";
      const text = document.createElement("div");
      const number = `${index + 1}. `;
      text.textContent = questions.length > 1 && answers[index].startsWith(number)
        ? answers[index].slice(number.length) : answers[index];
      answer.append(label, text);
    } else answer.hidden = true;
    pair.append(title, answer);
    return pair;
  });
  pairs.replaceChildren(...entries);
}

function loadFavorites(id) {
  if (sessionFavorites.has(id)) return sessionFavorites.get(id);
  let saved;
  try {
    const previousId = parseSessionRef(id)?.id;
    const previous = previousId ? localStorage.getItem(favoriteKey + previousId) : null;
    saved = JSON.parse(localStorage.getItem(favoriteKey + id) ?? previous ?? "[]");
  } catch { /* Storage is optional. */ }
  const entries = new Set(Array.isArray(saved) ? saved.filter((value) => typeof value === "string") : []);
  if (id !== undefined) sessionFavorites.set(id, entries);
  return entries;
}

function favoriteButton(id) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "message-favorite";
  button.setAttribute("aria-label", "收藏此提问");
  button.append(favoriteIcon.cloneNode(true));
  const render = () => {
    const active = favorites.has(id);
    button.setAttribute("aria-pressed", String(active));
    button.title = active ? "取消收藏" : "收藏提问";
  };
  render();
  button.addEventListener("click", () => {
    if (sessionId === undefined) return;
    if (!favorites.delete(id)) favorites.add(id);
    try {
      localStorage.setItem(favoriteKey + sessionId, JSON.stringify([...favorites]));
    } catch { /* Keep the in-memory favorites if browser storage is blocked. */ }
    render();
    updateIndex();
  });
  return button;
}

function updateReplyMetrics(row, text) {
  if (!text) {
    row.metrics?.remove();
    row.metrics = undefined;
    return;
  }
  if (!row.metrics) {
    row.metrics = document.createElement("footer");
    row.metrics.className = "reply-metrics";
    row.node.after(row.metrics);
  }
  row.metrics.textContent = text;
}

function updateHistory(history) {
  // Keep the shared prefix mounted to preserve the scroll position and open tool output.
  let common = 0;
  let contentChanged = false;
  while (common < rows.length && common < history.length && rows[common].message.id === history[common].id) {
    const row = rows[common];
    const message = history[common];
    const previous = row.message;
    if (message.role === "exchange" && previous.role === "exchange" && (
      previous.questions.length !== message.questions.length || previous.answers.length !== message.answers.length
      || message.questions.some((text, index) => text !== previous.questions[index])
      || message.answers.some((text, index) => text !== previous.answers[index])
    )) {
      renderExchange(row.node.querySelector(".exchange-pairs"), message);
      contentChanged = true;
    }
    if (previous.label !== message.label) {
      row.node.querySelector(".message-label").textContent = messageLabel(message, row.round);
      contentChanged = true;
    }
    if (previous.replyMetrics !== message.replyMetrics) {
      updateReplyMetrics(row, message.replyMetrics);
      contentChanged = true;
    }
    row.message = message;
    common++;
  }
  if (common === rows.length && common === history.length) return contentChanged;
  let removedQuestion = false;
  for (const row of rows.splice(common)) {
    row.node.remove();
    row.metrics?.remove();
    if (row.message.role === "user") removedQuestion = true;
  }
  let round = rows.at(-1)?.round ?? 0;
  let hasNewQuestion = false;
  for (const message of history.slice(common)) {
    if (message.role === "user") {
      round++;
      hasNewQuestion = true;
    }
    const node = messageRow(message, round);
    const row = { message, node, round };
    rows.push(row);
    messages.insertBefore(node, compactionRow ?? liveRow ?? null);
    if (message.replyMetrics) updateReplyMetrics(row, message.replyMetrics);
  }
  if (selected && !selected.node.isConnected) selected = undefined;
  if (removedQuestion || hasNewQuestion) {
    lastEditableRow = rows.findLast(({ message }) => message.role === "user");
    if (lastEditableRow) (lastEditableRow.node.querySelector(".message-actions") ?? lastEditableRow.node).append(editPromptButton);
    else editPromptButton.remove();
    updateIndex(hasNewQuestion);
  }
  return true;
}

function updateIndex(showLatest = false) {
  const scrollTop = questions.scrollTop;
  const wasAtLatest = questions.scrollHeight - scrollTop - questions.clientHeight <= 4;
  const items = document.createDocumentFragment();
  const total = rows.at(-1)?.round ?? 0;
  for (const row of rows) {
    if (row.message.role !== "user") continue;
    const text = row.message.blocks.filter((block) => block.type === "text").map((block) => block.text).join(" ");
    const preview = text.replace(/\s+/g, " ").trim() || "[图片提问]";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "question";
    button.dataset.message = row.message.id;
    const number = document.createElement("span");
    number.className = "question-number";
    number.textContent = `${String(row.round).padStart(2, "0")}.`;
    const excerpt = document.createElement("span");
    excerpt.className = "question-preview";
    excerpt.textContent = preview;
    if (favorites.has(row.message.id)) {
      button.append(favoriteIcon.cloneNode(true));
      button.setAttribute("aria-label", `第 ${row.round} 轮，已收藏：${preview}`);
    }
    button.append(number, excerpt);
    button.title = preview;
    if (row === selected) button.setAttribute("aria-current", "true");
    items.append(button);
  }
  count.textContent = String(total);
  if (!total) {
    const hint = document.createElement("small");
    hint.textContent = "暂无提问";
    items.append(hint);
  }
  questions.replaceChildren(items);
  questions.scrollTop = showLatest || wasAtLatest ? questions.scrollHeight : scrollTop;
}

index.addEventListener("toggle", () => {
  if (index.open) questions.scrollTop = questions.scrollHeight;
});
function findJumpRow(id) {
  return rows.find(({ message }) => message.id === id);
}

function clearMessageJump() {
  clearTimeout(pendingMessageJump?.timer);
  pendingMessageJump = undefined;
}

function locateSearchMessage() {
  if (!pendingMessageJump || pendingMessageJump.sessionId !== sessionId) return false;
  const row = findJumpRow(pendingMessageJump.messageId);
  clearMessageJump();
  if (!row) {
    error.textContent = "找不到该消息，可能已切换分支。请重新搜索。";
    return false;
  }
  recordJump(row.message.id);
  selectJumpRow(row);
  return true;
}

function activeJumpSession() {
  return workspace.selected === sessionId ? sessionId : undefined;
}

function recordJump(id) {
  if (activeJumpSession() === undefined || jumpHistory.entries[jumpHistory.cursor] === id) return;
  jumpHistory.entries.splice(jumpHistory.cursor + 1, Infinity, id);
  jumpHistory.cursor++;
}

function selectJumpRow(row) {
  selected?.node.classList.remove("selected");
  questions.querySelector("[aria-current]")?.removeAttribute("aria-current");
  selected = row;
  if (!row) return;
  questions.querySelector(`[data-message="${CSS.escape(row.message.id)}"]`)?.setAttribute("aria-current", "true");
  row.node.classList.add("selected");
  if (mobile.matches) {
    index.open = false;
    sessionRail.open = false;
  }
  row.node.tabIndex = -1;
  row.node.focus({ preventScroll: true });
  row.node.scrollIntoView({ block: "start" });
  follow = false;
  lastScrollY = window.scrollY;
}

questions.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-message]");
  if (!button || activeJumpSession() === undefined) return;
  const row = findJumpRow(button.dataset.message);
  if (!row) return;
  recordJump(row.message.id);
  selectJumpRow(row);
});
updateIndex();

function conversationEndOffset() {
  return conversation.getBoundingClientRect().bottom - window.innerHeight;
}

function latest() {
  follow = true;
  window.scrollBy(0, conversationEndOffset());
  lastScrollY = window.scrollY;
}

function updateScrollFollow() {
  const y = window.scrollY;
  if (y === lastScrollY) return; // Ignore the scroll event from our own jump to the end.
  // Pause as soon as the user moves up, and resume only at the conversation end,
  // not while scrolling through the history or the panel below it on narrow screens.
  follow = y > lastScrollY && Math.abs(conversationEndOffset()) <= 2;
  lastScrollY = y;
}

function rememberReadingPosition() {
  updateScrollFollow();
  if (follow) {
    readingPositions.delete(sessionId);
    return;
  }
  // Anchor to a message so changes above it don't shift the reading position.
  const top = document.querySelector(".topbar").getBoundingClientRect().bottom;
  const anchor = rows.find(({ node }) => node.getBoundingClientRect().bottom > top);
  readingPositions.set(sessionId, {
    id: anchor?.message.id,
    offset: anchor && anchor.node.getBoundingClientRect().top - top,
    scrollY: window.scrollY,
  });
}

function restoreReadingPosition() {
  const position = readingPositions.get(sessionId);
  if (!position) return latest();
  follow = false;
  const anchor = position.id !== undefined && findJumpRow(position.id);
  if (anchor) {
    const top = document.querySelector(".topbar").getBoundingClientRect().bottom;
    window.scrollBy(0, anchor.node.getBoundingClientRect().top - top - position.offset);
  } else {
    // Streaming replies may have become history or the branch may have changed.
    window.scrollTo(0, position.scrollY);
  }
  lastScrollY = window.scrollY;
}

function selectingText(node) {
  if (selectionPointer && node.contains(selectionPointer.target)) return true;
  const selection = window.getSelection();
  return selection && !selection.isCollapsed && selection.rangeCount > 0 && selection.getRangeAt(0).intersectsNode(node);
}

function followLatest() {
  if (follow && !selectingText(messages) && !(document.activeElement === promptInput && promptInput.value)) latest();
}

const latestButton = document.querySelector("#latest");
latestButton.addEventListener("click", () => {
  recordJump(null);
  selectJumpRow(undefined);
  latest();
});
window.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.isComposing || !event.metaKey || event.ctrlKey || event.altKey || event.shiftKey
    || document.querySelector("dialog[open]")) return;
  if (document.activeElement?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return;
  const { jumpBack, jumpForward } = DEFAULT_APP_KEYBINDINGS;
  const step = event.key === jumpBack ? -1 : event.key === jumpForward ? 1 : 0;
  if (!step || activeJumpSession() === undefined || jumpHistory.entries.length <= 1) return;
  event.preventDefault();
  for (let cursor = jumpHistory.cursor + step; cursor >= 0 && cursor < jumpHistory.entries.length; cursor += step) {
    const id = jumpHistory.entries[cursor];
    const row = id === null ? undefined : findJumpRow(id);
    if (id !== null && !row) continue; // A branch change can hide a previously visited question.
    jumpHistory.cursor = cursor;
    selectJumpRow(row);
    if (!row) {
      latestButton.focus({ preventScroll: true });
      latest();
    }
    break;
  }
});
window.addEventListener("scroll", updateScrollFollow, { passive: true });
messages.addEventListener("load", () => {
  updateScrollFollow();
  followLatest();
}, true);
tools.addEventListener("click", () => {
  updateScrollFollow();
  const hidden = messages.classList.toggle("hide-tools");
  tools.setAttribute("aria-pressed", String(!hidden));
  tools.title = hidden ? "显示工具调用" : "隐藏工具调用";
  if (follow) latest();
});

function updateUsage(snapshot) {
  const { model, thinking, context, totals } = snapshot ?? {};
  const modelId = model?.slice(model.indexOf("/") + 1) ?? "未选模型";
  const level = thinking ? `思考等级：${thinkingLevel[thinking] ?? thinking}` : "";
  if (modelName.textContent !== modelId) modelName.textContent = modelId;
  if (modelThinking.textContent !== level) modelThinking.textContent = level;
  modelThinking.hidden = !level;
  composerModel.title = level ? `${model ?? modelId} · ${level}` : model ?? modelId;
  composerModel.hidden = !snapshot;

  const values = totals ? [
    context?.tokens != null ? `${context.percent.toFixed(1)}%` : context ? "待估算" : "—",
    `${tokenCount.format(totals.input)}/${tokenCount.format(totals.output)}`,
    `${tokenCount.format(totals.cacheRead)}/${tokenCount.format(totals.cacheWrite)}`,
    cost.format(totals.cost),
  ] : ["—", "—", "—", "—"];
  usageFields[0].title = context?.tokens != null ? `${context.tokens.toLocaleString()} / ${context.contextWindow.toLocaleString()} Token` : "";
  for (const [index, field] of usageFields.entries()) {
    if (field.textContent !== values[index]) field.textContent = values[index];
  }
}

function changeSession(next) {
  forkView.close();
  treeView.close();
  modelPicker.close();
  if (sessionId !== undefined) {
    rememberReadingPosition();
    drafts.set(sessionId, promptHistory.draft());
    pendingReply = undefined;
    updateHistory([]);
    updateLive(undefined);
    updateCompaction(undefined);
    updateIndex();
    error.textContent = "";
    follow = true;
  }
  sessionId = next;
  jumpHistory.entries.length = 1;
  jumpHistory.cursor = 0;
  favorites = loadFavorites(next);
  leaf = undefined;
  sentAt = undefined;
  lastNotice = undefined;
  promptHistory.reset();
  promptInput.value = drafts.get(next) ?? "";
  attachments.select(next);
  commandMenu.reset();
  fileMenu.reset();
}

function updateCompaction(status) {
  if (!status) {
    if (!compactionRow) return false;
    compactionRow.remove();
    compactionRow = undefined;
    return true;
  }
  const text = status.kind === "running" ? "正在压缩上下文…" : status.message;
  if (!compactionRow) {
    compactionRow = messageRow({ id: "compaction-status", role: "note", label: "/compact", blocks: [{ type: "text", text }] });
    compactionRow.setAttribute("role", "status");
    messages.insertBefore(compactionRow, liveRow ?? null);
  } else {
    const block = compactionRow.lastElementChild;
    if (block.textContent === text) return false;
    block.textContent = text;
  }
  return true;
}

// Replacing Markdown destroys the browser's selection, even on the final
// transition from a streaming row to history. Keep receiving snapshots, but
// retain the last full history when subsequent polls only include live text.
function renderReply({ history, promptVersions, live }) {
  if (!history && pendingReply) {
    history = pendingReply.history;
    promptVersions ??= pendingReply.promptVersions;
  }
  if (liveRow && selectingText(liveRow)) {
    pendingReply = { history, promptVersions, live };
    return false;
  }
  pendingReply = undefined;
  const changed = history && updateHistory(history);
  if (history) renderPromptVersions(promptVersions ?? {});
  return updateLive(live) || changed;
}

function resumeReply() {
  if (pendingReply && !selectingText(liveRow) && renderReply(pendingReply)) {
    updateControls();
    if (!locateSearchMessage()) followLatest();
  }
}

// Protect the anchor before the first non-collapsed selectionchange event.
messages.addEventListener("pointerdown", (event) => {
  if (event.isPrimary && event.button === 0) selectionPointer = { id: event.pointerId, target: event.target };
});
function finishSelection(event) {
  if (event.type !== "blur" && event.pointerId !== selectionPointer?.id) return;
  selectionPointer = undefined;
  resumeReply();
}
window.addEventListener("pointerup", finishSelection, true);
window.addEventListener("pointercancel", finishSelection, true);
window.addEventListener("blur", finishSelection);
document.addEventListener("selectionchange", resumeReply);

function updateLive(message) {
  const text = message?.blocks.map((block) => block.text).join("\n");
  if (!message) {
    if (!liveRow) return false;
    liveRow.remove();
    liveRow = liveText = liveRound = undefined;
    return true;
  }
  const round = rows.at(-1)?.round ?? 0;
  if (liveRow) {
    if (text === liveText && round === liveRound) return false;
    if (round !== liveRound) liveRow.firstElementChild.textContent = messageLabel(message, round);
    if (text !== liveText) renderMarkdown(liveRow.querySelector(".block"), text);
  } else {
    liveRow = messageRow({ ...message, blocks: [{ type: "text", text }] }, round);
    messages.append(liveRow);
  }
  liveText = text;
  liveRound = round;
  return true;
}

function isRestartCommand() {
  return connected && promptInput.value.trim() === "/reload";
}

promptInput.addEventListener("input", updateControls);

function updateControls() {
  const ending = stopping || aborting.has(sessionId);
  const needsProject = workspace.initialized && !workspace.activeDirectory;
  promptInput.disabled = needsProject;
  promptInput.placeholder = needsProject ? "请先添加项目或打开项目中的会话"
    : canSteer ? "给正在工作的 Pi 补充指示" : "给 Pi 发消息，或输入 / 查看命令";
  const title = needsProject ? (groups.length ? "请选择一个项目会话" : "请先添加项目") : "开始一段对话";
  if (emptyTitle.textContent !== title) emptyTitle.textContent = title;
  for (const button of [stopRun, stopQuestionRun]) {
    button.hidden = !connected || !(canAbort || ending);
    button.disabled = ending;
    const stopLabel = ending ? "正在终止…" : "终止任务";
    if (button.textContent !== stopLabel) button.textContent = stopLabel;
  }
  attachments.enable(connected && sessionId !== undefined && workspace.selected === sessionId);
  addProject.disabled = !connected;
  shareButton.disabled = !canSend || !canSubmit() || !leaf || rows.length === 0;
  editPromptButton.disabled = !canEditPrompt();
  editPromptButton.title = editPromptButton.disabled ? "当前暂不可编辑" : "编辑最后一条提问";
  editPromptView.update();
  const versionsDisabled = !canSwitchPromptVersion();
  for (const button of messages.querySelectorAll(".prompt-versions button[data-version]")) button.disabled = versionsDisabled;
  renderSessions();
}

function openShare() {
  if (shareButton.disabled) {
    error.textContent = "有可分享的对话且当前会话空闲时才能分享。";
    return false;
  }
  commandMenu.close();
  confirmShare(sessionId, leaf);
  return true;
}

shareButton.addEventListener("click", openShare);

function renderPromptVersions(groups) {
  for (const { message, node } of rows) {
    if (message.role !== "user") continue;
    const group = groups[message.id];
    const existing = node.querySelector(".prompt-versions");
    const signature = group?.ids.join("/");
    if (existing && existing.dataset.versions === signature) continue;
    existing?.remove();
    if (!group) continue;
    const controls = document.querySelector("#prompt-version-controls").content.firstElementChild.cloneNode(true);
    controls.dataset.versions = signature;
    controls.querySelector("span").textContent = `${group.index + 1}/${group.ids.length}`;
    const [previous, next] = controls.querySelectorAll("button");
    for (const [button, target] of [[previous, group.ids[group.index - 1]], [next, group.ids[group.index + 1]]]) {
      if (target) {
        button.dataset.version = target;
        button.addEventListener("click", () => selectPromptVersion(message.id, target));
      }
    }
    node.querySelector(".message-actions").prepend(controls);
  }
}

async function selectPromptVersion(source, target) {
  if (!canSwitchPromptVersion()) return;
  const id = sessionId;
  switchingVersion.add(id);
  updateControls();
  try {
    const query = new URLSearchParams({ session: id, leaf, source });
    const response = await fetch(`/prompt-version?${query}`, { method: "POST", headers, body: target, signal: AbortSignal.timeout(45_000) });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.message || "无法切换提问版本，请重试。");
    }
  } catch (failure) {
    if (workspace.selected === id) error.textContent = failure.message;
  } finally {
    switchingVersion.delete(id);
    if (workspace.selected === id) {
      canSend = false;
      updateControls();
      requestPoll();
    }
  }
}

function canSwitchPromptVersion() {
  return canSend && !!leaf && connected && workspace.selected === sessionId && !switchingVersion.has(sessionId) && canSubmit();
}

function canEditPrompt() {
  return !!lastEditableRow && !!leaf && connected && (canSend || canAbort) && workspace.selected === sessionId
    && !sending.has(sessionId) && !aborting.has(sessionId) && !switchingVersion.has(sessionId) && !switchingHere && !stopping && sentAt === undefined;
}

function canDelete() {
  return canSend && canSubmit() && sessionId !== undefined && leaf !== undefined;
}

function openDelete() {
  if (!canDelete()) {
    error.textContent = "请等当前会话空闲后再删除。";
    return false;
  }
  commandMenu.close();
  confirmDelete({ id: sessionId, leaf, name: sessionName });
  return true;
}

async function openRowDelete(id) {
  if (loadingDeletePreview) return;
  loadingDeletePreview = id;
  try {
    const response = await fetch(endpoint("session", id), { headers, signal: AbortSignal.timeout(8000) });
    const data = await response.json();
    if (response.ok) confirmDelete({ id, leaf: data.leaf, name: data.name, fromList: true });
    else sessionFeedback.textContent = data.error || "无法确认会话状态。";
  } catch {
    sessionFeedback.textContent = "无法确认会话状态，请稍后重试。";
  } finally {
    loadingDeletePreview = undefined;
  }
}

function canSubmit() {
  return isRestartCommand() || ((canSend || canSteer) && !stopping && !aborting.has(sessionId)
    && !sending.has(sessionId) && !switchingVersion.has(sessionId) && !switchingHere && sentAt === undefined);
}

function requestPoll() {
  if (polling) {
    pollAgain = true;
    return;
  }
  clearTimeout(pollTimer);
  void poll();
}

async function poll() {
  polling = true;
  try {
    const delay = await refreshState();
    if (pollAgain || delay !== undefined) pollTimer = setTimeout(requestPoll, pollAgain ? 0 : delay);
  } finally {
    polling = pollAgain = false;
  }
}

async function refreshState() {
  const version = ++pollVersion;
  let connectionStatus;
  let question;
  let controls;
  let scrollAfterRefresh;
  let retry = true;
  const requested = workspace.selected;
  try {
    const query = requested === undefined ? "" : `?${new URLSearchParams({ session: requested, ...(requested === sessionId && leaf !== undefined ? { leaf } : {}) })}`;
    const initialDirectory = workspace.initialized ? null : requestedDirectory;
    const getState = (scopedHeaders) => fetch(`/state${query}`, { headers: scopedHeaders, signal: AbortSignal.timeout(8000) });
    let response = await getState(projectHeaders(headers, initialDirectory));
    if (initialDirectory !== null && response.status === 422) {
      const { error: message } = await response.json();
      sessionFeedback.textContent = `${message} 已打开项目列表。`;
      response = await getState(headers);
    }
    if (requested !== workspace.selected) return 0;
    if (requested && response.status === 404) {
      return await workspace.restore(requested);
    }
    if (requested && response.status === 422) {
      const { error: message } = await response.json();
      workspace.unavailable(requested, message);
      return 0;
    }
    if (response.status === 403 || response.status === 503 || response.status === 409) {
      retry = response.status !== 403;
      connectionStatus = retry ? "正在切换会话" : "无法连接本机工作台，请重新打开工作台地址";
      connected = false;
      canSend = false;
    } else {
      if (!response.ok) throw new Error();
      const state = await response.json();
      if (rememberToken) {
        rememberToken = false;
        try {
          localStorage.setItem(storageKey, token);
          history.replaceState(null, "", location.pathname + location.search);
        } catch {
          // Keep the fragment if this browser cannot remember the pairing.
        }
      }
      if (state.workspace && state.cwd && !workspace.initialized) {
        connected = true;
        workspace.initialize(state.cwd, state.defaultDirectory);
        workspace.tick();
      }
      if (workspace.selected !== state.sessionId) return 0;
      followUpdates(state.sessionId);
      updateExtensions(state.sessionId);
      const sessionChanged = sessionId !== state.sessionId;
      if (sessionChanged) changeSession(state.sessionId);
      else updateScrollFollow(); // Sample before rendering grows the conversation or a queued scroll event fires.
      sessionName = state.name;
      question = state.question;
      controls = state;
      connected = true;
      canSend = sessionId !== undefined && !question && !state.busy;
      updateUsage(state.usage);
      if (state.notice !== lastNotice) {
        lastNotice = state.notice;
        if (lastNotice) error.textContent = lastNotice;
      }
      const replyChanged = renderReply(state);
      leaf = state.leaf;
      const compactionChanged = updateCompaction(state.compaction);
      playCompletion(state);
      if (!document.hidden && !state.busy && state.completionId && seenCompletions.get(sessionId) !== state.completionId) {
        seenCompletions.set(sessionId, state.completionId);
        renderSessions();
      }
      const progress = state.stopping ? "正在终止任务" : question ? "等待你的答复"
        : state.activity ?? (state.busy ? "Pi 正在工作" : "");
      if (activityText.textContent !== progress) activityText.textContent = progress;
      activity.hidden = !progress;
      activityElapsed.hidden = !state.activitySince;
      if (state.activitySince) {
        const seconds = Math.max(0, Math.floor((Date.now() - state.activitySince) / 1000));
        activityElapsed.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      }
      empty.hidden = rows.length > 0 || !!liveRow || !!compactionRow || state.busy || !!progress;
      if (!pendingReply && !locateSearchMessage()) {
        if (sessionChanged) scrollAfterRefresh = restoreReadingPosition;
        else if (replyChanged || compactionChanged) scrollAfterRefresh = followLatest;
      }
    }
  } catch {
    connectionStatus = "与工作台的连接已断开，正在重试";
    connected = false;
    canSend = false;
  }
  canAbort = !!controls?.canAbort;
  canSteer = !!controls?.canSteer;
  stopping = !!controls?.stopping;
  workspace.tick();
  // A search jump into a waiting session should not cover the target with a modal.
  // The question stays available in the composer and reopens normally when search closes.
  const deferQuestion = !messageSearchPanel.hidden && !questionDialog.open && (revealQuestionFor === undefined || revealQuestionFor !== sessionId);
  showPendingQuestion.hidden = !connected || !question || !deferQuestion;
  updateQuestion(connected && !editPromptDialog.open && !deferQuestion ? question : undefined, sessionId);
  revealQuestionFor = undefined;
  updateQuota(connected ? sessionId : undefined);
  if (status.textContent !== (connectionStatus ?? "")) status.textContent = connectionStatus ?? "";
  status.hidden = connected;
  if (sentAt !== undefined && version > sentAt) sentAt = undefined;
  updateControls();
  scrollAfterRefresh?.();
  if (!connected) {
    followUpdates(undefined);
    updateExtensions(undefined);
    updateUsage(undefined);
    activity.hidden = true;
  }
  return retry ? 400 : undefined;
}

window.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229
    || !event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
  const { thinkingLower, thinkingHigher } = DEFAULT_APP_KEYBINDINGS;
  if (event.key !== thinkingLower && event.key !== thinkingHigher) return;
  if (!canSend || !canSubmit() || workspace.selected !== sessionId) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) void changeThinking(event.key === thinkingLower ? "prev" : "next");
}, { capture: true });

promptInput.addEventListener("keydown", (event) => {
  // Some browsers report 229 when Enter confirms an IME candidate, even if isComposing is false.
  if (event.isComposing || event.keyCode === 229) return;
  if (fileMenu.handleKey(event) || (!event.repeat && commandMenu.handleKey(event))) {
    event.preventDefault();
    return;
  }
  if (promptHistory.handleKey(event)) {
    event.preventDefault();
    commandMenu.close();
    return;
  }
  if (event.key !== "Enter" || event.shiftKey) return;
  event.preventDefault();
  if (!event.repeat) void submitPrompt();
});

composer.addEventListener("submit", (event) => {
  event.preventDefault();
  void submitPrompt();
});

async function submitPrompt() {
  fileMenu.close();
  const draft = promptInput.value;
  if (draft.trim() === "/hotkeys") {
    commandMenu.close();
    promptHistory.reset();
    promptInput.value = "";
    error.textContent = "";
    document.querySelector("#hotkeys-dialog").showModal();
    return;
  }
  if (draft.trim() === "/quit") {
    window.close();
    // A browser can refuse to close a tab it did not open by script.
    setTimeout(() => { if (!window.closed) location.replace("about:blank"); }, 0);
    return;
  }
  if (/^\/delete(?:\s|$)/.test(draft.trim())) {
    if (draft.trim() !== "/delete") error.textContent = "用法：/delete，只删除当前会话。";
    else if (openDelete()) promptInput.value = "";
    return;
  }
  const branchCommand = /^\/(tree|fork)(?:\s|$)/.exec(draft.trim())?.[1];
  if (branchCommand) {
    if (draft.trim() !== `/${branchCommand}`) error.textContent = `用法：/${branchCommand}`;
    else if (!connected || !sessionId || workspace.selected !== sessionId) {
      error.textContent = "请先打开一场会话。";
    } else {
      commandMenu.close();
      promptHistory.reset();
      promptInput.value = "";
      error.textContent = "";
      await (branchCommand === "fork" ? forkView : treeView).open(sessionId);
    }
    return;
  }
  if (draft.trim() === "/share") {
    if (openShare()) promptInput.value = "";
    return;
  }
  const attached = attachments.get(sessionId);
  if (!draft.trim() && !attached.length) return;
  if (isRestartCommand()) {
    commandMenu.close();
    confirmRestart();
    return;
  }
  const trimmed = draft.trimStart();
  const literalSlash = trimmed.startsWith("//");
  const steer = canSteer;
  if (!literalSlash && trimmed.startsWith("/")) {
    await submitCommand(draft, draft);
    return;
  }
  if (workspace.selected !== sessionId) return;
  let target = sessionId;
  if (target === undefined) {
    if (!connected || openingWorkspace || switchingHere) return;
    error.textContent = "正在创建会话…";
    if (!await openWorkspace()) return;
    target = workspace.selected;
    if (target === undefined) return;
    // The worker is ready; select it before sending so a state poll cannot clear the first draft.
    const currentDraft = promptInput.value;
    changeSession(target);
    promptInput.value = currentDraft;
  } else if (!canSubmit()) return;
  sending.add(target);
  updateControls();
  error.textContent = "";
  try {
    const text = literalSlash ? trimmed.slice(1) : draft;
    const images = attached.length ? await Promise.all(attached.map((entry) => entry.image)) : undefined;
    if (target !== sessionId || target !== workspace.selected) return;
    if (images?.some((image) => !image) || (images && attached.some((entry) => !attachments.get(target).includes(entry)))) {
      error.textContent = "附件已移除或读取失败，请确认后重新发送。";
      return;
    }
    const response = await fetch(endpoint(steer ? "steer" : "prompt", target), {
      method: "POST",
      headers: images ? { ...headers, "Content-Type": "application/json" } : headers,
      body: images ? JSON.stringify({ text, images }) : text,
      signal: AbortSignal.timeout(images ? 20_000 : 5000),
    });
    if (response.status === 202 && images) attachments.remove(target, attached);
    if (target !== sessionId) {
      if (response.status === 202 && drafts.get(target) === draft) drafts.delete(target);
      return;
    }
    if (response.status === 202) {
      if (promptInput.value === draft) {
        promptHistory.reset();
        promptInput.value = "";
      }
      if (steer) {
        const { disposition } = await response.json().catch(() => ({}));
        if (target !== sessionId) return;
        error.textContent = disposition === "queued" ? "引导已排队，Pi 会在当前步骤结束后读取。" : "引导已提交。";
      }
      sentAt = pollVersion;
      latest();
    } else {
      const failure = response.status === 422 ? await response.json().catch(() => undefined) : undefined;
      if (target !== sessionId) return;
      error.textContent = failure?.error || (response.status === 409 ? "会话状态已变化，草稿已保留。"
        : response.status === 413 ? "提问文字超过 64 KiB，草稿已保留。" : "未能发送，草稿已保留。");
    }
  } catch {
    if (target === sessionId) error.textContent = "无法确认是否发送成功，请先检查会话再重试。";
  } finally {
    sending.delete(target);
    updateControls();
  }
}

async function openWorkspace(id, cwd) {
  if (openingWorkspace) return false;
  openingWorkspace = true;
  updateControls();
  try { return await workspace.open(id, cwd); }
  finally { openingWorkspace = false; updateControls(); }
}

async function changeThinking(direction) {
  const target = sessionId;
  if (changingThinking.has(target)) return;
  changingThinking.add(target);
  try {
    const response = await fetch(endpoint("command", target), {
      method: "POST", headers, body: `/thinking ${direction}`, signal: AbortSignal.timeout(5000),
    });
    if (target !== sessionId || workspace.selected !== target) return;
    if (response.ok) requestPoll();
    else if (response.status !== 409) error.textContent = "未能调整思考等级。";
  } catch {
    if (target === sessionId && workspace.selected === target) {
      error.textContent = "无法确认思考等级是否已调整。";
    }
  } finally {
    changingThinking.delete(target);
  }
}

async function submitCommand(text, draft) {
  if (!connected || switchingHere || sending.has(sessionId) || workspace.selected !== sessionId) return;
  if (text.trim() === "/new") {
    if (await openWorkspace() && promptInput.value === draft) promptInput.value = "";
    return;
  }
  const target = sessionId;
  if (target === undefined) return;
  sending.add(target);
  updateControls();
  commandMenu.close();
  error.textContent = "正在执行命令…";
  let result;
  try {
    const response = await fetch(endpoint("command", target), { method: "POST", headers, body: text });
    const data = response.headers.get("Content-Type")?.startsWith("application/json") ? await response.json() : {};
    if (response.ok) result = data;
    if (response.ok && draft !== undefined) {
      if (target === sessionId && promptInput.value === draft) {
        promptHistory.reset();
        promptInput.value = "";
      }
      if (target !== sessionId && drafts.get(target) === draft) drafts.delete(target);
    }
    if (response.ok && target === sessionId && data.action !== "models") {
      sentAt = pollVersion;
      requestPoll();
    }
    if (target === sessionId) error.textContent = data.message ?? (response.ok ? "" : "未能执行命令，请检查连接。");
  } catch {
    if (target === sessionId) error.textContent = "无法确认命令是否成功，请检查连接。";
  } finally {
    sending.delete(target);
    updateControls();
  }
  if (target !== sessionId || workspace.selected !== target) return;
  if (result?.action === "models") modelPicker.open(target, result);
  if (result?.action === "sessions") {
    sessionRail.open = true;
    sessionList.focus();
  }
  if (result?.action === "usage") {
    usageHeading.scrollIntoView({ block: "nearest" });
    usageHeading.focus({ preventScroll: true });
  }
}

function endpoint(action, target) {
  return `/${action}?session=${encodeURIComponent(target)}`;
}

function renderSessions() {
  // Polling must not replace the drag source before drop or dragend.
  if (draggedProject) return;
  const list = document.createDocumentFragment();
  const currentId = workspace.selected;
  const active = workspace.activeDirectory;
  const visible = groups.map(({ cwd, sessions, loaded, error }) => ({
    cwd, loaded, error,
    sessions: sessions.map((item) => ({
      ...item, badge: item.state === "waiting" || item.state === "running" ? item.state
        : item.completionId && item.completionId !== seenCompletions.get(item.id) ? "finished" : undefined,
    })),
  }));
  const currentDeletable = canDelete();
  const changingSelection = switchingHere || openingWorkspace;
  const blocked = changingSelection || !connected;
  const signature = JSON.stringify([visible, active, currentId, changingSelection, blocked, currentDeletable]);
  if (sessionListSignature === signature) return;
  sessionListSignature = signature;
  const focused = sessionList.contains(document.activeElement) ? document.activeElement : undefined;
  let restoreFocus;
  for (const { cwd, sessions, loaded, error } of visible) {
    const group = document.createElement("details");
    group.className = "project-group";
    group.dataset.project = cwd;
    group.toggleAttribute("data-active", cwd === active);
    group.open = !collapsedProjects.has(cwd);
    const summary = document.createElement("summary");
    summary.className = "disclosure";
    summary.draggable = groups.length > 1;
    summary.title = summary.draggable ? `${cwd}\n拖动调整项目顺序` : cwd;
    summary.dataset.projectSummary = cwd;
    const name = document.createElement("strong");
    name.className = "project-name";
    name.textContent = projectName(cwd);
    const count = document.createElement("span");
    count.className = "project-count";
    count.textContent = String(sessions.length);
    count.setAttribute("aria-label", `${count.textContent} 个会话`);
    summary.append(name, count);
    const create = document.querySelector("#new-session-button").content.firstElementChild.cloneNode(true);
    create.dataset.newSession = cwd;
    create.disabled = blocked;
    create.title = `在 ${name.textContent} 中新建会话`;
    create.setAttribute("aria-label", create.title);
    const remove = document.querySelector("#remove-project-button").content.firstElementChild.cloneNode(true);
    remove.dataset.removeProject = cwd;
    remove.disabled = changingSelection;
    remove.title = `从工作台移除项目 ${name.textContent}`;
    remove.setAttribute("aria-label", remove.title);
    if (focused?.dataset.projectSummary === cwd) restoreFocus = summary;
    if (focused?.dataset.newSession === cwd) restoreFocus = create.disabled ? summary : create;
    if (focused?.dataset.removeProject === cwd) restoreFocus = remove.disabled ? summary : remove;

    const projectSessions = document.createElement("div");
    projectSessions.className = "project-sessions";
    if (error || !sessions.length) {
      const hint = document.createElement("small");
      hint.className = "project-hint";
      hint.textContent = error || (loaded ? "暂无会话，点击＋新建。" : "正在读取会话…");
      projectSessions.append(hint);
    }
    for (const session of sessions) {
      const { row, focus } = sessionRow(session, currentId, blocked, currentDeletable, focused);
      if (focus) restoreFocus = focus;
      projectSessions.append(row);
    }
    // Keep actions visible even when the project card is collapsed.
    const actions = document.createElement("div");
    actions.className = "project-actions";
    actions.append(create, remove);
    const body = document.createElement("div");
    body.className = "project-entry";
    group.append(summary, projectSessions);
    body.append(group, actions);
    list.append(body);
  }
  if (workspace.initialized && !groups.length) {
    const hint = document.createElement("small");
    hint.textContent = "暂无项目。";
    list.append(hint);
  }
  sessionList.replaceChildren(list);
  if (focused && !switchingHere) (restoreFocus ?? sessionList).focus({ preventScroll: true });
}

function sessionRow(session, currentId, blocked, currentDeletable, focused) {
  let focus;
  const row = document.createElement("div");
  row.className = "session-row";
  const button = document.createElement("button");
  button.className = "session-option";
  button.type = "button";
  button.dataset.session = session.id;
  button.disabled = blocked;
  if (session.id === currentId) button.setAttribute("aria-current", "true");
  const summary = document.createElement("span");
  summary.className = "session-summary";
  const name = document.createElement("span");
  name.className = "session-name";
  name.textContent = name.title = session.name;
  if (session.badge === "running") {
    const title = document.createElement("span");
    title.className = "session-title";
    const indicator = document.createElement("span");
    indicator.className = "session-working";
    const description = document.createElement("span");
    description.className = "sr-only";
    description.textContent = "工作中";
    title.append(name, indicator, description);
    summary.append(title);
  } else summary.append(name);
  if (session.modified) {
    const detail = document.createElement("small");
    detail.className = "session-meta";
    detail.append(date.format(new Date(session.modified)));
    if (session.messageCount !== undefined) detail.append(` · ${session.messageCount} 条消息`);
    summary.append(detail);
  }
  button.append(summary);
  if (session.badge && session.badge !== "running") {
    const badge = document.createElement("span");
    badge.className = "session-badge";
    badge.dataset.state = session.badge;
    badge.textContent = session.badge === "waiting" ? "待回答" : "已结束";
    button.append(badge);
  }
  const rename = document.querySelector("#session-rename-button").content.firstElementChild.cloneNode(true);
  rename.dataset.renameSession = session.id;
  rename.setAttribute("aria-label", `修改会话标题：${session.name}`);
  rename.disabled = blocked || session.badge === "waiting";
  if (session.badge === "waiting") rename.title = "回答后可修改会话标题";
  const remove = document.querySelector("#session-delete-button").content.firstElementChild.cloneNode(true);
  remove.dataset.deleteSession = session.id;
  remove.setAttribute("aria-label", `删除会话：${session.name}`);
  const busy = session.badge === "running" || session.badge === "waiting";
  const selected = session.id === currentId;
  remove.disabled = blocked || busy || (selected && !currentDeletable);
  remove.title = busy ? "会话空闲后可删除" : "删除会话";
  if (focused?.dataset.session === session.id) focus = button;
  if (focused?.dataset.renameSession === session.id) focus = rename.disabled ? button : rename;
  if (focused?.dataset.deleteSession === session.id) focus = remove.disabled ? button : remove;
  row.append(button, rename, remove);
  return { row, focus };
}

function projectName(cwd) {
  return cwd.split(/[\\/]/).filter(Boolean).at(-1) || cwd;
}

function setCollapsed(cwd, collapsed) {
  if (collapsedProjects.has(cwd) === collapsed) return;
  if (collapsed) collapsedProjects.add(cwd);
  else collapsedProjects.delete(cwd);
  saveDirectories(collapsedKey, collapsedProjects);
}

function expandProject(cwd) {
  setCollapsed(cwd, false);
  const group = [...sessionList.querySelectorAll(".project-group")].find((item) => item.dataset.project === cwd);
  if (group) group.open = true;
}

closeSessions.addEventListener("click", () => picker.close());
picker.addEventListener("close", () => sessionRail.append(sessionContent));
picker.addEventListener("cancel", (event) => { if (switchingHere) event.preventDefault(); });
sessionList.addEventListener("toggle", ({ target }) => {
  if (!target.matches(".project-group")) return;
  setCollapsed(target.dataset.project, !target.open);
}, true);
window.addEventListener("storage", (event) => {
  if (event.key !== collapsedKey) return;
  collapsedProjects = new Set(readDirectories(collapsedKey));
  for (const group of sessionList.querySelectorAll(".project-group")) {
    group.open = !collapsedProjects.has(group.dataset.project);
  }
});

function clearDropEntry() {
  if (dropEntry) delete dropEntry.dataset.drop;
  dropEntry = undefined;
}

sessionList.addEventListener("dragstart", (event) => {
  const summary = event.target.closest("summary[data-project-summary]");
  if (!summary) return;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("application/x-pi-project", "move");
  draggedProject = summary;
});
sessionList.addEventListener("dragover", (event) => {
  if (!draggedProject) return;
  const entry = event.target.closest(".project-entry");
  if (entry !== dropEntry) clearDropEntry();
  if (!entry || entry.contains(draggedProject)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  dropEntry = entry;
  const below = draggedProject.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING;
  entry.dataset.drop = below ? "after" : "before";
});
sessionList.addEventListener("dragleave", (event) => {
  if (!sessionList.contains(event.relatedTarget)) clearDropEntry();
});
sessionList.addEventListener("drop", (event) => {
  if (!draggedProject) return;
  event.preventDefault();
  const target = event.target.closest(".project-entry")?.querySelector(".project-group");
  if (target) workspace.moveDirectory(draggedProject.dataset.projectSummary, target.dataset.project);
});
sessionList.addEventListener("dragend", () => {
  if (!draggedProject) return;
  clearDropEntry();
  draggedProject = undefined;
  renderSessions();
});
sessionList.addEventListener("click", async (event) => {
  const removeProject = event.target.closest("button[data-remove-project]");
  if (removeProject) {
    const cwd = removeProject.dataset.removeProject;
    if (!removeProject.disabled && window.confirm(`从工作台移除项目「${projectName(cwd)}」？\n不会删除文件或会话，也不会停止正在运行的任务。`)) {
      workspace.removeDirectory(cwd);
    }
    return;
  }
  const rename = event.target.closest("button[data-rename-session]");
  if (rename) {
    const session = groups.flatMap(({ sessions }) => sessions).find(({ id }) => id === rename.dataset.renameSession);
    if (!rename.disabled && session) renameSession(session);
    return;
  }
  const remove = event.target.closest("button[data-delete-session]");
  if (remove) {
    if (!remove.disabled) await openRowDelete(remove.dataset.deleteSession);
    return;
  }
  const option = event.target.closest("button[data-session], button[data-new-session]");
  if (!option || option.disabled || switchingHere || openingWorkspace) return;
  const requested = option.dataset.session;
  const cwd = option.dataset.newSession;
  if (requested && requested === workspace.selected) return;
  switchingHere = true;
  closeSessions.disabled = true;
  updateControls();
  renderSessions();
  sessionFeedback.textContent = "";
  try {
    if (await openWorkspace(requested, cwd)) {
      if (cwd) expandProject(cwd);
      sessionFeedback.textContent = "";
      if (picker.open) picker.close();
      if (mobile.matches) sessionRail.open = false;
    } else sessionFeedback.textContent = error.textContent;
  } finally {
    switchingHere = false;
    closeSessions.disabled = false;
    updateControls();
    renderSessions();
  }
});

if (tokenPattern.test(token)) {
  trackBrowserPage(token);
  requestPoll();
} else status.textContent = "无法连接本机工作台，请确认服务正在运行并刷新页面";
