import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SETTINGS_STORAGE_KEY,
  loadPersistedSettings,
  readPersistedLocale,
  savePersistedSettings,
} from '../src/config/settingsStore.ts';
import {
  DEFAULT_SCREEN_ID,
  SCREEN_IDS,
  UI_STATE_STORAGE_KEY,
  loadPersistedUiState,
  resolveInitialUiState,
  savePersistedUiState,
} from '../src/config/uiStateStore.ts';

function withMockStorage(run: (store: Map<string, string>) => void): void {
  const store = new Map<string, string>();
  const anyGlobal = globalThis as unknown as {window?: unknown};
  const previousWindow = anyGlobal.window;
  anyGlobal.window = {
    localStorage: {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    },
  };
  try {
    run(store);
  } finally {
    if (previousWindow === undefined) delete anyGlobal.window;
    else anyGlobal.window = previousWindow;
  }
}

test('ui_state_language_preserved_on_reload_after_choosing_english', () => {
  withMockStorage((store) => {
    const settings = loadPersistedSettings();
    settings.locale = 'en';
    savePersistedSettings(settings);
    savePersistedUiState({activeScreen: 'overview', locale: 'en'});

    // Simulated reload: fresh reads from persisted storage only
    const reloadedSettings = loadPersistedSettings();
    assert.equal(reloadedSettings.locale, 'en');
    assert.equal(readPersistedLocale(), 'en');

    const resolved = resolveInitialUiState(
      readPersistedLocale(),
      loadPersistedUiState(),
      reloadedSettings.locale
    );
    assert.equal(resolved.locale, 'en');
    assert.ok(store.has(SETTINGS_STORAGE_KEY));
    assert.ok(store.has(UI_STATE_STORAGE_KEY));
  });
});

test('ui_state_route_preserved_on_reload_and_invalid_route_falls_back_home', () => {
  withMockStorage((store) => {
    for (const screen of SCREEN_IDS) {
      savePersistedUiState({activeScreen: screen, locale: 'en'});
      const loaded = loadPersistedUiState();
      const resolved = resolveInitialUiState('en', loaded, 'en');
      assert.equal(resolved.activeScreen, screen);
      assert.equal(resolved.locale, 'en');
    }

    store.set(UI_STATE_STORAGE_KEY, JSON.stringify({activeScreen: 'not-a-screen', locale: 'en'}));
    const invalid = resolveInitialUiState(null, loadPersistedUiState(), 'he');
    assert.equal(invalid.activeScreen, DEFAULT_SCREEN_ID);
    assert.equal(invalid.locale, 'en');

    store.set(UI_STATE_STORAGE_KEY, '{broken');
    assert.equal(loadPersistedUiState().activeScreen, DEFAULT_SCREEN_ID);
  });
});

test('ui_state_english_ui_snapshot_respected_when_settings_missing', () => {
  withMockStorage((store) => {
    store.set(UI_STATE_STORAGE_KEY, JSON.stringify({activeScreen: 'tokens', locale: 'en'}));
    // settings missing -> loadPersistedSettings falls back to Hebrew default
    const settings = loadPersistedSettings();
    assert.equal(settings.locale, 'he');
    // but explicit locale is null, so persisted UI snapshot English is honored
    const resolved = resolveInitialUiState(readPersistedLocale(), loadPersistedUiState(), settings.locale);
    assert.equal(resolved.locale, 'en');
    assert.equal(resolved.activeScreen, 'tokens');
  });
});

test('ui_state_snapshot_refresh_does_not_reset_screen_or_language', () => {
  withMockStorage((store) => {
    const settings = loadPersistedSettings();
    settings.locale = 'en';
    savePersistedSettings(settings);
    savePersistedUiState({activeScreen: 'queue', locale: 'en'});

    // A data refresh re-reads/re-saves settings and UI snapshot but never defaults them.
    for (let refresh = 0; refresh < 3; refresh += 1) {
      const nextSettings = loadPersistedSettings();
      const ui = loadPersistedUiState();
      const resolved = resolveInitialUiState(readPersistedLocale(), ui, nextSettings.locale);
      assert.equal(resolved.locale, 'en');
      assert.equal(resolved.activeScreen, 'queue');
      savePersistedSettings(nextSettings);
      savePersistedUiState({activeScreen: resolved.activeScreen, locale: resolved.locale});
    }

    const afterRefresh = resolveInitialUiState(
      readPersistedLocale(),
      loadPersistedUiState(),
      'he'
    );
    assert.equal(afterRefresh.locale, 'en');
    assert.equal(afterRefresh.activeScreen, 'queue');
    assert.ok(store.has(UI_STATE_STORAGE_KEY));
  });
});

test('ui_state_app_wires_persisted_screen_and_locale_and_keeps_them_on_data_refresh', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('loadPersistedUiState'), 'App must load persisted screen on boot');
  assert.ok(appSrc.includes('savePersistedUiState'), 'App must persist activeScreen changes');
  assert.ok(appSrc.includes('resolveInitialUiState'), 'App must resolve persisted locale/screen');
  const loadSnapshotBlock = appSrc.slice(
    appSrc.indexOf('const loadSnapshot = useCallback'),
    appSrc.indexOf('useEffect(() => {\n    if (simulateLive)')
  );
  assert.ok(loadSnapshotBlock.length > 0);
  assert.equal(loadSnapshotBlock.includes('setActiveScreen'), false, 'data refresh must not reset screen');
  assert.equal(loadSnapshotBlock.includes('setSettings'), false, 'data refresh must not reset locale');
});
