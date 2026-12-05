/** A live demo inside an Indie card (src/indie.ts). */
export interface Demo {
  /** Starts (from the top of the tour) or resumes drawing. */
  play: (restart: boolean) => void
  pause: () => void
  syncTheme: () => void
  /** Sizes, warms and draws one still frame while the card is shut, so opening it has no setup to do. */
  prime: () => void
}
