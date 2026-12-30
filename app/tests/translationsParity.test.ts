import test from 'node:test';
import assert from 'node:assert/strict';
import {TRANSLATIONS} from '../src/i18n/translations.ts';

test('translations_he_and_en_have_exact_key_parity_and_non_empty_strings', () => {
  const heKeys = Object.keys(TRANSLATIONS.he).sort();
  const enKeys = Object.keys(TRANSLATIONS.en).sort();

  assert.deepEqual(heKeys, enKeys, 'Hebrew and English translation dictionaries must have identical keys');

  for (const key of enKeys) {
    const k = key as keyof typeof TRANSLATIONS.en;
    assert.ok(TRANSLATIONS.he[k].trim().length > 0, `Missing Hebrew value for ${key}`);
    assert.ok(TRANSLATIONS.en[k].trim().length > 0, `Missing English value for ${key}`);
  }
});
