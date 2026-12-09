// Covers in-app message decisions that need no DOM: schedule and frequency,
// which endpoint is asked (device or visitor), trigger matching, one
// message per trigger by priority, and the reports.
import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';

const local = new Map();
const session = new Map();
const storage = (m) => ({
  getItem: (k) => (m.has(k) ? m.get(k) : null),
  setItem: (k, v) => m.set(k, String(v)),
  removeItem: (k) => m.delete(k),
});
globalThis.window = globalThis;
window.localStorage = storage(local);
window.sessionStorage = storage(session);
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'zh-TW' } });

const { eligible, recordShown, readShown, sessionShown } = await import('../src/in-app/state.js');
const { InAppMessages } = await import('../src/in-app/index.js');

const requests = [];
let served = [];
globalThis.fetch = async (url, opts = {}) => {
  requests.push({ url: String(url), method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
  return { ok: true, status: 200, json: async () => ({ messages: served }) };
};

beforeEach(() => {
  local.clear();
  session.clear();
  requests.length = 0;
});

const msg = (id, extra = {}) => ({ id, trigger: { type: 'session_start' }, frequency: { type: 'once' }, priority: 0, content: { layout: 'modal', title: id }, ...extra });

test('frequency and schedule', () => {
  const now = Date.UTC(2026, 11, 9);
  assert.equal(eligible(msg('a'), {}, {}, now), true);
  assert.equal(eligible(msg('a'), { a: { n: 1, last: now } }, {}, now), false);
  const every = msg('b', { frequency: { type: 'every_session' } });
  assert.equal(eligible(every, { b: { n: 5, last: now } }, {}, now), true);
  assert.equal(eligible(every, {}, { b: 1 }, now), false);
  const limited = msg('c', { frequency: { type: 'limited', max: 2, gap_hours: 24 } });
  assert.equal(eligible(limited, { c: { n: 1, last: now - 25 * 36e5 } }, {}, now), true);
  assert.equal(eligible(limited, { c: { n: 1, last: now - 2 * 36e5 } }, {}, now), false);
  assert.equal(eligible(limited, { c: { n: 2, last: 0 } }, {}, now), false);
  assert.equal(eligible(msg('d', { start_at: new Date(now + 1000).toISOString() }), {}, {}, now), false);
  assert.equal(eligible(msg('e', { end_at: new Date(now).toISOString() }), {}, {}, now), false);
});

test('recordShown counts per browser and per session', () => {
  recordShown('inst', 'a', 1000);
  recordShown('inst', 'a', 2000);
  assert.deepEqual(readShown('inst').a, { n: 2, last: 2000 });
  assert.equal(sessionShown('inst').a, 1);
  assert.deepEqual(readShown('other'), {});
});

function client(opts = {}) {
  const c = new InAppMessages({ instanceId: 'inst-1', endpoint: 'https://api.example/', ...opts });
  c.shownIds = [];
  // No DOM in node: record what would show instead of rendering.
  c._show = function (m) {
    if (!eligible(m, readShown(this.instanceId), sessionShown(this.instanceId))) return;
    this.shownIds.push(m.id);
    recordShown(this.instanceId, m.id);
    this._report('iam_impression', m.id);
  };
  return c;
}

const tick = () => new Promise((r) => setTimeout(r, 5));

test('a visitor without a device asks the visitor endpoint in its language', async () => {
  served = [msg('low', { priority: 1 }), msg('high', { priority: 9 }), msg('cart', { trigger: { type: 'event', event: 'checkout' } })];
  const c = client();
  await c.start();
  await tick();
  assert.equal(requests[0].url, 'https://api.example/device_api/v1/instances/inst-1/in-app?locale=zh-TW');
  assert.deepEqual(c.shownIds, ['high']); // one per trigger, highest priority
  assert.deepEqual(requests[1].body, { event: 'iam_impression', messageId: 'high' });
  await c.trigger('nope');
  await c.trigger('checkout');
  await tick();
  assert.deepEqual(c.shownIds, ['high', 'cart']);
  await c.start(); // a new page view: "once" messages are done, low is next
  await tick();
  assert.deepEqual(c.shownIds, ['high', 'cart', 'low']);
});

test('a registered device asks its own endpoint and reports with its ID', async () => {
  served = [msg('a', { content: { layout: 'banner_top', title: 'Hi', buttons: [{ id: 'go', label: 'Go', action: 'tag', tag_key: 'news', tag_value: 'yes' }] } })];
  const tags = [];
  const c = client({ getDeviceId: async () => 'web-9', setTags: async (t) => tags.push(t) });
  await c.start();
  await tick();
  assert.equal(requests[0].url, 'https://api.example/device_api/v1/instances/inst-1/devices/web/web-9/in-app');
  c._shown = { id: 'a', view: { remove() {} } };
  c._button(served[0], served[0].content.buttons[0]);
  assert.deepEqual(tags, [{ news: 'yes' }]);
  assert.deepEqual(requests.at(-1).body, { event: 'iam_click', messageId: 'a', buttonId: 'go', deviceId: 'web-9' });
});

test('onAction can take over a button', async () => {
  const seen = [];
  const c = client({ onAction: (a) => (seen.push(a.button.url), true) });
  const m = msg('a');
  c._shown = { id: 'a', view: { remove() {} } };
  c._button(m, { id: 'b', action: 'deeplink', url: 'shop://sale' });
  assert.deepEqual(seen, ['shop://sale']);
});
