// Keeps image attachments in the current tab, with a separate draft for each session.
const svgType = 'image/svg+xml';
const imageType = /^image\/(png|jpeg|gif|webp|svg\+xml)$/;

export function createAttachmentsView(composer, onFeedback) {
  const button = composer.querySelector('#attach-images');
  const input = composer.querySelector('#image-files');
  const list = composer.querySelector('#image-attachments');
  const prompt = composer.querySelector('#prompt');
  const overlay = document.querySelector('#image-drop-overlay');
  const drafts = new Map();
  let session;

  function remove(id, entries) {
    const remaining = drafts.get(id)?.filter((entry) => !entries.includes(entry));
    if (remaining?.length) drafts.set(id, remaining);
    else drafts.delete(id);
    if (id === session) render();
  }

  function render() {
    const entries = drafts.get(session) ?? [];
    list.replaceChildren(...entries.map((entry) => {
      const item = document.createElement('li');
      const preview = document.createElement('img');
      preview.alt = '';
      preview.hidden = true;
      void entry.image.then((image) => {
        if (!image) return;
        preview.src = `data:${image.mimeType};base64,${image.data}`;
        preview.hidden = false;
      });
      const name = document.createElement('span');
      name.textContent = name.title = entry.file.name;
      const cancel = document.createElement('button');
      cancel.className = 'quiet';
      cancel.type = 'button';
      cancel.textContent = '×';
      cancel.setAttribute('aria-label', `移除图片：${entry.file.name}`);
      const id = session;
      cancel.addEventListener('click', () => {
        remove(id, [entry]);
        (list.querySelector('button') ?? button).focus({ preventScroll: true });
      });
      item.append(preview, name, cancel);
      return item;
    }));
    list.hidden = !entries.length;
  }

  function add(files) {
    const id = session;
    if (id === undefined || button.disabled || !files.length) return;
    if (files.some((file) => !imageType.test(attachmentType(file)) || !file.size)) {
      onFeedback('请选择非空的 PNG、JPEG、GIF、WebP 或 SVG 图片。');
      return;
    }
    const current = drafts.get(id) ?? [];
    const added = files.map((file) => ({ file, image: readImage(file) }));
    drafts.set(id, [...current, ...added]);
    onFeedback('');
    render();
    prompt.focus({ preventScroll: true });
    void Promise.all(added.map(({ image }) => image)).then((images) => {
      const failed = added.filter((_, index) => !images[index]);
      if (!failed.length || !drafts.get(id)?.some((entry) => failed.includes(entry))) return;
      remove(id, failed);
      if (session === id) onFeedback('无法读取或转换部分图片，请重新添加。');
    });
  }

  button.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    add([...input.files]);
    input.value = '';
  });
  function canDrop() {
    return !button.disabled && !document.querySelector('dialog:modal');
  }

  function hideOverlay() { overlay.hidden = true; }

  window.addEventListener('dragover', (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    // Even when attachments are disabled, don't let the browser open the dropped file.
    event.preventDefault();
    const accepts = canDrop();
    event.dataTransfer.dropEffect = accepts ? 'copy' : 'none';
    overlay.hidden = !accepts;
  });
  window.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget) hideOverlay();
  });
  window.addEventListener('dragend', hideOverlay);
  window.addEventListener('blur', hideOverlay);
  window.addEventListener('drop', (event) => {
    hideOverlay();
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (canDrop()) add([...event.dataTransfer.files]);
  });

  return {
    select(id) {
      session = id;
      render();
    },
    enable(enabled) {
      button.disabled = !enabled;
      if (!enabled) hideOverlay();
    },
    get(id) { return drafts.get(id) ?? []; },
    hasDrafts: () => drafts.size > 0,
    remove,
    forget(id) { remove(id, drafts.get(id) ?? []); },
  };
}

function attachmentType(file) {
  return file.type || (/\.svg$/i.test(file.name) ? svgType : '');
}

async function readImage(file) {
  const mimeType = attachmentType(file);
  const source = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.addEventListener('loadend', () => resolve(reader.result));
    reader.readAsDataURL(file.type === mimeType ? file : file.slice(0, file.size, mimeType));
  });
  if (typeof source !== 'string') return;
  if (mimeType !== svgType) return { type: 'image', mimeType, data: source.slice(source.indexOf(',') + 1) };

  try {
    // SVG in an image document cannot execute scripts or load external resources.
    // Only the canvas pixels are previewed and sent; never insert SVG markup into the page.
    const image = new Image();
    image.src = source;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png');
    if (png === 'data:,') return;
    return { type: 'image', mimeType: 'image/png', data: png.slice(png.indexOf(',') + 1) };
  } catch {
    return;
  }
}
