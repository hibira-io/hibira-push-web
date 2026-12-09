// How often each in-app message has been shown on this browser, kept in
// localStorage per instance: { [messageId]: { n, last } } (last in ms).
// "This session" is the page's sessionStorage, so every_session messages
// show once per tab session.

const key = (instanceId) => `hibira-push:iam:${instanceId}`;

function read(storage, k) {
  try {
    return JSON.parse(storage.getItem(k) || '{}') || {};
  } catch (_) {
    return {};
  }
}

function write(storage, k, v) {
  try {
    storage.setItem(k, JSON.stringify(v));
  } catch (_) {
    // Private mode or full storage: frequency falls back to this page.
  }
}

export function readShown(instanceId) {
  return read(window.localStorage, key(instanceId));
}

export function sessionShown(instanceId) {
  return window.sessionStorage ? read(window.sessionStorage, key(instanceId)) : {};
}

export function recordShown(instanceId, id, now = Date.now()) {
  const all = readShown(instanceId);
  const c = all[id] || { n: 0, last: 0 };
  all[id] = { n: c.n + 1, last: now };
  // Forget messages not shown for a year, so the entry stays small.
  for (const [k, v] of Object.entries(all)) if (now - v.last > 365 * 864e5) delete all[k];
  write(window.localStorage, key(instanceId), all);
  if (window.sessionStorage) {
    const s = sessionShown(instanceId);
    s[id] = 1;
    write(window.sessionStorage, key(instanceId), s);
  }
}

export function resetShown(instanceId) {
  try {
    window.localStorage.removeItem(key(instanceId));
    if (window.sessionStorage) window.sessionStorage.removeItem(key(instanceId));
  } catch (_) {}
}

// eligible says whether message m may show now, from its schedule and
// frequency and what this browser has shown.
export function eligible(m, shown, session, now = Date.now()) {
  if (m.start_at && Date.parse(m.start_at) > now) return false;
  if (m.end_at && Date.parse(m.end_at) <= now) return false;
  const c = shown[m.id] || { n: 0, last: 0 };
  const f = m.frequency || { type: 'once' };
  switch (f.type) {
    case 'every_session':
      return !session[m.id];
    case 'limited':
      return c.n < (f.max || 1) && now - c.last >= (f.gap_hours || 0) * 36e5 && !session[m.id];
    default:
      return c.n === 0;
  }
}
