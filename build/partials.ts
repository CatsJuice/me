import type { Connect, Plugin } from 'vite'
import type { MessageKey } from '../src/data/i18n.ts'
import type { App } from '../src/data/indie.ts'
import type { Post } from '../src/data/posts.ts'
import type { Project } from '../src/data/projects.ts'
import type { Social } from '../src/data/site.ts'
import type { Job } from '../src/data/work.ts'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, join, normalize, sep } from 'node:path'
import { defaultLocale, htmlLang, locales, messages } from '../src/data/i18n.ts'
import { apps } from '../src/data/indie.ts'
import { posts } from '../src/data/posts.ts'
import { models, projects } from '../src/data/projects.ts'
import { site, socials } from '../src/data/site.ts'
import { work } from '../src/data/work.ts'

const partials: Record<string, () => string> = {
  socials: () => socials.map(renderSocial).join(''),
  work: () => work.map(renderJob).join(''),
  indie: () => apps.map(renderApp).join(''),
  toys: renderToyGroups,
  posts: renderPosts,
  localeDetect: renderLocaleDetect,
  localeApply: renderLocaleApply,
}

/** Prefix for media URLs: the media origin in builds, same-origin in dev. */
let mediaOrigin = ''

/**
 * Renders data-driven markup into the HTML entries at build time, so the first
 * paint is plain static HTML and no client-side templating ships.
 *
 * Usage in HTML: `<!-- @partial:name -->`, `%site.key%` for site fields,
 * `%t.key%` for a UI string (default locale) and `%icon.name%` for an icon.
 */
export function renderPartials(): Plugin {
  return {
    // Data files are imported by vite.config, so Vite itself restarts the dev
    // server when they change.
    name: 'me:partials',
    configResolved(config) {
      mediaOrigin = config.command === 'build'
        ? site.media
        : ''
    },
    configureServer(server) {
      server.middlewares.use('/media', serveMedia)
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html
          .replace(/<!-- @partial:([\w-]+) -->/g, (_, name: string) => {
            const render = partials[name]
            if (!render)
              throw new Error(`[me:partials] unknown partial "${name}"`)
            return render()
          })
          .replace(/%site\.(\w+)%/g, (_, key: string) => {
            const value = (site as Record<string, string>)[key]
            if (value === undefined)
              throw new Error(`[me:partials] unknown site field "${key}"`)
            return escape(value)
          })
          .replace(/%t\.(\w+)%/g, (_, key: string) => escape(msg(key as MessageKey)))
          .replace(/%icon\.([\w:-]+)%/g, (_, id: string) => icon(id))
      },
    },
  }
}

function renderSocial(social: Social): string {
  const glyph = social.icon
    ? icon(social.icon)
    : `<span aria-hidden="true">${escape(social.text ?? '')}</span>`
  return `<a class="social" href="${escape(social.href)}" target="_blank" rel="noopener noreferrer" aria-label="${escape(social.name)}">${glyph}</a>`
}

