import { languages } from '../app.constants';

declare global {
  interface Window {
    OpCatLanguage?: {
      codes: readonly string[];
      normalize(value: string | null): string;
      preferred(legacy?: string): string;
      save(value: string): string;
    };
  }
}

// The full upstream language list is only needed to recognize old bookmarks.
export const opcatLocales = ['zh', 'en', 'fr', 'ru', 'es', 'ar', 'ja', 'ko'];
export const opcatLanguages = opcatLocales.map(code => languages.find(lang => lang.code === code));

export function selectExplorerLocale(): boolean {
  const settings = window.OpCatLanguage;
  const url = new URL(location.href);
  const prefix = url.pathname.split('/')[1];
  const region = /^(?:zh-(?:TW|CN|HK|Hant|Hans)|en-US|pt-BR)$/i.test(prefix);
  const localizedPath = region || languages.some(lang => lang.code === prefix);
  const explicit = settings?.normalize(url.searchParams.get('lang'));
  if (opcatLocales.includes(prefix) && prefix !== 'en' && !explicit) { return false; }
  const desired = explicit || (localizedPath && settings?.normalize(prefix)) || settings?.preferred() || 'en';
  const code = desired === 'zh-TW' ? 'zh' : desired;
  if (!opcatLocales.includes(code) || (prefix !== 'en' && code === (localizedPath ? prefix : 'en'))) { return false; }
  const tail = localizedPath ? url.pathname.slice(prefix.length + 1) : url.pathname;
  url.pathname = (code === 'en' ? '' : '/' + code) + '/' + tail.replace(/^\/+/, '');
  if (code === 'en' && localizedPath) { url.searchParams.set('lang', 'en'); }
  location.replace(url.href);
  return true;
}
