/**
 * Hand-picked video posts from X, shown as static cards: nothing loads from X.
 *
 * Each entry is filled in from the tweet's public data, and its video is
 * re-encoded and hosted under `media/posts/` (uploaded to R2):
 *   <id>.avif     poster
 *   <id>.av1.mp4  AV1 + AAC, preferred
 *   <id>.mp4      H.264 + AAC fallback
 */
export interface Post {
  /** Tweet id. */
  id: string
  /** X handle that posted it, when it isn't the site's own. */
  author?: string
  /** Tweet text, without the trailing media link. */
  text: string
  /** Language of `text`, as a BCP 47 tag; defaults to 'zh-CN'. Fixed so it renders the same in either UI locale. */
  lang?: string
  /** Day the tweet was posted, YYYY-MM-DD. */
  date: string
  /** Video size, for the card's aspect ratio. */
  width: number
  height: number
}

/** Newest first. */
export const posts: Post[] = [
  {
    id: '2137403049438240949',
    text: '翰墨 1.3 做了一套算法，不依赖压感，通过检测手指与屏幕接触面积，判断是否真的在做 “按下” 的操作，配合 iPhone 的 Tap Engine，还原出非常真实的盖章效果。而且根据泥量和用力角度不同，盖出的每个印章都是独一无二的，印章内容也可以自定义。',
    date: '2026-12-28',
    width: 3840,
    height: 2160,
  },
  {
    id: '2136359358569325033',
    text: '被苹果审核卡脖子20多天，终于上架了',
    date: '2026-12-25',
    width: 2160,
    height: 2880,
  },
  {
    id: '2135941254609605037',
    text: '我们正在做的新 App，简单分享一下 Onboarding 先',
    date: '2026-12-24',
    width: 3840,
    height: 2160,
  },
  {
    id: '2131682750428275027',
    text: '《沙堡》还有3天发行，趁热用 6.3 Astra 花了20分钟复刻一下，细节完全比不上原作，但整体效果还是蛮惊艳的，然后又花了10分钟让它自己做了这个发布的视频，挺满意的。体感上 6.3 Astra 在 3D 和做视频的能力上确实提升很多，别的不说，opus 做的视频的配乐，只能说出音味来\n\ncovelet.oooo.so\n#threejs',
    date: '2026-12-12',
    width: 2048,
    height: 1152,
  },
  {
    id: '2129990222368960575',
    text: '来晚了，昨日是大雪，app 还没上架，新功能已经安排上了，打开下雪开关，写字就会积雪',
    date: '2026-12-08',
    width: 2160,
    height: 2880,
  },
  {
    id: '2129436316027031696',
    text: '沉浸式赛博洗车，建议 GTA 6 学一下\n#threejs',
    date: '2026-12-06',
    width: 2048,
    height: 1538,
  },
  {
    id: '2128039807876251767',
    text: '好玩，我也整一个来赛博练字，蘸一下墨水在边上扒拉两下，很有仪式感！',
    date: '2026-12-02',
    width: 2048,
    height: 1152,
  },
  {
    id: '2126684942004523057',
    text: '而这是 @CommaAgents 的 tab 在 Android 端的表现，对齐 iOS 侧实现的 tab 多入口处理交互的同时，我们还引入了一套可开启的 glass 材质，已开源！',
    date: '2026-11-28',
    width: 2048,
    height: 1152,
  },
  {
    id: '2125970006446076138',
    text: '原生 tab 塞不下怎么办？@CommaAgents 将使用新的 tab 交互，更多细节还在优化，完成后开源在  github.com/afk-surf/comma',
    date: '2026-11-26',
    width: 2048,
    height: 1152,
  },
  {
    id: '2125154707777970512',
    text: 'Medalsmith 已经加上了 iMessage 贴纸支持',
    date: '2026-11-24',
    width: 2048,
    height: 1152,
  },
  {
    id: '2124546038589759916',
    text: '简单分享一下 medalsmith 的官网细节，通过 @airbuild 设计与开发',
    date: '2026-11-22',
    width: 2048,
    height: 1152,
  },
  {
    id: '2123722032785613296',
    text: '正式介绍一下 medalsmith，一个徽章制作与收集 app，支持 macOS/iOS/Android，更多信息可以看视频和官网：medalsmith.app',
    date: '2026-11-20',
    width: 2048,
    height: 1152,
  },
  {
    id: '2122287437405929859',
    text: '我的 3D 徽章制作与收集 app 已经完成上架了，最终取名 Medalsmith。在 mac 和 ios 商店都可以下载了！并且新版本也已经在路上了，将带来更多的功能。更多物料准备中，先看看 onboarding 吧，传统手艺不能丢。\n\n开发和上架多亏 @airbuild，确实省了不少事儿！',
    date: '2026-11-16',
    width: 2048,
    height: 1152,
  },
  {
    id: '2120452837171945486',
    text: '准备端出新的 app （macOS/iOS）',
    date: '2026-11-11',
    width: 2048,
    height: 1152,
  },
  {
    id: '2086304259495297025',
    author: 'screencam_app',
    text: 'Something new is taking shape. 👀',
    lang: 'en',
    date: '2026-08-09',
    width: 3840,
    height: 2160,
  },
]