function link(href: string | undefined, inner: string, className: string): string {
  return href
    ? `<a class="${className}" href="${escape(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
    : `<span class="${className}">${inner}</span>`
}

function favicon(item: { icon?: string }): string {
  if (!item.icon)
    return ''
  return `<img class="favicon" src="/icons/${escape(item.icon)}.webp" alt="" width="16" height="16" decoding="async">`
}

function renderJob(job: Job): string {
  const years = `${escape(job.start)}–${job.end
    ? escape(job.end)
    : text('now')}`
  const projectLinks = job.projects
    .map(p => link(p.url, favicon(p) + escape(p.name), 'job-project'))
    .join('')
  const role = job.role
    ? `<span>${escape(job.role)}</span>`
    : ''
  return `<li class="job">`
    + `<div class="job-head">${link(job.url, escape(job.company), 'job-company')}<span class="job-years">${years}</span></div>`
    + `<div class="job-body">${role}${projectLinks}</div>`
    + `</li>`
}

function renderApp(app: App): string {
  const icon = app.icon
    ? `<img class="app-icon" src="/icons/${escape(app.icon)}.webp" alt="" width="28" height="28" decoding="async">`
    : `<span class="app-icon" aria-hidden="true"></span>`
  const row = `<span class="app-row">${icon}<span class="app-name">${escape(app.name)}</span><span class="app-platform">${escape(app.platform)}</span></span>`
  // A demo row opens into a card on hover; its canvas is drawn by src/indie.ts.
  // The demo fills the card behind the row; a progressive blur keeps the icon and name readable.
  const blur = '<span></span>'.repeat(5)
  const stage = app.demo
    ? `<span class="app-stage" aria-hidden="true"><canvas class="app-canvas"></canvas></span><span class="app-veil" aria-hidden="true">${blur}</span>`
    : ''
  const demo = app.demo
    ? ` data-demo="${escape(app.demo)}"`
    : ''
  return `<li class="app-item"${demo}>${link(app.url, stage + row, 'app')}</li>`
}

const toyGroups = [
  {
    id: 'vibe',
    title: 'vibe' as MessageKey,
    filter: (p: Project) => !!p.model,
  },
  {
    id: 'handmade',
    title: 'handmade' as MessageKey,
    filter: (p: Project) => !p.model,
  },
]

/** Toys split into hand-written and AI-assisted; empty groups are left out. */
function renderToyGroups(): string {
  return toyGroups.map(({ id, title, filter }) => {
    const items = projects.filter(filter)
    if (!items.length)
      return ''
    return `<section class="toy-group" aria-labelledby="toys-${id}">`
      + `<h2 id="toys-${id}" class="label">${text(title)} <span class="label-count">${items.length}</span></h2>`
      + `<ul class="toys">${items.map(renderToy).join('')}</ul></section>`
  }).join('')
}

/**
 * A toy tile. At rest it shows a poster (only the current theme's is fetched:
 * the other is display:none and lazy). With a video, the client swaps in a
 * <video> on hover; without one yet, the legacy thumbnail is the poster.
 */
function renderToy(project: Project): string {
  let light: string
  let dark: string
  let attrs = ''
  if (project.video) {
    // Posters ship with the site (first paint, and the glass reads their pixels); videos come from R2.
    const name = project.themedVideo
      ? [`${project.video}.light`, `${project.video}.dark`]
      : [project.video, project.video]
    light = `/media/${name[0]}.avif`
    dark = `/media/${name[1]}.avif`
    attrs = ` data-video-light="${escape(`${mediaOrigin}/media/${name[0]}`)}" data-video-dark="${escape(`${mediaOrigin}/media/${name[1]}`)}"`
  }
  else {
    if (!project.thumb)
      throw new Error(`[me:partials] "${project.name}" needs a video or a thumb`)
    const thumb = typeof project.thumb === 'string'
      ? { light: project.thumb, dark: project.thumb }
      : project.thumb
    light = thumbUrl(thumb.light)
    dark = thumbUrl(thumb.dark)
  }
  const style = project.background
    ? ` style="--thumb-bg:${escape(project.background)}"`
    : ''
  // <picture> fetches only the matching candidate. `data-theme` sources get their
  // media rewritten when the user has overridden the system theme.
  const darkSource = dark !== light
    ? `<source srcset="${escape(dark)}" media="(prefers-color-scheme: dark)" data-theme>`
    : ''
  const posters = `<picture class="poster">${darkSource}<img src="${escape(light)}" alt="" loading="lazy" decoding="async"></picture>`

  const model = project.model && models[project.model]
  const badge = model
    ? `<span class="toy-model">${icon(model.icon, model.name)}</span>`
    : `<span class="toy-kind">${project.kind}</span>`
  const embed = embedUrl(project.url)
  const embedAttr = embed
    ? ` data-embed="${escape(embed)}"`
    : ''
  return `<li><a class="toy" data-project-id="${project.id}" href="${escape(project.url)}" target="_blank" rel="noopener noreferrer"${embedAttr}>`
    + `<span class="cover${project.thumbFit === 'contain'
      ? ' contain'
      : ''}"${attrs}${style}>${posters}</span>`
      + `<span class="toy-meta"><span class="toy-name">${escape(project.name)}</span>${badge}</span>`
      + `</a></li>`
}

/**
 * Where a toy opens inside the site (src/viewer.ts), or nothing when it can't be framed: GitHub
 * forbids it, and a CodePen "full" page is SAMEORIGIN-only while its embed page is made for it.
 */
function embedUrl(url: string): string | undefined {
  const { hostname, pathname } = new URL(url)
  if (hostname === 'github.com')
    return undefined
  const pen = hostname === 'codepen.io' && pathname.match(/^\/([^/]+)\/(?:full|pen)\/([^/]+)/)
  if (pen)
    return `https://codepen.io/${pen[1]}/embed/${pen[2]}?default-tab=result&editable=false`
  return url
}

