import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreLegacySave } from '../src/game/LegacySave.js';

function fixture() {
  const data = new Map();
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  };
  const bridge = { call: async () => ({
    encore_campaign_v1: '{"cash":80}', encore_ui_prefs_v1: '{"noFail":true}',
    encore_highscores_v1: '{}', encore_soundcheck_v1: 'done', encore_menu_sounds_v1: 'off',
    encore_bindings_v1: 'invalid',
  }) };
  return { storage, data, bridge };
}

test('new bundle imports the old profile once and leaves later progress alone', async () => {
  const { storage, data, bridge } = fixture();
  await restoreLegacySave(bridge, storage);
  assert.equal(data.get('encore_campaign_v1'), '{"cash":80}');
  assert.equal(data.get('encore_ui_prefs_v1'), '{"noFail":true}');
  assert.equal(data.get('encore_highscores_v1'), '{}');
  assert.equal(data.get('encore_menu_sounds_v1'), 'off');
  assert.equal(data.has('encore_bindings_v1'), false);
  data.set('encore_campaign_v1', '{"cash":100}');
  await restoreLegacySave({ call: () => assert.fail('retried') }, storage);
  assert.equal(data.get('encore_campaign_v1'), '{"cash":100}');
});

test('failed migration rolls back and a preexisting save is never overwritten', async () => {
  const { storage, data, bridge } = fixture();
  const save = storage.setItem;
  storage.setItem = (key,value) => {
    if (key === 'encore_ui_prefs_v1') throw new Error('quota');
    save(key, value);
  };
  await assert.rejects(restoreLegacySave(bridge, storage));
  assert.equal(data.size, 0);
  data.set('encore_campaign_v1', '{"cash":300}');
  await restoreLegacySave(bridge, storage);
  assert.equal(data.get('encore_campaign_v1'), '{"cash":300}');
  assert.equal(data.has('encore_ui_prefs_v1'), false);
});
