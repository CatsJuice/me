export type TierName = 'low' | 'medium' | 'high'

export interface Tier {
  name: TierName
  /** Cap on devicePixelRatio for the GL canvas. */
  maxDpr: number
}

const TIERS: Record<TierName, Tier> = {
  low: { name: 'low', maxDpr: 1 },
  medium: { name: 'medium', maxDpr: 1.5 },
  high: { name: 'high', maxDpr: 2 },
}

/** A cheap static guess from hardware hints. */
export function detectTier(): Tier {
  const nav = navigator as Navigator & { deviceMemory?: number }
  const cores = nav.hardwareConcurrency || 4
  const memory = nav.deviceMemory ?? 8
  if (cores <= 4 || memory <= 2)
    return TIERS.low
  if (matchMedia('(pointer: coarse)').matches)
    return TIERS.medium
  return TIERS.high
}
