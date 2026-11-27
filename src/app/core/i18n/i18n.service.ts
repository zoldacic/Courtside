import { Injectable, signal } from '@angular/core';
import { en, TranslationKey } from './en';
import { sv } from './sv';
import { loadJson, saveJson } from '../storage';

export type Lang = 'en' | 'sv';
export type TParams = Record<string, string | number>;

const DICTS: Record<Lang, Record<TranslationKey, string>> = { en, sv };
const STORAGE_KEY = 'cs.lang';

function initialLang(): Lang {
  const stored = loadJson<string | null>(STORAGE_KEY, null);
  if (stored === 'sv' || stored === 'en') return stored;
  // The club is Swedish: Swedish unless the phone is explicitly set to English.
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('en') ? 'en' : 'sv';
}

@Injectable({ providedIn: 'root' })
export class I18nService {
  readonly lang = signal<Lang>(initialLang());

  setLang(l: Lang): void {
    this.lang.set(l);
    saveJson(STORAGE_KEY, l);
    if (typeof document !== 'undefined') document.documentElement.lang = l;
  }

  t(key: TranslationKey, params?: TParams): string {
    const template = DICTS[this.lang()][key] ?? en[key] ?? key;
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (_, name) =>
      name in params ? String(params[name]) : `{${name}}`);
  }

  /** "Sat 5 Dec" / "lör 5 dec." for a yyyy-mm-dd string, in local time. */
  matchDate(iso: string): string {
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    return new Date(y, m - 1, d).toLocaleDateString(this.lang() === 'sv' ? 'sv-SE' : 'en-GB',
      { weekday: 'short', day: 'numeric', month: 'short' });
  }

  /** "27 Nov" / "27 nov." in the active language. */
  date(ts: number): string {
    return new Date(ts).toLocaleDateString(this.lang() === 'sv' ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'short' });
  }
}
