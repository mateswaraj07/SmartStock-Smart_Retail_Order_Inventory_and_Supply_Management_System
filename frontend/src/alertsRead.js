// "Mark as read" for alerts.
// Alerts are built from live data (there is no notification table), so the list of alerts the user has already read is kept in the
// browser (localStorage), separately for each user. Every alert has a key; when the situation changes the key changes and the alert is unread again.
const storeKey = (u) => `readAlerts:${u.role}:${u.id}`;

export function getRead(u) {
  try { return new Set(JSON.parse(localStorage.getItem(storeKey(u)) || "[]")); } catch { return new Set(); }
}
export function markRead(u, keys) {
  const s = getRead(u);
  keys.forEach((k) => s.add(k));
  localStorage.setItem(storeKey(u), JSON.stringify([...s].slice(-500)));
  window.dispatchEvent(new Event("alerts-read"));        // tells the menu bell to recount
}
export function markUnread(u, key) {
  const s = getRead(u);
  s.delete(key);
  localStorage.setItem(storeKey(u), JSON.stringify([...s]));
  window.dispatchEvent(new Event("alerts-read"));
}
