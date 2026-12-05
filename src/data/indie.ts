export interface App {
  name: string
  platform: string
  url?: string
  /** App icon at public/icons/<name>.webp. */
  icon?: string
}

export const apps: App[] = [
  {
    name: 'ScreenCam',
    platform: 'macOS · iOS',
    url: 'https://thescreen.cam',
    icon: 'screencam',
  },
  {
    name: 'Medalsmith',
    platform: 'macOS · iOS · Android',
    url: 'https://medalsmith.app',
    icon: 'medalsmith',
  },
  {
    name: 'Hanmo',
    platform: 'iOS · iPadOS · Web',
    url: 'https://hanmo.oooo.so',
    icon: 'hanmo',
  },
]
