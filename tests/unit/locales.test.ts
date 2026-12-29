import { describe, expect, it } from 'vitest';
import { LOCALES, LOCALE_LABELS, intlLocale } from '../../packages/shared/src/index';

describe('locales', () => {
  it('provides a native label for every supported locale', () => {
    expect(LOCALES).toEqual(['en', 'ja', 'zh-CN', 'ko']);
    for (const locale of LOCALES) {
      expect(LOCALE_LABELS[locale].trim().length).toBeGreaterThan(0);
    }
  });

  it('maps supported locales to Intl locales', () => {
    expect(intlLocale('en')).toBe('en-US');
    expect(intlLocale('ja')).toBe('ja-JP');
    expect(intlLocale('zh-CN')).toBe('zh-CN');
    expect(intlLocale('ko')).toBe('ko-KR');
    expect(intlLocale('unknown')).toBe('en-US');
  });
});
