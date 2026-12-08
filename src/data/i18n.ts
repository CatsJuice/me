/**
 * UI strings. The HTML ships in English (rendered at build time); an inline
 * script swaps in the visitor's locale before first paint, and src/core/i18n.ts
 * handles switching after that. Content (post text, names) isn't translated.
 */
export const locales = ['en', 'zh'] as const
export type Locale = typeof locales[number]
export const defaultLocale: Locale = 'en'

/** `<html lang>` per locale. */
export const htmlLang: Record<Locale, string> = {
  en: 'en',
  zh: 'zh-CN',
}

const en = {
  links: 'Links',
  themeToggle: 'Toggle theme',
  localeToggle: 'Switch to 中文',
  work: 'Work',
  indie: 'Indie',
  vibe: 'Vibe coded',
  handmade: 'Handmade',
  posts: 'Posts',
  now: 'now',
  play: 'Play',
  pause: 'Pause',
  back10: 'Back 10 seconds',
  forward10: 'Forward 10 seconds',
  fullScreen: 'Full screen',
  exitFullScreen: 'Exit full screen',
  mute: 'Mute',
  unmute: 'Unmute',
  seek: 'Seek',
  video: 'Video',
  openNewTab: 'Open in a new tab',
  close: 'Close',
  egg: 'Surprise',
  eggExit: 'Put everything back',
  eggHint: 'Drag things around · Esc or the egg puts them back',
  eggHintBoom: 'Click empty space for another missile · drag things around · Esc puts them back',
  eggHintClaw: 'Click a box to grab it, or Arrows / WASD + Space · drag to look around · M mutes · Esc puts it back',
  eggHintVacuum: 'Click to switch it on or off, or hold to run it · sweep it over things · Esc puts them back',
  eggHintSnow: 'Sweep the snow off with the cursor · click something to shake it clean · Esc puts it back',
  eggHintCity: 'Click a building to bounce it · move the cursor to look around · Esc puts it back',
  eggHintMagic: 'A little card show · click for the next flourish · Esc puts them back',
  eggHintCat: 'A cat drops in · keep it off the cards with the cursor · hold and rub it to stroke it · hold down anywhere else for a laser · Esc sends it home',
  magicRiffle: 'The riffle',
  magicFan: 'The fan',
  magicSpring: 'The spring',
  magicWaterfall: 'The waterfall',
  magicRibbon: 'Ribbon spread, turnover',
  magicSybil: 'The Sybil cut',
  magicTornado: 'The tornado',
}

export type MessageKey = keyof typeof en

export const messages: Record<Locale, Record<MessageKey, string>> = {
  en,
  zh: {
    links: '链接',
    themeToggle: '切换主题',
    localeToggle: 'Switch to English',
    work: '工作',
    indie: '独立产品',
    vibe: 'Vibe Coding',
    handmade: '古法手作',
    posts: '动态',
    now: '至今',
    play: '播放',
    pause: '暂停',
    back10: '后退 10 秒',
    forward10: '前进 10 秒',
    fullScreen: '全屏',
    exitFullScreen: '退出全屏',
    mute: '静音',
    unmute: '取消静音',
    seek: '进度',
    video: '视频',
    openNewTab: '在新标签页打开',
    close: '关闭',
    egg: '惊喜',
    eggExit: '复原页面',
    eggHint: '可以拖拽 · 按 Esc 或再点彩蛋复原',
    eggHintBoom: '点空白处再投一枚 · 可以拖拽 · 按 Esc 或再点彩蛋复原',
    eggHintClaw: '点箱子自动抓，或方向键 / WASD + 空格 · 拖动转视角 · M 静音 · Esc 复原',
    eggHintVacuum: '点击开关吸尘器，或按住吸、松开停 · 扫过去就吸走 · Esc 复原',
    eggHintSnow: '用鼠标扫掉积雪 · 点一下把雪抖掉 · Esc 复原',
    eggHintCity: '点一栋楼让它弹一下 · 移动鼠标换个角度 · Esc 复原',
    eggHintMagic: '花式洗牌表演 · 点一下换下一招 · Esc 复原',
    eggHintCat: '来了只猫 · 用鼠标拦住它 · 按住猫来回蹭可以撸猫 · 在别处按住就是激光笔 · Esc 送它回家',
    magicRiffle: '鸽尾洗牌',
    magicFan: '扇形展牌',
    magicSpring: '弹牌',
    magicWaterfall: '瀑布',
    magicRibbon: '铺牌 · 翻牌浪',
    magicSybil: '西比尔切牌',
    magicTornado: '龙卷风',
  },
}
