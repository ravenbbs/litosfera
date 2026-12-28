export type Lang = 'es' | 'en';
const listeners: (() => void)[] = [];
const read = () => { try { return localStorage.getItem('litosfera:lang') as Lang | null; } catch { return null; } };

export let lang: Lang = read() ?? (navigator.language.startsWith('es') ? 'es' : 'en');
document.documentElement.lang = lang;
export const tr = (es: string, en: string) => (lang === 'es' ? es : en);
export const num = (x: number, digits = 0) => x.toLocaleString(lang === 'es' ? 'es-MX' : 'en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const day = (d: Date) => d.toLocaleDateString(lang === 'es' ? 'es-MX' : 'en-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const onLang = (f: () => void) => { listeners.push(f); };
export function toggleLang(): void {
  lang = lang === 'es' ? 'en' : 'es';
  document.documentElement.lang = lang;
  try { localStorage.setItem('litosfera:lang', lang); } catch { /* sin memoria */ }
  listeners.forEach((f) => f());
}
