import type { MessageKey } from '../data/i18n'
import type { Stage } from './stage'

/**
 * An easter egg: a page-wide effect that plays with the page's own elements.
 *
 * `start` gets a fresh {@link Stage}: it lends out the page's elements as movable pieces and
 * hands out canvases, frame callbacks and listeners. Everything taken from the stage is put
 * back by the stage when the egg ends, so an egg only cleans up what it made itself, if
 * anything, in the function it may return.
 */
export interface Egg {
  id: string
  /** What the hint at the bottom says while it plays; the general one if not given. */
  hint?: MessageKey
  start: (stage: Stage) => void | (() => void) | Promise<void | (() => void)>
}

/** A registry entry: the egg's code (and its dependencies) load only when it is picked. */
export interface EggEntry {
  id: string
  load: () => Promise<{ default: Egg }>
}
