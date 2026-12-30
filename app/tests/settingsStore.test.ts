import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PALETTE_PRESETS,
  computeContrastRatio,
  computeGlassSurfaceContrast,
  createDefaultSettings,
  exportFullSettingsJson,
  exportPaletteJson,
  loadPersistedSettings,
  parseImportedPaletteJson,
  parseImportedSettingsJson,
  readableTextOnColor,
} from '../src/config/settingsStore.ts';

test('settings_store_contrast_checker_flags_low_contrast_body_text', () => {
  const defaults = createDefaultSettings();

  // Default Indigo light & dark palettes exceed WCAG AA 4.5:1
  assert.ok(computeGlassSurfaceContrast(defaults.colors.light.bodyTextHex, 'light') >= 4.5);
  assert.ok(computeGlassSurfaceContrast(defaults.colors.dark.bodyTextHex, 'dark') >= 4.5);

  // Low contrast text on light glass (#94A3B8 on #F8FAFF) triggers < 4.5 warning
  assert.ok(computeGlassSurfaceContrast('#94A3B8', 'light') < 4.5);
  // Dark gray on dark glass (#334155 on #121636) triggers < 4.5 warning
  assert.ok(computeGlassSurfaceContrast('#334155', 'dark') < 4.5);
});

test('settings_store_readable_preview_badge_text_passes_wcag_aa_for_all_palette_presets', () => {
  for (const [preset, modes] of Object.entries(PALETTE_PRESETS)) {
    for (const [mode, palette] of Object.entries(modes)) {
      const text = readableTextOnColor(palette.accentHex);
      const ratio = computeContrastRatio(text, palette.accentHex);
      assert.ok(
        ratio >= 4.5,
        `${preset}.${mode} badge ${text} on ${palette.accentHex} contrast ${ratio} is below 4.5`
      );
    }
  }
});

test('settings_store_palette_and_settings_json_roundtrip_and_reset', () => {
  const defaults = createDefaultSettings();
  const modified = createDefaultSettings();
  modified.locale = 'en';
  modified.theme = 'dark';
  modified.colors = {
    presetId: 'ocean',
    light: {...PALETTE_PRESETS.ocean.light},
    dark: {...PALETTE_PRESETS.ocean.dark},
  };
  modified.fonts = {
    hebrewFont: 'Rubik',
    latinFont: 'IBM Plex Sans',
    headingFont: 'Plus Jakarta Sans',
    scale: 1.08,
    tabularNumbers: false,
  };
  modified.collector.projectAllowlist = ['demo-crm', 'demo-infra'];

  const paletteJson = exportPaletteJson(modified.colors);
  const parsedPalette = parseImportedPaletteJson(paletteJson, defaults.colors);
  assert.equal(parsedPalette.ok, true);
  if (parsedPalette.ok) {
    assert.equal(parsedPalette.colors.presetId, 'ocean');
    assert.equal(parsedPalette.colors.dark.accentHex, PALETTE_PRESETS.ocean.dark.accentHex);
  }

  const fullJson = exportFullSettingsJson(modified);
  assert.equal(fullJson.includes('token'), false, 'Exported settings JSON must never contain secrets');
  const parsedFull = parseImportedSettingsJson(fullJson, defaults);
  assert.equal(parsedFull.ok, true);
  if (parsedFull.ok) {
    assert.equal(parsedFull.settings.locale, 'en');
    assert.equal(parsedFull.settings.fonts.hebrewFont, 'Rubik');
    assert.equal(parsedFull.settings.fonts.tabularNumbers, false);
    assert.deepEqual(parsedFull.settings.collector.projectAllowlist, ['demo-crm', 'demo-infra']);
  }

  // Bad JSON safely rejected
  assert.equal(parseImportedPaletteJson('{broken', defaults.colors).ok, false);
  assert.equal(parseImportedSettingsJson('{"foo": 1}', defaults).ok, false);
});

test('settings_store_persisted_settings_without_locale_default_to_hebrew', () => {
  const anyGlobal = globalThis as unknown as {window?: unknown};
  const previousWindow = anyGlobal.window;
  anyGlobal.window = {
    localStorage: {
      getItem: () => JSON.stringify({theme: 'light'}),
      setItem: () => {},
    },
  };
  try {
    const loaded = loadPersistedSettings();
    assert.equal(loaded.locale, 'he');
    assert.equal(createDefaultSettings().locale, 'he');
  } finally {
    if (previousWindow === undefined) delete anyGlobal.window;
    else anyGlobal.window = previousWindow;
  }
});
