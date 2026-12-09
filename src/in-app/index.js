// In-app messages: pop-ups and banners managed in the Hibira portal (or
// the API) and shown inside the page. Works with a registered device
// (audience, tags and language from the device) or without one (only the
// messages for every device).

import { eligible, readShown, recordShown, resetShown, sessionShown } from './state.js';
import { renderMessage } from './render.js';

const SAFE_LINK = /^(?!javascript:|data:|vbscript:|file:|blob:|about:)[a-z][a-z0-9+.-]*:/i;

export class InAppMessages {
  constructor({
    instanceId,
    endpoint = 'https://api.hibira.io',
    locale,
    getDeviceId,
    setTags,
    onAction,
    onShow,
    theme = 'auto',
    accent,
    accentText,
    zIndex,
    container,
  } = {}) {
    if (!instanceId || typeof instanceId !== 'string') throw new Error('instanceId is required');
    this.instanceId = instanceId;
    this._endpoint = String(endpoint).replace(/\/+$/, '');
    this._locale = locale || (typeof navigator !== 'undefined' && navigator.language) || '';
    this._getDeviceId = getDeviceId || (async () => null);
    this._setTags = setTags;
    this._onAction = onAction;
    this._onShow = onShow;
    this._look = { theme, accent, accentText, zIndex, container, locale: this._locale };
    this._messages = [];
    this._shown = null;
    this._queue = [];
    this._timers = new Set();
    this._loaded = null;
  }

  // start fetches the messages for this page view and shows the ones
  // triggered by the session start. Calling it again refetches.
  async start() {
    this._loaded = this._fetch();
    await this._loaded;
    this._fire((m) => m.trigger && m.trigger.type === 'session_start');
    return this;
  }

  // trigger shows the messages whose trigger is this event name.
  async trigger(event) {
    if (!this._loaded) this._loaded = this._fetch();
    await this._loaded;
    this._fire((m) => m.trigger && m.trigger.type === 'event' && m.trigger.event === event);
  }

  // stop removes any message on screen and cancels pending ones.
  stop() {
    for (const t of this._timers) clearTimeout(t);
    this._timers.clear();
    this._queue = [];
    if (this._shown) this._shown.view.remove();
    this._shown = null;
  }

  // resetFrequency forgets which messages this browser has seen.
  resetFrequency() {
    resetShown(this.instanceId);
  }

  get messages() {
    return this._messages.slice();
  }

  async _fetch() {
    const inst = encodeURIComponent(this.instanceId);
    let deviceId = null;
    try {
      deviceId = await this._getDeviceId();
    } catch (_) {}
    this._deviceId = deviceId;
    const url = deviceId
      ? `${this._endpoint}/device_api/v1/instances/${inst}/devices/web/${encodeURIComponent(deviceId)}/in-app`
      : `${this._endpoint}/device_api/v1/instances/${inst}/in-app?locale=${encodeURIComponent(this._locale)}`;
    try {
      const res = await fetch(url, { credentials: 'omit' });
      if (!res.ok) throw new Error(`in-app messages: ${res.status}`);
      const body = await res.json();
      this._messages = Array.isArray(body.messages) ? body.messages : [];
    } catch (e) {
      this._messages = [];
      if (typeof console !== 'undefined') console.warn('Hibira Push: could not load in-app messages', e);
    }
  }

  _fire(match) {
    const shown = readShown(this.instanceId);
    const session = sessionShown(this.instanceId);
    const due = this._messages
      .filter(match)
      .filter((m) => eligible(m, shown, session))
      .sort((a, b) => (b.priority || 0) - (a.priority || 0));
    // One message per trigger: the highest priority that may show.
    const m = due[0];
    if (!m) return;
    const delay = Math.max(0, Math.min(60, (m.trigger && m.trigger.delay_seconds) || 0)) * 1000;
    const t = setTimeout(() => {
      this._timers.delete(t);
      this._enqueue(m);
    }, delay);
    this._timers.add(t);
  }

  _enqueue(m) {
    if (this._shown) {
      if (this._shown.id !== m.id && !this._queue.some((q) => q.id === m.id)) this._queue.push(m);
      return;
    }
    this._show(m);
  }

  _show(m) {
    if (!eligible(m, readShown(this.instanceId), sessionShown(this.instanceId))) return this._next();
    const view = renderMessage(m, {
      ...this._look,
      onButton: (b) => this._button(m, b),
      onDismiss: () => this._close(m, 'iam_dismiss'),
    });
    this._shown = { id: m.id, view };
    recordShown(this.instanceId, m.id);
    this._report('iam_impression', m.id);
    if (this._onShow) this._onShow(m);
  }

  _close(m, event, buttonId) {
    if (!this._shown || this._shown.id !== m.id) return;
    this._report(event, m.id, buttonId);
    this._shown.view.remove();
    this._shown = null;
    this._next();
  }

  _next() {
    const n = this._queue.shift();
    if (n) this._show(n);
  }

  _button(m, b) {
    this._close(m, b.action === 'dismiss' ? 'iam_dismiss' : 'iam_click', b.id);
    if (b.action === 'dismiss') return;
    // onAction may handle any button; return true to skip the default.
    if (this._onAction && this._onAction({ message: m, button: b }) === true) return;
    if (b.action === 'url' && /^https:\/\//i.test(b.url || '')) {
      window.open(b.url, '_blank', 'noopener');
    } else if (b.action === 'deeplink' && SAFE_LINK.test(b.url || '')) {
      window.location.assign(b.url);
    } else if (b.action === 'tag' && b.tag_key && this._setTags) {
      this._setTags({ [b.tag_key]: b.tag_value || '' }).catch(() => {});
    }
  }

  _report(event, messageId, buttonId) {
    const url = `${this._endpoint}/reporting_api/v2/instances/${encodeURIComponent(this.instanceId)}/events`;
    const body = { event, messageId };
    if (buttonId) body.buttonId = buttonId;
    if (this._deviceId) body.deviceId = this._deviceId;
    try {
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true,
        credentials: 'omit',
      }).catch(() => {});
    } catch (_) {}
  }
}
