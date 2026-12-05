import type { Locale, MessageKey } from '../data/i18n'
import { defaultLocale, htmlLang, locales, messages } from '../data/i18n'

const root = document.documentElement
const STORAGE_KEY = 'locale'

function isLocale(value: unknown): value is Locale {
  return (locales as readonly unknown[]).includes(value)
}

/** The locale in effect (set on <html> by the inline head script). */
export function locale(): Locale {
  const value = root.dataset.locale
  return isLocale(value)
    ? value
    : defaultLocale
}

export function t(key: MessageKey): string {
  return messages[locale()][key]
}

/** Sets an element's aria-label (and title, if it has one) and keeps it in step with locale switches. */
export function setLabel(el: HTMLElement, key: MessageKey): void {
  el.dataset.i18nLabel = key
  el.setAttribute('aria-label', t(key))
  if (el.hasAttribute('title'))
    el.title = t(key)
}

function saved(): Locale | undefined {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return isLocale(value)
      ? value
      : undefined
  }
  catch {
    return undefined
  }
}

/** First supported language in the system's preference list. (An inline copy runs in <head>.) */
function system(): Locale {
  for (const lang of navigator.languages ?? [navigator.language]) {
    const base = lang.toLowerCase().split('-')[0]
    if (isLocale(base))
      return base
  }
  return defaultLocale
}

/** Re-renders every [data-i18n] text and [data-i18n-label] label. (An inline copy runs before first paint.) */
function apply(next: Locale): void {
  root.dataset.locale = next
  root.lang = htmlLang[next]
  const m = messages[next]
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]'))
    el.textContent = m[el.dataset.i18n as MessageKey]
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n-label]'))
    setLabel(el, el.dataset.i18nLabel as MessageKey)
}

/** Wires the locale toggle; without a saved choice, follows system language changes. */
export function setupLocale(button: HTMLElement | null): void {
  button?.addEventListener('click', () => {
    const next = locales[(locales.indexOf(locale()) + 1) % locales.length]!
    try {
      localStorage.setItem(STORAGE_KEY, next)
    }
    catch {}
    apply(next)
  })
  window.addEventListener('languagechange', () => {
    if (!saved())
      apply(system())
  })
}
