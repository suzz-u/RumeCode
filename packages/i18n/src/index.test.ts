import { describe, expect, it } from 'vitest';
import { getMessages, hasMessage, translate, type MessageKey } from './index';

describe('i18n catalogs', () => {
  it('has the same keys in English and Japanese', () => {
    const english = Object.keys(getMessages('en')).sort();
    const japanese = Object.keys(getMessages('ja')).sort();
    expect(japanese).toEqual(english);
  });

  it('has non-empty strings for every key', () => {
    for (const locale of ['en', 'ja'] as const) {
      for (const [key, value] of Object.entries(getMessages(locale))) {
        expect(typeof value, `${locale}:${key}`).toBe('string');
        expect(value.trim().length, `${locale}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('preserves placeholders in Japanese translations', () => {
    const english = getMessages('en');
    const japanese = getMessages('ja');
    const placeholder = /\{(\w+)\}/g;
    for (const key of Object.keys(english) as MessageKey[]) {
      const expected = [...english[key].matchAll(placeholder)]
        .map((match) => match[1])
        .sort();
      const actual = [...japanese[key].matchAll(placeholder)]
        .map((match) => match[1])
        .sort();
      expect(actual, key).toEqual(expected);
    }
  });

  it('translates known keys and reports missing keys', () => {
    expect(translate('en', 'app.name')).toBe('RumeCode');
    expect(translate('ja', 'app.name')).toBe('RumeCode');
    expect(hasMessage('en', 'app.name')).toBe(true);
    expect(hasMessage('ja', 'app.name')).toBe(true);
    expect(hasMessage('en', 'does.not.exist')).toBe(false);
  });
});
