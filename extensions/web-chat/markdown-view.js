import { Marked } from "./marked.mjs";

const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (text) => text.replace(/[&<>"']/g, (character) => entities[character]);

const markdown = new Marked({ gfm: true });
markdown.use({
  renderer: {
    // Model output can contain untrusted content copied from tools. Never interpret its HTML.
    html({ text }) { return escape(text); },
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens);
      if (!/^https?:\/\//i.test(href)) return label;
      return `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    },
    // Do not contact remote servers merely because the model included a Markdown image.
    image({ text }) { return escape(text ? `[图片：${text}]` : "[图片]"); },
  },
});

export function renderMarkdown(node, text) {
  node.innerHTML = markdown.parse(text);
}
