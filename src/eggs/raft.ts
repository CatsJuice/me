/**
 * Cards dressed as log rafts for the surf egg, and undressed again, both gradually: the logs are a
 * layer of their own under the card's content (gradients and masks can't be transitioned, opacity
 * can), the card's own face (its white, its corners, its outline) fades away and back, and what
 * was on it shrinks into a photo lying on the logs.
 */

import type { Piece, Stage } from './stage'

export interface Dress {
  /** Redraws the logs for the other theme. */
  restyle: (night: boolean) => void
  /** Starts turning it back into a card; call as the egg ends, while the pieces ease home. */
  undress: (instant: boolean) => void
}

const FADE = 0.38

/** An app row turns into a small icon raft, with the same dimensions for paint and collisions. */
function raftSize(piece: Piece): { w: number, h: number, icon?: HTMLImageElement } {
  const icon = piece.el.querySelector<HTMLImageElement>('.app-row img.app-icon')
  return icon
    ? { w: 112, h: 88, icon }
    : piece.home
}

/** Capture the page layout before inserting any raft layers. */
export function measureRaft(piece: Piece) {
  const el = piece.el
  const { w, h, icon } = raftSize(piece)
  const look = getComputedStyle(el)
  const face = { 'background-color': look.backgroundColor, 'box-shadow': look.boxShadow, 'border-radius': look.borderRadius }
  const kids = [...el.children].filter((k): k is HTMLElement => k instanceof HTMLElement).map((k) => {
    const c = getComputedStyle(k)
    return {
      el: k,
      radius: c.borderRadius,
      shadow: c.boxShadow,
      background: c.backgroundColor,
    }
  })
  return { el, w, h, icon, face, kids }
}

export function dress(stage: Stage, measured: ReturnType<typeof measureRaft>, scale: number, night: boolean, delay: number, pole: number): Dress {
  const { el, w, h, icon, face, kids } = measured
  const ease = (props: string[], d: number): string => props.map(p => `${p} ${FADE}s ease ${d}s`).join(', ')
  const faceProps = Object.keys(face)
  stage.style(el, {
    // Its own layer, drawn once and moved; not redrawn as it rides and tilts every frame.
    'will-change': 'transform',
    'overflow': 'visible',
    'transition': ease(faceProps, delay),
  })

  const skin = document.createElement('div')
  skin.setAttribute('aria-hidden', 'true')
  skin.style.cssText = `position:absolute;inset:0;z-index:-1;pointer-events:none;opacity:0;transition:opacity ${FADE}s ease ${delay}s;`
  if (icon) {
    // The original link spans the whole row. Its hover demo must not open under a neighbouring raft.
    stage.disable(el)
    const badge = icon.cloneNode(false) as HTMLImageElement
    badge.className = ''
    badge.style.cssText = 'width:64px;height:64px;filter:drop-shadow(2px 3px 3px #28190599);'
    skin.style.cssText += `width:${w}px;height:${h}px;inset:50% auto auto 50%;translate:-50% -50%;display:grid;place-items:center;`
    skin.append(badge)
  }
  const paint = (dark: boolean): void => {
    for (const [prop, value] of Object.entries(raft(w, h, scale, dark, pole)))
      skin.style.setProperty(prop, value)
  }
  paint(night)
  el.prepend(skin)

  // What was on the card lies on the raft, a little smaller, so the logs show all round.
  const kidProps = icon
    ? ['opacity']
    : [
        'scale',
        'background-color',
        'rotate',
        'border-radius',
        'box-shadow',
      ]
  const tilt = `${((Math.random() - 0.5) * 4).toFixed(1)}deg`
  for (const kid of kids) {
    stage.style(kid.el, {
      overflow: 'hidden',
      transition: ease(kidProps, delay),
    })
  }

  // Next frame, so the starting look is in place and the changes animate from it.
  let undressed = false
  stage.signal.addEventListener('abort', () => {
    if (!undressed)
      skin.remove()
  }, { once: true })
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (undressed || stage.ended)
      return
    skin.style.opacity = '1'
    stage.style(el, { 'background-color': 'transparent', 'box-shadow': '0 0 0 0 transparent', 'border-radius': '0px' })
    for (const k of kids) {
      stage.style(k.el, icon
        ? { opacity: '0' }
        : {
            'scale': '0.8',
            'rotate': tilt,
            'border-radius': '6px',
            'background-color': 'var(--c-bg)',
            'box-shadow': '0 0 0 4px var(--c-bg), 2px 5px 8px 3px rgb(40 25 5 / 0.48)',
          })
    }
  }))

  return {
    restyle: paint,
    undress: (instant) => {
      undressed = true
      if (instant || stage.reduced || stage.skip.aborted || document.hidden) {
        skin.remove()
        return
      }
      skin.style.transition = `opacity ${FADE * 0.75}s ease`
      skin.style.opacity = '0'
      stage.style(el, {
        transition: ease(faceProps, 0),
        ...face,
      })
      for (const k of kids) {
        stage.style(k.el, icon
          ? {
              transition: ease(kidProps, 0),
              opacity: '1',
            }
          : {
              'transition': ease(kidProps, 0),
              'scale': '1',
              'rotate': '0deg',
              'border-radius': k.radius,
              'box-shadow': k.shadow,
              'background-color': k.background,
            })
      }
      // Gone once it has faded (the stage puts the card's own styles back after the pieces land).
      let timer: ReturnType<typeof setTimeout>
      const remove = (): void => {
        clearTimeout(timer)
        stage.skip.removeEventListener('abort', remove)
        skin.remove()
      }
      timer = setTimeout(remove, FADE * 800)
      stage.skip.addEventListener('abort', remove, { once: true })
    },
  }
}

