import { createMasonryFlow } from 'masonry-flow/vanilla'

/** Matches the stylesheet's narrow layout (home.css, max-width: 900px). */
const narrow = matchMedia('(max-width: 900px)')

/** Items glide to their new places this fast when the page resizes. */
const motion = { transitionDuration: 320, transitionTiming: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }

/** No maximum column width: columns always fill the row, as the CSS grids they replace did. */
const FILL = 100000

/**
 * The toy grids and the posts as masonry-flow layouts. The toys keep their CSS grid's columns
 * (same tile height, so they fill row by row) but now move continuously as the page resizes;
 * posts become a waterfall, since their videos come in any aspect ratio. Until this runs, the
 * CSS grids lay them out.
 */
export function setupFlows(): void {
  for (const list of document.querySelectorAll<HTMLElement>('.toys')) {
    list.classList.add('flow')
    createMasonryFlow(list, {
      ...motion,
      // Read at every layout: the minimum tile width follows the breakpoint.
      get width() {
        return narrow.matches
          ? `104,${FILL}` as const
          : `140,${FILL}` as const
      },
      gapX: 10,
      gapY: 16,
    })
  }
  const posts = document.querySelector<HTMLElement>('.posts')
  if (posts) {
    posts.classList.add('flow')
    createMasonryFlow(posts, {
      ...motion,
      width: `220,${FILL}`,
      // Cards: one gap all round, so the space between any two is the same.
      gap: 16,
    })
  }
}
