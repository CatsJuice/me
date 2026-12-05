import { media } from './media'
import { prepareReveal, reveal } from './reveal'

type Theme = 'light' | 'dark'
const root = document.documentElement
const STORAGE_KEY = 'theme'

/** Explicit choice (html.light / html.dark, set by the inline head script) wins over the system. */
export function isDark(): boolean {
  if (root.classList.contains('dark'))
    return true
  if (root.classList.contains('light'))
    return false
  return media.dark.matches
}

/**
 * Point themed <picture> sources at the effective theme. Without an explicit
 * choice they keep following the system via their media query.
 * (An inline copy runs right after the toy list, before first layout.)
 */
export function applyThemedSources(): void {
  const media = root.classList.contains('dark')
    ? 'all'
    : root.classList.contains('light')
      ? 'not all'
      : '(prefers-color-scheme: dark)'
  for (const source of document.querySelectorAll<HTMLSourceElement>('source[data-theme]'))
    source.media = media
}

/** Wires the toggle button; `onChange` fires on manual toggles and system changes. */
export function setupTheme(button: HTMLElement | null, onChange: () => void): void {
  button?.addEventListener('click', () => {
    const next: Theme = isDark()
      ? 'light'
      : 'dark'
    const box = button.getBoundingClientRect()
    // The new theme spreads out from the button.
    reveal({ x: box.left + box.width / 2, y: box.top + box.height / 2 }, () => {
      root.classList.remove('light', 'dark')
      root.classList.add(next)
      try {
        localStorage.setItem(STORAGE_KEY, next)
      }
      catch {}
      applyThemedSources()
      onChange()
    })
  })
  media.dark.addEventListener('change', onChange)
  if (button)
    prepareReveal()
}
