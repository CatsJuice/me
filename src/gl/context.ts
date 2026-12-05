/**
 * The canvas is a transparent overlay that only paints inside tracked boxes.
 * No depth/stencil/MSAA: every attribute we skip is memory the driver doesn't spend.
 */
export function createContext(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  return canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  })
}
