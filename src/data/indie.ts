export interface App {
  name: string
  platform: string
  url?: string
  /** App icon at public/icons/<name>.webp. */
  icon?: string
  /** A live demo the row opens into on hover (src/indie.ts). */
  demo?: 'screencam' | 'medalsmith' | 'hanmo'
}

export const apps: App[] = [
  {
    name: 'ScreenCam',
    platform: 'macOS · iOS',
    url: 'https://thescreen.cam',
    icon: 'screencam',
    demo: 'screencam',
  },
  {
    name: 'Medalsmith',
    platform: 'macOS · iOS · Android',
    url: 'https://medalsmith.app',
    icon: 'medalsmith',
    demo: 'medalsmith',
  },
  {
    name: 'Hanmo',
    platform: 'iOS · iPadOS · Web',
    url: 'https://hanmo.oooo.so',
    icon: 'hanmo',
    demo: 'hanmo',
  },
]
