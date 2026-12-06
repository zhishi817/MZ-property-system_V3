import type { GuestSiteAvailability, GuestSiteConfig, GuestSiteProperty } from './guestSite'

function normalizeBase(raw: string) {
  return String(raw || '').trim().replace(/\/+$/g, '')
}

function getServerApiBase() {
  const raw =
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_BASE_DEV ||
    process.env.NEXT_PUBLIC_API_BASE ||
    ''
  const normalized = normalizeBase(raw)
  if (/^https?:\/\//i.test(normalized)) return normalized
  return process.env.INTERNAL_API_BASE_URL || 'http://127.0.0.1:4002'
}

async function serverRequest<T>(path: string, options?: { revalidate?: number; noStore?: boolean }) {
  const target = `${getServerApiBase()}${path.startsWith('/') ? path : `/${path}`}`
  const noStore = !!options?.noStore
  const res = await fetch(target, {
    cache: noStore ? 'no-store' : undefined,
    next: noStore ? undefined : { revalidate: options?.revalidate ?? 15 },
    headers: {
      'Content-Type': 'application/json',
    },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json() as Promise<T>
}

export function loadGuestSiteConfig(locale = 'en') {
  return serverRequest<GuestSiteConfig>(`/public/guest-site/config?locale=${encodeURIComponent(locale)}`)
}

export function loadGuestSiteProperties(locale = 'en', featuredOnly = false, options?: { forceRefresh?: boolean }) {
  const params = new URLSearchParams()
  params.set('locale', locale)
  if (featuredOnly) params.set('featured', 'true')
  return serverRequest<GuestSiteProperty[]>(
    `/public/guest-site/properties?${params.toString()}`,
    options?.forceRefresh ? { noStore: true } : { revalidate: 15 },
  )
}

export function loadGuestSiteStats() {
  return serverRequest<unknown>('/public/guest-site/stats', { revalidate: 300 })
}

export async function loadGuestSiteProperty(propertyId: string, locale = 'en') {
  const params = new URLSearchParams()
  params.set('locale', locale)
  try {
    return await serverRequest<GuestSiteProperty>(
      `/public/guest-site/properties/${encodeURIComponent(propertyId)}?${params.toString()}`,
    )
  } catch (error) {
    if (error instanceof Error && error.message === 'HTTP 404') return null
    throw error
  }
}

export function loadGuestSiteAvailability(propertyId: string, checkin: string, checkout: string) {
  const params = new URLSearchParams({ checkin, checkout })
  return serverRequest<GuestSiteAvailability>(
    `/public/guest-site/properties/${encodeURIComponent(propertyId)}/availability?${params.toString()}`,
    { noStore: true },
  )
}

export function loadPublicOurStory() {
  return serverRequest<{ content: import('../app/our-story/storyContent').StoryContent | null }>(
    '/public/guest-site/content/our-story',
    { noStore: true },
  )
}

export type EditorialAvailability = { terms: boolean; privacy: boolean; blog: boolean }
export type EditorialCopy = { title: string; summary: string; body: string }
export type EditorialPublished = EditorialCopy & { publishedAt: string; updatedAt: string }
export type BlogSummary = { slug: string; title: string; summary: string; publishedAt: string }

const editorialBase = '/public/guest-site/editorial'
export function loadEditorialAvailability() {
  return serverRequest<EditorialAvailability>(editorialBase + '/availability', { noStore: true })
}
export function loadBlogPage(page: number) {
  return serverRequest<{ items: BlogSummary[]; hasMore: boolean }>(
    editorialBase + '/blog?page=' + page, { noStore: true },
  )
}
export async function loadEditorialPage(kind: 'legal' | 'blog', key: string) {
  try {
    return await serverRequest<EditorialPublished>(editorialBase + '/' + kind + '/' + encodeURIComponent(key), { noStore: true })
  } catch (e) {
    if (e instanceof Error && e.message === 'HTTP 404') return null
    throw e
  }
}
