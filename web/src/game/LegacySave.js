// Import only into an empty profile before the game reads its settings.
// Existing players can run the previous app without either version syncing
// back over the other. The native library lives outside WebKit.
export async function restoreLegacySave(bridge, storage) {
  const marker = 'encore_migrated_v1';
  if (storage.getItem(marker)) return;
  const values = await bridge.call('legacySave');
  const entries = Object.entries(values || {});
  if (entries.some(([key]) => storage.getItem(key) != null) ||
      storage.getItem('encore_campaign_v1') != null || storage.getItem('encore_highscores_v2') != null) {
    storage.setItem(marker, 'existing');
    return;
  }
  const inserted = [];
  try {
    for (const [key, value] of entries) {
      if (key !== 'encore_soundcheck_v1' && key !== 'encore_menu_sounds_v1') {
        let parsed;
        try { parsed = JSON.parse(value); } catch { continue; }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      }
      storage.setItem(key, value);
      inserted.push(key);
    }
    storage.setItem(marker, 'done');
  } catch (error) {
    for (const key of inserted) storage.removeItem(key);
    throw error;
  }
}
