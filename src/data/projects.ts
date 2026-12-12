/** A file name under `public/projects/`, or an absolute URL. */
type ThumbSource = string

/** Models a vibe-coded toy can credit; `icon` is an Iconify id. */
export const models = {
  claude: { name: 'Claude', icon: 'simple-icons:claude' },
  gpt: { name: 'ChatGPT', icon: 'simple-icons:openai' },
  gemini: { name: 'Gemini', icon: 'simple-icons:googlegemini' },
} satisfies Record<string, { name: string, icon: string }>

export interface Project {
  id: number
  name: string
  url: string
  kind: 'npm' | 'web' | 'pen' | 'app'
  /**
   * Screen recording, as a base name under `media/` (uploaded to R2). Expected files:
   *   <video>.avif     poster
   *   <video>.av1.mp4  AV1, preferred
   *   <video>.mp4      H.264 fallback
   * With `themedVideo: true`, each has a `.light` / `.dark` variant
   * (`<video>.light.avif`, ...). Until set, `thumb` is shown instead.
   */
  video?: string
  themedVideo?: boolean
  /** Set for vibe-coded toys: the model that wrote it, shown on the card. */
  model?: keyof typeof models
  /** Legacy static/GIF preview, required when there is no video. */
  thumb?: ThumbSource | { light: ThumbSource, dark: ThumbSource }
  github?: string
  npm?: string
  codepen?: string
  /** Show the whole thumbnail, inset from the tile edges, instead of cropping it. */
  thumbFit?: 'contain'
  /** CSS background behind the thumbnail (for transparent images). */
  background?: string
}

function contribution(dark: boolean) {
  return `https://contribution.oooo.so/_/CatsJuice?chart=3dbar&gap=0.6&scale=2&animation=wave&animation_duration=4&animation_delay=0.06&animation_amplitude=24&animation_frequency=0.1&animation_wave_center=0_3&format=svg&weeks=30&theme=native${dark ? '&dark=true' : ''}`
}

function themed(base: string, ext: string) {
  return {
    light: `${base}.light.${ext}`,
    dark: `${base}.dark.${ext}`,
  }
}