function thumbUrl(source: string): string {
  return /^https?:\/\//.test(source)
    ? source
    : `/projects/${source}`
}

interface IconSet { icons: Record<string, { body: string }>, width?: number, height?: number }

/** Rounded glyphs drawn as fill plus a same-colour stroke (the stroke rounds the corners). */
const ROUND = 'fill="currentColor" stroke="currentColor" stroke-linejoin="round"'
/** A filled play glyph; its box sits a touch right of centre, as optical centring wants. */
const PLAY_ICON = `<svg class="pc-play-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 5.8v12.4L17.5 12z" ${ROUND} stroke-width="2.6"/></svg>`
const PAUSE_ICON = `<svg class="pc-pause-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5.5h2.6v13H7zM14.4 5.5H17v13h-2.6z" ${ROUND} stroke-width="1.6"/></svg>`
/** SF Symbols' gobackward.10 / goforward.10: an open circle with an arrowhead at the top. */
function skipIcon(forward: boolean): string {
  const flip = forward ? ' transform="matrix(-1 0 0 1 24 0)"' : ''
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><g${flip}>`
    + '<path d="M12 4.6a8.4 8.4 0 1 1-7.27 4.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>'
    + `<path d="M9.4 4.6 13 2.3v4.6z" ${ROUND} stroke-width="1"/></g>`
    + '<text x="12" y="16.6" text-anchor="middle" font-size="7.6" font-weight="700" fill="currentColor">10</text></svg>'
}

/**
 * The iOS video player's controls (src/player.ts lays them out and draws their glass). Until the
 * video has started only the centre button shows.
 */
function renderControls(): string {
  const button = (name: string, key: MessageKey, body: string): string =>
    `<button class="pc-btn pc-${name}" type="button"${label(key)}>${body}</button>`
  return `<div class="pc">${
    button('center', 'play', PLAY_ICON + PAUSE_ICON)
  }${button('back', 'back10', skipIcon(false))
  }${button('forward', 'forward10', skipIcon(true))
  }${button('full', 'fullScreen', icon('arrow-expand') + icon('arrow-collapse'))
  }${button('mute', 'mute', icon('volume-high') + icon('volume-off'))
  }<div class="pc-bar"><span class="pc-time">0:00</span>`
  + `<div class="pc-track" role="slider" tabindex="0"${label('seek')} aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"><div class="pc-fill"></div></div>`
  + `<span class="pc-time pc-left">-0:00</span></div>`
  + `</div>`
}

/** Video posts from X, as static cards that play inline (never leave the page). */
function renderPosts(): string {
  if (!posts.length)
    return ''
  return `<section class="posts-section" aria-labelledby="posts-title">`
    + `<h2 id="posts-title" class="label">${text('posts')} <span class="label-count">${posts.length}</span></h2>`
    + `<ul class="posts">${posts.map(renderPost).join('')}</ul></section>`
}

function renderPost(post: Post): string {
  const base = `${mediaOrigin}/media/posts/${post.id}`
  const poster = `/media/posts/${post.id}.avif`
  const url = `https://x.com/${post.author ?? site.x}/status/${post.id}`
  return `<li class="post">`
    + `<div class="post-media" data-post-video="${escape(base)}" style="aspect-ratio:${post.width}/${post.height}">`
    + `<img src="${escape(poster)}" alt="" loading="lazy" decoding="async" width="${post.width}" height="${post.height}">`
    + `${renderControls()}</div>`
    + `<div class="post-info"><p class="post-text" lang="${escape(post.lang ?? 'zh-CN')}">${linkPostText(post.text, url)}</p>`
    + `<a class="post-date" href="${escape(url)}" target="_blank" rel="noopener noreferrer">${post.date}</a>`
    + `</div></li>`
}

const mediaRoot = join(import.meta.dirname, '../media')
const mediaTypes: Record<string, string> = { '.mp4': 'video/mp4', '.avif': 'image/avif' }

/**
 * Dev only: serves the local `media/` folder (the source uploaded to R2), with
 * Range support so video seeking and Safari playback work.
 */
