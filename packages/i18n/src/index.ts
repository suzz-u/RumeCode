import type { Locale } from '@rumecode/shared';
import en from '../messages/en.json';
import ja from '../messages/ja.json';
import zhCN from '../messages/zh-CN.json';
import ko from '../messages/ko.json';

export type MessageKey = keyof typeof en;
export type MessageCatalog = Record<MessageKey, string>;

const english = en as MessageCatalog;
const japanese = ja as unknown as MessageCatalog;
const chinese = { ...english, ...(zhCN as Record<string, string>) } as MessageCatalog;
const korean = { ...english, ...(ko as Record<string, string>) } as MessageCatalog;

const CATALOGS: Record<Locale, MessageCatalog> = {
  en: english,
  ja: japanese,
  'zh-CN': chinese,
  ko: korean,
};

export function getMessages(locale: Locale): MessageCatalog {
  return CATALOGS[locale] ?? english;
}

export function formatMessage(
  template: string,
  values?: Record<string, string | number>,
): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined ? match : String(value);
  });
}

export function translate(
  locale: Locale,
  key: MessageKey,
  values?: Record<string, string | number>,
): string {
  const catalog = CATALOGS[locale] ?? english;
  const template = catalog[key] ?? english[key] ?? key;
  return formatMessage(template, values);
}

export function createTranslator(
  locale: Locale,
): (key: MessageKey, values?: Record<string, string | number>) => string {
  return (key, values) => translate(locale, key, values);
}

export function hasMessage(locale: Locale, key: string): boolean {
  return typeof (CATALOGS[locale] as Record<string, string>)[key] === 'string';
}
