export function createQuestionView(headers) {
  const dialog = document.querySelector("#question-dialog");
  const title = document.querySelector("#question-title");
  const progress = document.querySelector("#question-progress");
  const form = document.querySelector("#question-form");
  const fields = document.querySelector("#question-fields");
  const template = document.querySelector("#question-field");
  const pages = document.querySelector("#question-pages");
  const prev = document.querySelector("#question-prev");
  const next = document.querySelector("#question-next");
  const feedback = document.querySelector("#question-feedback");
  const submit = document.querySelector("#submit-question");
  const cancel = document.querySelector("#cancel-question");
  const pageSize = 2;
  let current;
  let page = 0;
  let sending = false;
  let settled = false;

  prev.addEventListener("click", () => showPage(page - 1));
  next.addEventListener("click", () => showPage(page + 1));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!current || sending || settled || submit.hidden) return;
    const answers = [];
    for (const [index, field] of current.fields.entries()) {
      const checked = [...field.options.querySelectorAll(":checked")];
      if (field.allowText && field.text.value.trim()) {
        answers.push({ kind: "text", text: field.text.value });
      } else if (checked.length) {
        answers.push(field.multiple ? { kind: "options", indexes: checked.map((input) => Number(input.value)) }
          : { kind: "option", index: Number(checked[0].value) });
      } else {
        showPage(Math.floor(index / pageSize));
        feedback.textContent = current.fields.length > 1 ? `请回答第 ${index + 1} 题。`
          : field.options.hidden ? "请输入自定义回复。" : field.allowText ? "请选择一个选项，或输入自定义回复。" : "请选择一个答案。";
        (field.options.querySelector("input") ?? field.text).focus();
        return;
      }
    }
    void respond(current.question.kind === "batch" ? { kind: "answers", answers } : answers[0]);
  });
  cancel.addEventListener("click", () => { void respond({ kind: "cancel" }); });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    void respond({ kind: "cancel" });
  });

  function updateButtons() {
    const lastPage = Math.ceil(current.fields.length / pageSize) - 1;
    pages.hidden = lastPage === 0;
    prev.disabled = sending || settled || page === 0;
    next.disabled = sending || settled || page === lastPage;
    submit.hidden = page !== lastPage;
    submit.disabled = cancel.disabled = sending || settled;
  }

  function showPage(index) {
    page = index;
    for (const [i, { node }] of current.fields.entries()) node.hidden = Math.floor(i / pageSize) !== page;
    const count = current.fields.length;
    const question = current.question;
    const first = page * pageSize + 1;
    const last = Math.min(first + pageSize - 1, count);
    progress.textContent = count > 1 ? `第 ${first === last ? first : `${first}–${last}`} 题，共 ${count} 题`
      : question.total > 1 ? `第 ${question.position} 题，共 ${question.total} 题` : "Pi 正在等待你的答复";
    feedback.textContent = "";
    updateButtons();
    title.focus();
  }

  async function respond(answer) {
    if (!current || sending || settled) return;
    const request = current;
    sending = true;
    updateButtons();
    feedback.textContent = "正在提交…";
    try {
      const response = await fetch(`/answer-question?session=${encodeURIComponent(request.session)}`, {
        method: "POST", headers, body: JSON.stringify({ id: request.question.id, ...answer }),
        signal: AbortSignal.timeout(5000),
      });
      if (current !== request) return;
      if (response.ok || response.status === 409) {
        settled = true;
        feedback.textContent = response.ok ? "已提交，等待 Pi 继续。" : "此问题已结束。";
      } else {
        feedback.textContent = "无法提交此答案，请检查选项或文字后重试。";
      }
    } catch {
      if (current === request) feedback.textContent = "连接中断，请重试。";
    } finally {
      if (current === request) {
        sending = false;
        updateButtons();
      }
    }
  }

  function createField(question, index, multiple) {
    const node = template.content.firstElementChild.cloneNode(true);
    const caption = node.querySelector("legend");
    const options = node.querySelector(".question-options");
    const custom = node.querySelector(".question-custom");
    const text = custom.querySelector("textarea");
    const allowText = question.allowText ?? true;
    caption.textContent = multiple ? `${index + 1}. ${question.question}` : question.question;
    caption.classList.toggle("sr-only", !multiple);
    options.hidden = !question.options?.length;
    if (question.multiple) {
      const hint = document.createElement("p");
      hint.className = "question-choice-hint";
      hint.textContent = "可选一项或多项";
      options.append(hint);
    }
    question.options?.forEach((choice, i) => {
      const row = document.createElement("label");
      row.className = "answer-option";
      const input = document.createElement("input");
      input.type = question.multiple ? "checkbox" : "radio";
      input.name = `choice-${index}`;
      input.value = String(i);
      row.append(input, document.createTextNode(choice));
      options.append(row);
    });
    custom.hidden = !allowText;
    text.value = question.prefill ?? "";
    options.addEventListener("change", () => { text.value = ""; });
    text.addEventListener("input", () => {
      if (!text.value.trim()) return;
      for (const checked of options.querySelectorAll(":checked")) checked.checked = false;
    });
    return { node, options, text, allowText, multiple: question.multiple };
  }

  return (question, session) => {
    if (current?.question.id === question?.id && current?.session === session && dialog.open) return;
    if (!question) {
      current = undefined;
      fields.replaceChildren();
      if (dialog.open) dialog.close();
      return;
    }
    const prompts = question.kind === "batch" ? question.questions : [question];
    const multiple = prompts.length > 1;
    current = { question, session, fields: prompts.map((prompt, index) => createField(prompt, index, multiple)) };
    sending = settled = false;
    title.textContent = multiple ? "Pi 的提问" : prompts[0].question;
    fields.replaceChildren(...current.fields.map(({ node }) => node));
    if (!dialog.open) dialog.showModal();
    showPage(0);
  };
}