export const projects: Project[] = [
  {
    id: 2,
    name: 'iPad Cursor',
    kind: 'npm',
    url: 'https://cursor.oooo.so',
    video: 'ipad-cursor',
    thumb: themed('cursor', 'gif'),
    github: 'https://github.com/CatsJuice/ipad-cursor',
    npm: 'https://www.npmjs.com/package/ipad-cursor',
  },
  {
    id: 4,
    name: 'Masonry Flow',
    kind: 'npm',
    url: 'https://masonry.oooo.so',
    video: 'masonry-flow',
    thumb: themed('masonry', 'gif'),
    github: 'https://github.com/CatsJuice/masonry-flow',
    npm: 'https://www.npmjs.com/package/masonry-flow',
  },
  {
    id: 3,
    name: 'Dockbar',
    kind: 'npm',
    url: 'https://dock.oooo.so',
    video: 'dockbar',
    thumb: themed('dock', 'gif'),
    github: 'https://github.com/catsjuice/dockbar',
    npm: 'https://www.npmjs.com/package/dockbar',
  },
  {
    id: 5,
    name: 'Contribution Image',
    kind: 'web',
    url: 'https://contribution.oooo.so',
    video: 'ssr-contribution-wall',
    thumb: {
      light: contribution(false),
      dark: contribution(true),
    },
    github: 'https://github.com/CatsJuice/ssr-contributions-img',
  },
  {
    id: 1,
    name: 'SVG Drawing',
    kind: 'web',
    url: 'https://draw.oooo.so',
    thumb: { light: 'svg-drawing.svg', dark: 'svg-drawing.dark.svg' },
    thumbFit: 'contain',
    github: 'https://github.com/CatsJuice/svg-drawing',
  },
  {
    id: 6,
    name: 'Noise Generator',
    kind: 'web',
    url: 'https://noise.oooo.so',
    video: 'noise',
    thumb: themed('noise', 'png'),
    github: 'https://github.com/CatsJuice/noise-maker',
  },
  {
    id: 10,
    name: 'Clock Clock',
    kind: 'web',
    url: 'https://clock.oooo.so',
    video: 'clock-clock',
    thumb: themed('clock', 'gif'),
    github: 'https://github.com/CatsJuice/clock-clock-white',
  },
  {
    id: 7,
    name: 'Curve Paper',
    kind: 'pen',
    url: 'https://codepen.io/catsjuice/full/ZEwommv',
    video: 'css-curve-paper',
    thumb: themed('css-curve-paper', 'gif'),
    github: 'https://github.com/CatsJuice/css-paper-curve',
    codepen: 'https://codepen.io/catsjuice/full/ZEwommv',
  },
  {
    id: 8,
    name: 'Sticky Note',
    kind: 'pen',
    url: 'https://codepen.io/catsjuice/full/RwqzGxV',
    video: 'figma-sticker-paper',
    thumb: themed('figma-sticker', 'gif'),
    codepen: 'https://codepen.io/catsjuice/full/RwqzGxV',
  },
  {
    id: 9,
    name: 'Leopold FC750R',
    kind: 'pen',
    url: 'https://codepen.io/catsjuice/full/RwKBJgN',
    video: 'leopold-keyboard',
    thumb: themed('leopold', 'png'),
    codepen: 'https://codepen.io/catsjuice/full/RwKBJgN',
  },
  {
    id: 11,
    name: 'Text Morph',
    kind: 'pen',
    url: 'https://html.oooo.so/text-morph/index.html',
    video: 'text-morph',
    thumb: themed('text-morph', 'gif'),
    codepen: 'https://codepen.io/catsjuice/full/QwbwWqx',
  },
  {
    id: 12,
    name: 'Canvas Calendar',
    kind: 'web',
    url: 'https://canvas-calendar.oooo.so',
    video: 'canvas-calendar',
    thumb: themed('canvas-calendar', 'gif'),
    github: 'https://github.com/CatsJuice/canvas-calendar',
  },

  // Vibe coded, in display order.
  {
    id: 25,
    name: 'Covelet',
    kind: 'web',
    url: 'https://catsjuice.github.io/Covelet/',
    video: 'covelet-2',
    model: 'gpt',
    github: 'https://github.com/CatsJuice/Covelet',
  },
  {
    id: 24,
    name: '田子坊',
    kind: 'web',
    url: 'https://catsjuice.github.io/tian-zi-fang/',
    video: 'tian-zi-fang',
    model: 'gpt',
    github: 'https://github.com/CatsJuice/tian-zi-fang',
  },
  {
    id: 26,
    name: 'Nerina',
    kind: 'web',
    url: 'https://catsjuice.github.io/Nerina/',
    video: 'nerina',
    model: 'gpt',
    github: 'https://github.com/CatsJuice/Nerina',
  },
  {
    id: 13,
    name: 'Sticker Forge',
    kind: 'web',
    url: 'https://sticker.oooo.so',
    video: 'sticker-forge',
    model: 'gpt',
  },
  {
    id: 14,
    name: 'Medal Forge',
    kind: 'web',
    url: 'https://medal.oooo.so',
    video: 'medal-forge',
    model: 'gpt',
  },
  {
    id: 15,
    name: 'KeyPop',
    kind: 'app',
    url: 'https://github.com/CatsJuice/keypop',
    video: 'keypop',
    model: 'claude',
    github: 'https://github.com/CatsJuice/keypop',
  },
  {
    id: 16,
    name: 'Astro Shot',
    kind: 'web',
    url: 'https://astro.oooo.so',
    video: 'astro-shot',
    model: 'gpt',
  },
  {
    id: 17,
    name: 'Random City',
    kind: 'web',
    url: 'https://city.oooo.so',
    video: 'random-city',
    model: 'gpt',
  },
  {
    id: 18,
    name: 'Starfall Parking',
    kind: 'web',
    url: 'https://catsjuice.github.io/starfall-parking/',
    video: 'starfall-parking',
    model: 'gpt',
    github: 'https://github.com/CatsJuice/starfall-parking',
  },
  {
    id: 22,
    name: 'Car Wash',
    kind: 'web',
    url: 'https://car-wash.oooo.so',
    video: 'car-wash',
    model: 'claude',
    github: 'https://github.com/CatsJuice/car-wash',
  },
  {
    id: 19,
    name: 'Racing Pro',
    kind: 'web',
    url: 'https://racing.oooo.so',
    video: 'racing-pro',
    model: 'claude',
  },
  {
    id: 20,
    name: 'Velvet River Hold\'em',
    kind: 'web',
    url: 'https://velvet-river-holdem.vercel.app',
    video: 'velvet-river-holdem',
    model: 'gpt',
  },
  {
    id: 21,
    name: 'Terra Works',
    kind: 'web',
    url: 'https://catsjuice.github.io/TerraWorks/',
    video: 'terra-works',
    model: 'gpt',
    github: 'https://github.com/CatsJuice/TerraWorks',
  },
  {
    id: 23,
    name: 'Photo Parallax',
    kind: 'web',
    url: 'https://catsjuice.github.io/photo-parallax-demo/',
    video: 'photo-parallax',
    model: 'gpt',
    github: 'https://github.com/CatsJuice/photo-parallax-demo',
  },
]
