// Renders one in-app message in a shadow root: the host page's CSS cannot
// restyle it and its CSS cannot leak out. Text is set with textContent
// only (messages carry no HTML), images must be https, and every control
// is our own button with a styled tooltip on the close icon.

const X =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

const CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; }
.layer {
  --accent: #2563eb; --accent-ink: #fff;
  --bg: #fff; --fg: #1f2328; --muted: #57606a; --line: rgba(31,35,40,.12);
  --hover: rgba(31,35,40,.06); --tip-bg: #1f2328; --tip-fg: #fff;
  position: fixed; inset: 0; z-index: var(--z, 2147483000); pointer-events: none;
  font: 15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Helvetica Neue", Arial,
    "PingFang TC", "Hiragino Sans", "Microsoft JhengHei", "Malgun Gothic", sans-serif;
  color: var(--fg);
}
.layer.dark, .layer.auto.sys-dark {
  --bg: #1f2329; --fg: #e6edf3; --muted: #9da7b3; --line: rgba(230,237,243,.14);
  --hover: rgba(230,237,243,.08); --tip-bg: #e6edf3; --tip-fg: #1f2329;
}
.backdrop { position: absolute; inset: 0; background: rgba(0,0,0,.45); pointer-events: auto; animation: fade .2s ease-out; }
.msg {
  position: absolute; pointer-events: auto; background: var(--bg); color: var(--fg);
  box-shadow: 0 12px 32px rgba(0,0,0,.18), 0 1px 3px rgba(0,0,0,.08);
  display: grid; gap: 8px; padding: 20px; overflow-wrap: anywhere; animation: in .22s ease-out;
}
.modal { left: 50%; top: 50%; width: min(420px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow: auto;
  transform: translate(-50%, -50%); border-radius: 16px; animation-name: pop; }
.banner_top, .banner_bottom { left: 50%; transform: translateX(-50%); width: min(640px, calc(100vw - 16px)); border-radius: 12px; padding: 14px 52px 14px 16px; }
.banner_top { top: 8px; }
.banner_bottom { bottom: 8px; --dir: 1; }
.fullscreen { inset: 0; align-content: center; justify-items: center; text-align: center; padding: 48px 24px; overflow: auto; }
.fullscreen > * { max-width: 560px; width: 100%; }
img { width: 100%; max-height: 240px; object-fit: cover; border-radius: 10px; display: block; }
.fullscreen img { max-height: 45vh; }
.title { margin: 0; font-size: 17px; font-weight: 650; }
.banner_top .title, .banner_bottom .title { font-size: 15px; }
.body { margin: 0; color: var(--muted); white-space: pre-line; }
.actions { display: flex; gap: 8px; margin-top: 6px; }
.fullscreen .actions { justify-content: center; }
.banner_top .actions, .banner_bottom .actions { margin-top: 2px; }
button {
  font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; border: 1px solid var(--line); margin: 0;
  border-radius: 10px; padding: 9px 16px; line-height: 1.3; background: transparent; color: var(--fg);
  -webkit-appearance: none; appearance: none; flex: 1;
}
.banner_top button:not(.close), .banner_bottom button:not(.close) { flex: none; padding: 7px 14px; }
button:hover { background: var(--hover); }
button.primary { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
button.primary:hover { filter: brightness(1.08); }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.close {
  position: absolute; top: 8px; right: 8px; width: 32px; height: 32px; padding: 0; display: grid; place-items: center;
  border: 0; border-radius: 50%; color: var(--muted); flex: none;
}
.close:hover { color: var(--fg); }
.close::after {
  content: attr(data-tip); position: absolute; top: calc(100% + 6px); right: 0; white-space: nowrap;
  font-size: 12px; font-weight: 500; padding: 4px 8px; border-radius: 6px;
  background: var(--tip-bg); color: var(--tip-fg); pointer-events: none; opacity: 0; transition: opacity .12s;
}
.banner_bottom .close::after { top: auto; bottom: calc(100% + 6px); }
.close:hover::after, .close:focus-visible::after { opacity: 1; }
.modal .text, .fullscreen .text { padding-right: 24px; }
.fullscreen .text { padding-right: 0; }
@keyframes in { from { opacity: 0; translate: 0 calc(-10px * (1 - 2 * var(--dir, 0))); } }
@keyframes pop { from { opacity: 0; scale: .96; } }
@keyframes fade { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .msg, .backdrop { animation: none; } }
`;

const CLOSE_LABEL = {
  en: 'Close', 'zh-TW': '關閉', 'zh-CN': '关闭', ja: '閉じる', ko: '닫기', th: 'ปิด', vi: 'Đóng',
};

export function closeLabel(locale) {
  const l = String(locale || 'en');
  return CLOSE_LABEL[l] || CLOSE_LABEL[l.split('-')[0]] || CLOSE_LABEL.en;
}

const safeImage = (u) => typeof u === 'string' && /^https:\/\//i.test(u);

// renderMessage shows message m and calls onButton(button) or onDismiss().
// It returns { remove }.
export function renderMessage(m, { theme = 'auto', accent, accentText, zIndex, container, locale, onButton, onDismiss }) {
  const doc = window.document;
  const c = m.content || {};
  const layout = ['modal', 'banner_top', 'banner_bottom', 'fullscreen'].includes(c.layout) ? c.layout : 'modal';
  const blocking = layout === 'modal' || layout === 'fullscreen';

  const host = doc.createElement('div');
  host.setAttribute('data-hibira-in-app', m.id);
  const root = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = CSS;
  root.appendChild(style);

  const layer = el('div', `layer ${['light', 'dark'].includes(theme) ? theme : 'auto'}`);
  if (theme === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) layer.classList.add('sys-dark');
  if (accent) layer.style.setProperty('--accent', accent);
  if (accentText) layer.style.setProperty('--accent-ink', accentText);
  if (zIndex !== undefined) layer.style.setProperty('--z', String(zIndex));

  if (layout === 'modal') {
    const backdrop = el('div', 'backdrop');
    backdrop.addEventListener('click', () => onDismiss());
    layer.appendChild(backdrop);
  }

  const box = el('div', `msg ${layout}`);
  const titleId = `hibira-iam-${m.id}`;
  box.setAttribute('role', blocking ? 'dialog' : 'region');
  if (blocking) box.setAttribute('aria-modal', 'true');
  if (c.title) box.setAttribute('aria-labelledby', titleId);
  else box.setAttribute('aria-label', c.body || '');

  if (c.image_url && safeImage(c.image_url) && blocking) {
    const img = doc.createElement('img');
    img.src = c.image_url;
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    box.appendChild(img);
  }
  const text = el('div', 'text');
  if (c.title) {
    const t = el('p', 'title', c.title);
    t.id = titleId;
    text.appendChild(t);
  }
  if (c.body) text.appendChild(el('p', 'body', c.body));
  box.appendChild(text);

  const buttons = Array.isArray(c.buttons) ? c.buttons.slice(0, 2) : [];
  if (buttons.length) {
    const actions = el('div', 'actions');
    buttons.forEach((b, i) => {
      const btn = el('button', i === 0 ? 'primary' : '', b.label);
      btn.type = 'button';
      btn.addEventListener('click', () => onButton(b));
      actions.appendChild(btn);
    });
    box.appendChild(actions);
  }
  const close = el('button', 'close');
  close.type = 'button';
  close.innerHTML = X;
  const label = closeLabel(locale);
  close.setAttribute('aria-label', label);
  close.setAttribute('data-tip', label);
  close.addEventListener('click', () => onDismiss());
  box.appendChild(close);

  layer.appendChild(box);
  root.appendChild(layer);
  const onKey = (e) => {
    if (e.key === 'Escape') onDismiss();
  };
  doc.addEventListener('keydown', onKey);
  const previous = doc.activeElement;
  (container || doc.body).appendChild(host);
  if (blocking) {
    const first = root.querySelector('.actions button') || close;
    first.focus();
  }
  return {
    host,
    remove() {
      doc.removeEventListener('keydown', onKey);
      host.remove();
      if (blocking && previous && typeof previous.focus === 'function') previous.focus();
    },
  };
}

function el(tag, className, text) {
  const n = window.document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}
