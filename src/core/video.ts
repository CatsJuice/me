/** Prefer AV1 where it decodes (Safari only reports it with hardware support); else H.264. */
const AV1 = 'video/mp4; codecs="av01.0.05M.08"'

let extension: string | undefined

/** `.av1.mp4` or `.mp4`, whichever this browser should load. */
export function videoExtension(): string {
  extension ??= document.createElement('video').canPlayType(AV1)
    ? '.av1.mp4'
    : '.mp4'
  return extension
}
