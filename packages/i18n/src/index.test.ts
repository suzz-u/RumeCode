import { describe, expect, it } from 'vitest';
import { getMessages, hasMessage, translate, type MessageKey } from './index';

describe('i18n catalogs', () => {
  const locales = ['en', 'ja', 'zh-CN', 'ko'] as const;

  it('has the same keys in every locale', () => {
    const english = Object.keys(getMessages('en')).sort();
    for (const locale of locales) {
      expect(Object.keys(getMessages(locale)).sort(), locale).toEqual(english);
    }
  });

  it('has non-empty strings for every key', () => {
    for (const locale of locales) {
      for (const [key, value] of Object.entries(getMessages(locale))) {
        expect(typeof value, `${locale}:${key}`).toBe('string');
        expect(value.trim().length, `${locale}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('preserves placeholders in every translation', () => {
    const english = getMessages('en');
    const placeholder = /\{(\w+)\}/g;
    for (const locale of locales) {
      const catalog = getMessages(locale);
      for (const key of Object.keys(english) as MessageKey[]) {
        const expected = [...english[key].matchAll(placeholder)]
          .map((match) => match[1])
          .sort();
        const actual = [...catalog[key].matchAll(placeholder)]
          .map((match) => match[1])
          .sort();
        expect(actual, `${locale}:${key}`).toEqual(expected);
      }
    }
  });

  it('translates known keys and reports missing keys', () => {
    expect(translate('en', 'app.name')).toBe('RumeCode');
    expect(translate('ja', 'app.name')).toBe('RumeCode');
    expect(hasMessage('en', 'app.name')).toBe(true);
    expect(hasMessage('ja', 'app.name')).toBe(true);
    expect(hasMessage('zh-CN', 'common.cancel')).toBe(true);
    expect(hasMessage('ko', 'common.cancel')).toBe(true);
    expect(hasMessage('en', 'does.not.exist')).toBe(false);
  });
});
