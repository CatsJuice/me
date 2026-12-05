export const site = {
  name: 'CatsJuice',
  title: 'CatsJuice',
  description: 'Profile of CatsJuice',
  tagline: 'A Node.js fullstack developer',
  url: 'https://oooo.so',
  /**
   * Origin serving `media/` in production (R2 bucket `oooo-media`, object keys
   * mirror the local `media/` folder). The dev server serves the local copy.
   */
  media: 'https://media.oooo.so',
  /** X handle, for post links. */
  x: 'cats_juice',
}

export interface Social {
  name: string
  href: string
  /** Iconify `mdi` icon name, rendered as inline SVG at build time. */
  icon?: string
  /** Plain text glyph used when there is no icon. */
  text?: string
}

export const socials: Social[] = [
  { name: 'GitHub', href: 'https://github.com/CatsJuice', icon: 'github' },
  { name: 'CodePen', href: 'https://codepen.io/catsjuice', icon: 'codepen' },
  { name: 'X', href: `https://x.com/${site.x}`, text: '𝕏' },
]
