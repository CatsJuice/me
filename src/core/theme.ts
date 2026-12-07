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

/** The page's theme hook, kept for `forceTheme`. */
let changed = (): void => {}
/** The theme classes html had before `forceTheme` took over, while it holds. */
let forced: Theme[] | null = null

/**
 * Puts the page in `theme` for a while without saving it (an easter egg that only reads in the
 * dark); `null` gives back what was there. A toggle in between is the reader's choice and stands.
 */
export function forceTheme(theme: Theme | null): void {
  if (theme) {
    forced ??= (['light', 'dark'] as const).filter(t => root.classList.contains(t))
    if (root.classList.contains(theme) && !root.classList.contains(theme === 'dark'
      ? 'light'
      : 'dark')) {
      return
    }
    root.classList.remove('light', 'dark')
    root.classList.add(theme)
  }
  else {
    if (!forced)
      return
    root.classList.remove('light', 'dark')
    root.classList.add(...forced)
    forced = null
  }
  applyThemedSources()
  changed()
}

/** Wires the toggle button; `onChange` fires on manual toggles and system changes. */
export function setupTheme(button: HTMLElement | null, onChange: () => void): void {
  changed = onChange
  button?.addEventListener('click', () => {
    forced = null
    const next: Theme = isDark()
      ? 'light'
      : 'dark'
    const box = button.getBoundingClientRect()
    const apply = (): void => {
      root.classList.remove('light', 'dark')
      root.classList.add(next)
      try {
        localStorage.setItem(STORAGE_KEY, next)
      }
      catch {}
      applyThemedSources()
      onChange()
    }
    // While an easter egg is playing, switch at once: the egg redraws itself in the new theme, and
    // a page-wide transition over its moving canvases would only stutter.
    if (root.classList.contains('egg-on'))
      apply()
    // Otherwise the new theme spreads out from the button.
    else
      reveal({ x: box.left + box.width / 2, y: box.top + box.height / 2 }, apply)
  })
  media.dark.addEventListener('change', onChange)
  if (button)
    prepareReveal()
}
