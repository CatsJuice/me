import type { Point } from '../paint'
import type { Stage } from '../stage'
import type { View } from './render'
import type { Finish, Sticker } from './stock'
import { locale } from '../../core/i18n'
import { finishes, PAGE } from './stock'
import './workshop.css'

const paths = {
  rotate: 'M20.5 11a8.5 8.5 0 1 1-3-5.55L20 8M20 2v6h-6',
  heart: 'M20.5 5.5C18 3 14.2 3.5 12 6.7 9.8 3.5 6 3 3.5 5.5-.3 9.4 2.7 15 12 21c9.3-6 12.3-11.6 8.5-15.5Z',
  reset: 'M3 3h7v8H3zM14 3h7v4h-7zM14 11h7v10h-7zM3 15h7v6H3z',
  export: 'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  album: 'M12 6C8 4 5 4 2 5v14c3-1 6-1 10 1 4-2 7-2 10-1V5c-3-1-6-1-10 1ZM12 6v14',
  previous: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
}
function icon(key: keyof typeof paths) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`
}

export type Action = Finish | 'heart' | 'rotate' | 'reset' | 'export' | 'album' | 'next' | 'previous' | 'pick'
export const zh = () => locale() === 'zh'
const labels = {
  paper: ['Paper', '普通纸'],
  clear: ['Clear vinyl', '透明膜'],
  metal: ['Embossed metal', '金属压印'],
  holo: ['Holographic', '镭射'],
  heart: ['Favorite', '收藏'],
  rotate: ['Rotate 15°', '旋转 15°'],
  reset: ['Reset layout', '还原排版'],
  export: ['Export this layout as a poster', '将当前排版导出为海报'],
  album: ['Favorites', '我的收藏'],
  previous: ['Previous page', '上一页'],
  next: ['Next page', '下一页'],
  pick: ['Select next sticker', '选择下一枚贴纸'],
}
function label(id: Action) {
  return labels[id][zh()
    ? 1
    : 0]!
}

export function workshop(stage: Stage, act: (action: Action) => void) {
  const root = document.createElement('div')
  root.className = 'sf-workshop'
  function control(id: Action, contents: string) {
    return `<button type="button" class="sf-${id}" data-action="${id}">${contents}</button>`
  }
  root.innerHTML = `
    <div class="sf-brand">
      <svg viewBox="0 0 34 34" aria-hidden="true"><path fill="#ffc549" d="M31 17a14 14 0 1 0-14 14Z"/><path fill="white" d="M17 31a14 14 0 0 1 14-14Z"/>
        <path stroke="#192344" stroke-width="2.4" stroke-linecap="round" d="M10 13v1m7-2v1m-6 6q3 2 5-.4" fill="none"/></svg>
      Sticker Forge <span>×</span> <b>oooo.so</b>
    </div>
    ${control('album', '')}
    <div class="sf-dock" role="group">
      <div class="sf-pages">
        ${control('previous', icon('previous'))}
        <output aria-live="polite"></output>
        ${control('next', icon('next'))}
      </div>
      ${control('pick', '<strong></strong><small></small>')}
      <div class="sf-finishes">${finishes.map(f => control(f, '<i></i>')).join('')}</div>
      <span></span>
      ${control('rotate', icon('rotate'))}
      ${control('heart', icon('heart'))}
      ${control('reset', icon('reset'))}
      ${control('export', `${icon('export')}<b></b>`)}
    </div>
    <div class="sf-status" role="status"></div>`
  document.body.append(root)
  const get = (name: string) => root.querySelector<HTMLElement>(`.sf-${name}`)!
  const { signal } = stage
  const status = get('status')
  let timeout = 0
  function note(message: string) {
    status.textContent = message
    clearTimeout(timeout)
    timeout = window.setTimeout(() => {
      status.textContent = ''
    }, 2000)
  }
  signal.addEventListener('abort', () => {
    clearTimeout(timeout)
    for (const animation of root.getAnimations({ subtree: true }))
      animation.cancel()
    root.remove()
  }, { once: true })
  const album = get('album')
  const pages = get('pages')
  root.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest('button')
    if (button)
      act(button.dataset.action as Action)
  }, { signal })

  function update(selected: Sticker | undefined, count: number, index: number, total: number, favorites: boolean, single: boolean, view: View) {
    const right = view.x + (!single
      ? 2
      : 1) * PAGE * view.scale
    album.style.left = `${right + 3}px`
    album.style.top = `${view.y + 64 * view.scale}px`
    album.innerHTML = icon(favorites ? 'album' : 'heart') + count
    album.setAttribute('aria-pressed', String(favorites))
    pages.inert = favorites || total < 2
    const output = pages.querySelector('output')!
    if (output.value !== `${index + 1} / ${total}`)
      output.value = `${index + 1} / ${total}`
    get('dock').ariaLabel = zh()
      ? '贴纸工具'
      : 'Sticker tools'
    for (const button of root.querySelectorAll('button')) {
      const id = button.dataset.action as Action
      button.title = id === 'album' && favorites
        ? (zh()
            ? '全部贴纸'
            : 'All stickers')
        : label(id)
      button.ariaLabel = button.title
      button.disabled = !selected && id !== 'next' && id !== 'previous' && id !== 'album' && id !== 'reset'
    }
    for (const f of finishes)
      get(f).setAttribute('aria-pressed', String(f === selected?.finish))
    get('heart').setAttribute('aria-pressed', String(!!selected?.favorite))
    get('export').querySelector('b')!.textContent = zh()
      ? '导出海报'
      : 'Export poster'
    get('pick').ariaLabel = [
      selected?.name,
      selected && label(selected.finish),
      label('pick'),
    ].filter(Boolean).join(' · ')
    get('pick').querySelector('strong')!.textContent = selected?.name ?? '—'
    get('pick').querySelector('small')!.textContent = selected
      ? label(selected.finish)
      : ''
  }
  function discover(home: Point, view: View) {
    if (stage.reduced)
      return
    const baseX = view.x + home.x * view.scale
    const baseY = view.y + home.y * view.scale
    for (let i = 0; i < 9; i++) {
      const a = i * Math.PI * 2 / 9
      const star = document.createElement('i')
      star.className = 'sf-spark'
      star.style.left = `${baseX}px`
      star.style.top = `${baseY}px`
      star.style.background = ['#ffac11', '#ff6640', '#5f80ef'][i % 3]!
      const r = (72 + i % 3 * 17) * view.scale
      const ray = (k: number) => `translate(${Math.cos(a) * r * k}px, ${Math.sin(a) * r * k}px)`
      root.append(star)
      const twinkle = star.animate([
        { transform: `${ray(0.25)} scale(.4)`, opacity: 0 },
        { transform: `${ray(0.78)} scale(1)`, opacity: 1, offset: 0.29 },
        { transform: `${ray(1)} scale(.1)`, opacity: 0 },
      ], { duration: 540 + i * 21, easing: 'ease-out' })
      twinkle.onfinish = () => star.remove()
    }
  }
  // Account for iOS safe areas and the separate material label on tall phones.
  const dock = get('dock').getBoundingClientRect()
  const pick = get('pick').getBoundingClientRect()
  const reserved = stage.height - Math.min(dock.top, pick.height ? pick.top : dock.top)
  return {
    root,
    update,
    note,
    discover,
    reserved,
  }
}
