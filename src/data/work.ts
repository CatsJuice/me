export interface Job {
  company: string
  url?: string
  role?: string
  /** e.g. '2023' */
  start: string
  /** Omit for current. */
  end?: string
  projects: {
    name: string
    url?: string
    /** Favicon at public/icons/<name>.webp. */
    icon?: string
  }[]
}

/** Newest first. */
export const work: Job[] = [
  {
    company: 'AFK',
    url: 'https://afk.surf',
    start: '2025',
    projects: [
      { name: 'Bridge', url: 'https://bridge.surf', icon: 'bridge' },
      { name: 'Comma', url: 'https://comma.surf', icon: 'comma' },
    ],
  },
  {
    company: 'ToEverything',
    url: 'https://affine.pro',
    start: '2023',
    end: '2025',
    projects: [
      { name: 'AFFiNE', url: 'https://affine.pro', icon: 'affine' },
    ],
  },
]