function serveMedia(...[req, res, next]: Parameters<Connect.NextHandleFunction>): void {
  const path = normalize(join(mediaRoot, decodeURIComponent((req.url ?? '/').split('?')[0]!)))
  let size: number
  try {
    if (!path.startsWith(mediaRoot + sep))
      throw new Error('outside media root')
    size = statSync(path).size
  }
  catch {
    return next()
  }
  res.setHeader('Content-Type', mediaTypes[extname(path)] ?? 'application/octet-stream')
  res.setHeader('Accept-Ranges', 'bytes')
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '')
  if (range) {
    const start = range[1]
      ? Number(range[1])
      : size - Number(range[2])
    const end = range[1] && range[2]
      ? Math.min(Number(range[2]), size - 1)
      : size - 1
    res.statusCode = 206
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
    res.setHeader('Content-Length', end - start + 1)
    createReadStream(path, { start, end }).pipe(res)
  }
  else {
    res.setHeader('Content-Length', size)
    createReadStream(path).pipe(res)
  }
}

/**
 * The post text links to the tweet; each @mention instead links to that
 * account. Links can't nest, so the text is split around the mentions.
 */
function linkPostText(text: string, url: string): string {
  const external = 'target="_blank" rel="noopener noreferrer"'
  return text.split(/(@\w{1,15})/).map((part, i) => {
    if (!part)
      return ''
    return i % 2
      ? `<a class="post-mention" href="https://x.com/${part.slice(1)}" ${external}>${escape(part)}</a>`
      : `<a class="post-link" href="${escape(url)}" ${external}>${escape(part)}</a>`
  }).join('')
}

const iconSets: Record<string, IconSet> = {}

/** An Iconify icon, `set:name` (default set: mdi), inlined at build time. */
function icon(id: string, label?: string): string {
  const [set, name] = id.includes(':')
    ? id.split(':') as [string, string]
    : ['mdi', id]
  const icons = iconSets[set] ??= JSON.parse(readFileSync(createRequire(import.meta.url).resolve(`@iconify-json/${set}/icons.json`), 'utf8')) as IconSet
  const data = icons.icons[name]
  if (!data)
    throw new Error(`[me:partials] unknown icon "${id}"`)
  const a11y = label
    ? `role="img" aria-label="${escape(label)}"><title>${escape(label)}</title>`
    : 'aria-hidden="true">'
  return `<svg class="icon" viewBox="0 0 ${icons.width ?? 24} ${icons.height ?? 24}" ${a11y}${data.body}</svg>`
}

function msg(key: MessageKey): string {
  const value = messages[defaultLocale][key]
  if (value === undefined)
    throw new Error(`[me:partials] unknown message "${key}"`)
  return value
}

/** A UI string in the default locale, swapped client-side for others. */
function text(key: MessageKey): string {
  return `<span data-i18n="${key}">${escape(msg(key))}</span>`
}

/** An aria-label in the default locale, swapped client-side for others. */
function label(key: MessageKey): string {
  return ` aria-label="${escape(msg(key))}" data-i18n-label="${key}"`
}

/**
 * <head>: picks the locale (saved choice, else the first supported system
 * language) and marks <html> before first paint. Mirrors src/core/i18n.ts.
 */
function renderLocaleDetect(): string {
  return `<script>(function () {
  var L = ${JSON.stringify(locales)}, H = ${JSON.stringify(htmlLang)}, l
  try { l = localStorage.getItem('locale') } catch (e) {}
  if (L.indexOf(l) < 0) {
    l = ${JSON.stringify(defaultLocale)}
    var s = navigator.languages || [navigator.language]
    for (var i = 0; i < s.length; i++) {
      var b = String(s[i]).toLowerCase().split('-')[0]
      if (L.indexOf(b) >= 0) { l = b; break }
    }
  }
  document.documentElement.dataset.locale = l
  document.documentElement.lang = H[l]
})()</script>`
}

/**
 * End of <body>: swaps the default-locale strings for the chosen locale's
 * before first paint. Only non-default dictionaries ship inline.
 */
function renderLocaleApply(): string {
  const others = Object.fromEntries(locales.filter(l => l !== defaultLocale).map(l => [l, messages[l]]))
  return `<script>(function (M) {
  var m = M[document.documentElement.dataset.locale]
  if (!m) return
  document.querySelectorAll('[data-i18n]').forEach(function (e) { e.textContent = m[e.dataset.i18n] })
  document.querySelectorAll('[data-i18n-label]').forEach(function (e) {
    var v = m[e.dataset.i18nLabel]
    e.setAttribute('aria-label', v)
    if (e.hasAttribute('title')) e.title = v
  })
})(${JSON.stringify(others).replaceAll('<', '\\u003c')})</script>`
}

function escape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}
