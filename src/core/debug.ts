/** Debug mode: `?debug=true` in the URL. Turns on the tuning panel (src/debug-panel.ts). */
export const debug = new URLSearchParams(location.search).get('debug') === 'true'
