import type { RouteLocationNormalized } from 'vue-router'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    description?: string
    keywords?: string
    noIndex?: boolean
    canonicalPath?: string
  }
}

const SITE_NAME = import.meta.env.VITE_APP_TITLE || 'Aurora AI'
const DEFAULT_TITLE = `${SITE_NAME} - AI 对话、写作与绘画生成平台`
const DEFAULT_DESCRIPTION =
  'Aurora AI 是一站式 AI 创作平台，提供 AI 对话、智能写作、AI 绘画、图片生成、智能修图和超级智能体，帮助高效完成内容创作与视觉设计。'
const DEFAULT_KEYWORDS =
  'Aurora AI,AI对话,AI写作,AI绘画,AI图片生成,智能修图,AI智能体,AI创作平台'
const SHARE_IMAGE_PATH = '/brand/og-image-1200x630.png'

/** 分享图必须是绝对地址：优先用 VITE_SEO_IMAGE_URL 指定 CDN，否则按当前站点源站拼接。 */
function getShareImageUrl() {
  const configured = import.meta.env.VITE_SEO_IMAGE_URL?.trim()
  return configured || `${getSiteOrigin()}${SHARE_IMAGE_PATH}`
}
const INDEX_ROBOTS =
  'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'

let activePageTitle = DEFAULT_TITLE

function getSiteOrigin() {
  const configured = import.meta.env.VITE_PUBLIC_SITE_URL?.trim()
  if (configured) {
    try {
      const url = new URL(configured)
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        return url.origin
      }
    } catch {
      // Invalid configuration falls back to the current public origin.
    }
  }
  return window.location.origin
}

function normalizePath(path: string) {
  if (path === '/') return path
  return `/${path.replace(/^\/+|\/+$/g, '')}`
}

function upsertMeta(attribute: 'name' | 'property', key: string, content: string) {
  const selector = `meta[${attribute}="${key}"]`
  let element = document.head.querySelector<HTMLMetaElement>(selector)
  if (!element) {
    element = document.createElement('meta')
    element.setAttribute(attribute, key)
    document.head.appendChild(element)
  }
  element.content = content
}

function upsertCanonical(url: string) {
  let element = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  if (!element) {
    element = document.createElement('link')
    element.rel = 'canonical'
    document.head.appendChild(element)
  }
  element.href = url
}

function upsertStructuredData(url: string, title: string, description: string) {
  const origin = getSiteOrigin()
  const payload = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${origin}/#organization`,
        name: SITE_NAME,
        url: `${origin}/`,
        logo: {
          '@type': 'ImageObject',
          url: getShareImageUrl(),
        },
      },
      {
        '@type': 'WebSite',
        '@id': `${origin}/#website`,
        url: `${origin}/`,
        name: SITE_NAME,
        inLanguage: 'zh-CN',
        publisher: { '@id': `${origin}/#organization` },
      },
      {
        '@type': 'WebPage',
        '@id': `${url}#webpage`,
        url,
        name: title,
        description,
        inLanguage: 'zh-CN',
        isPartOf: { '@id': `${origin}/#website` },
        about: { '@id': `${origin}/#organization` },
      },
    ],
  }

  let element = document.getElementById('seo-structured-data') as HTMLScriptElement | null
  if (!element) {
    element = document.createElement('script')
    element.id = 'seo-structured-data'
    element.type = 'application/ld+json'
    document.head.appendChild(element)
  }
  element.textContent = JSON.stringify(payload)
}

/**
 * Apply route-level SEO metadata after navigation.
 * Admin, login, private workspaces and duplicate pages are marked noindex in route meta.
 */
export function applyRouteSeo(route: RouteLocationNormalized) {
  const title = route.meta.title || DEFAULT_TITLE
  const description = route.meta.description || DEFAULT_DESCRIPTION
  const keywords = route.meta.keywords || DEFAULT_KEYWORDS
  const noIndex =
    route.meta.noIndex === true ||
    route.matched.some((record) => record.meta.noIndex === true || record.meta.admin === true)
  const canonicalPath = normalizePath(route.meta.canonicalPath || route.path)
  const canonicalUrl = `${getSiteOrigin()}${canonicalPath}`

  activePageTitle = title
  document.title = title
  document.documentElement.lang = 'zh-CN'

  upsertMeta('name', 'description', description)
  upsertMeta('name', 'keywords', keywords)
  upsertMeta('name', 'robots', noIndex ? 'noindex, nofollow' : INDEX_ROBOTS)
  upsertMeta(
    'name',
    'googlebot',
    noIndex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large',
  )

  upsertMeta('property', 'og:type', 'website')
  upsertMeta('property', 'og:site_name', SITE_NAME)
  upsertMeta('property', 'og:locale', 'zh_CN')
  upsertMeta('property', 'og:title', title)
  upsertMeta('property', 'og:description', description)
  upsertMeta('property', 'og:url', canonicalUrl)
  upsertMeta('property', 'og:image', getShareImageUrl())
  upsertMeta('property', 'og:image:alt', `${SITE_NAME} 品牌标识`)

  upsertMeta('name', 'twitter:card', 'summary')
  upsertMeta('name', 'twitter:title', title)
  upsertMeta('name', 'twitter:description', description)
  upsertMeta('name', 'twitter:image', getShareImageUrl())

  upsertCanonical(canonicalUrl)
  upsertStructuredData(canonicalUrl, title, description)
}

/** Keep unread-message title flashes while restoring the current route title afterwards. */
export function setDynamicDocumentTitle(title?: string) {
  document.title = title || activePageTitle
}
