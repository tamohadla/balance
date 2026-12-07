// The location of the session is the persistence preference. Never let a stale
// balance.auth.persistence flag move or delete another tab's refreshed session.
export function createSessionStorage(local, tab, key, temporary = tab.getItem(key) !== null) {
  if (!temporary) return { storage: local, storageKey: key };

  // Supabase also uses storageKey for BroadcastChannel and refresh locks.
  // Keep those private to this tab, but read existing tab tokens in place.
  const idKey = 'balance.auth.tabId';
  let id = tab.getItem(idKey);
  if (!id) {
    id = crypto.randomUUID();
    tab.setItem(idKey, id);
  }
  const storageKey = key + '-tab-' + id;
  const original = (name) => name.replace(storageKey, key);
  return {
    storageKey,
    storage: {
      getItem: (name) => tab.getItem(original(name)),
      setItem: (name, value) => tab.setItem(original(name), value),
      removeItem: (name) => tab.removeItem(original(name)),
    },
  };
}

// Bounded device-only diagnostics. Never record URLs, SDK messages or user data.
export function recordAuthEvent(reason) {
  if (
    ![
      'signin',
      'expired',
      'access',
      'unavailable',
      'signed-out',
      'logout',
      'storage',
      'refresh-rejected',
    ].includes(reason)
  )
    return;
  try {
    const key = 'balance.auth.events';
    const events = JSON.parse(localStorage.getItem(key) || '[]').slice(-9);
    events.push({ at: new Date().toISOString(), reason });
    localStorage.setItem(key, JSON.stringify(events));
  } catch {
    // Diagnostics must never block sign-in or sign-out.
  }
}
