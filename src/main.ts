import { debug } from './core/debug'
import { setupLocale } from './core/i18n'
import { startLoop } from './core/loop'
import { media } from './core/media'
import { createScroll } from './core/scroll'
import { setupTheme } from './core/theme'
import { setupEggs } from './eggs'
import { setupFlows } from './flow'
import { setupIndie } from './indie'
import { setupPosts } from './posts'
import { setupPreviews } from './previews'
import { setupSide } from './side'
import { setupViewer } from './viewer'

const reduced = media.reducedMotion.matches

const { lenis } = createScroll(!reduced)
startLoop()

const previews = setupPreviews({ autoplay: !reduced })
setupFlows()
setupSide()
const indie = setupIndie()
const posts = setupPosts({ lenis })
setupViewer({ lenis })
setupEggs(document.querySelector('#egg'), {
  lenis,
  focusPreviews: previews.focusOnly,
  cover(on, tile) {
    previews.cover(on, tile)
    posts.cover(on, tile)
    if (!tile)
      indie.cover(on)
  },
})
setupLocale(document.querySelector('#locale'))
setupTheme(document.querySelector('#theme'), () => {
  previews.syncTheme()
  posts.syncTheme()
  indie.syncTheme()
})

if (debug)
  void import('./debug-panel').then(m => m.mountDebugPanel())

// Offline support and faster repeat visits; see public/sw.js. Off in dev so HMR isn't intercepted.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}