/**
 * A log raft, as CSS for a card: round logs side by side along its length, each lit on the sun's
 * side and dark where it meets the next, bark streaking along it, rounded ends, two rope lashings.
 */
function raft(w: number, h: number, scale: number, night: boolean, pole: number): Record<string, string> {
  // Logs run along the card's longer side.
  const across = w <= h
  const span = across
    ? w
    : h
  const count = Math.max(3, Math.round(span * scale / pole))
  const log = span / count
  const end = Math.min(log * 0.55, 12)
  const c = night
    ? {
        bark: '#4a3422',
        dark: 'rgb(12 6 2 / 0.75)',
        lit: 'rgb(255 225 180 / 0.14)',
        streak: 'rgb(10 5 0 / 0.35)',
        rope: '#5c4a30',
        ropeLit: '#7a6542',
      }
    : {
        bark: '#8a5c36',
        dark: 'rgb(40 20 5 / 0.75)',
        lit: 'rgb(255 220 170 / 0.35)',
        streak: 'rgb(40 20 5 / 0.28)',
        rope: '#b49a68',
        ropeLit: '#d8c08c',
      }
  const dir = across
    ? '90deg'
    : '180deg'
  const along = across
    ? '180deg'
    : '90deg'
  // One log, round: dark seam, lit shoulder, falling into shade.
  const cyl = `linear-gradient(${dir}, ${c.dark} 0, rgb(0 0 0 / 0.2) 8%, ${c.lit} 30%, transparent 52%, rgb(30 15 0 / 0.25) 80%, ${c.dark} 100%)`
  // Bark: fine streaks across each log's width, shifted log to log by the tile rounding.
  const streaks = `repeating-linear-gradient(${dir}, transparent 0 3px, ${c.streak} 3px 4px, transparent 4px 9px, ${c.streak} 9px 9.6px, transparent 9.6px 13px)`
  // Knots and patches along the length.
  const knots = `repeating-linear-gradient(${along}, transparent 0 37px, ${c.streak} 37px 40px, transparent 40px 71px, ${c.streak} 71px 72px, transparent 72px 97px)`
  const lash = (at: number): string => `linear-gradient(${along}, transparent calc(${at}% - 6px), ${c.rope} calc(${at}% - 6px), ${c.ropeLit} ${at}%, ${c.rope} calc(${at}% + 6px), transparent calc(${at}% + 6px))`
  const tile = across
    ? `${log}px 100%`
    : `100% ${log}px`
  const cap = across
    ? `${log}px ${end * 2}px`
    : `${end * 2}px ${log}px`
  const oval = 'radial-gradient(closest-side, #000 97%, transparent 100%)'
  return {
    background: `${lash(15)}, ${lash(85)}, ${cyl} 0 0 / ${tile} round, ${streaks}, ${knots}, ${c.bark}`,
    // Rounded log ends: the middle, and a row of ovals across each end.
    mask: across
      ? `${oval} 0 0 / ${cap} round no-repeat, ${oval} 0 100% / ${cap} round no-repeat, linear-gradient(#000 0 0) 0 ${end}px / 100% calc(100% - ${end * 2}px) no-repeat`
      : `${oval} 0 0 / ${cap} no-repeat round, ${oval} 100% 0 / ${cap} no-repeat round, linear-gradient(#000 0 0) ${end}px 0 / calc(100% - ${end * 2}px) 100% no-repeat`,
  }
}
