import type { MetadataRoute } from 'next'
import { SITE_URL } from '../lib/siteConfig'
import { loadBlogPage, loadGuestSiteProperties } from '../lib/serverApi'

const STATIC_PATHS = [
  '',
  '/properties',
  '/our-story',
  '/owners',
  '/contact',
  '/blog',
  '/privacy',
  '/terms',
] as const

async function publishedPropertyUrls() {
  try {
    const properties = await loadGuestSiteProperties('en', false)
    return properties
      .filter((property) => property.is_published && property.id)
      .map((property) => `${SITE_URL}/properties/${encodeURIComponent(property.id)}`)
  } catch {
    return []
  }
}

async function publishedBlogUrls() {
  const urls: string[] = []
  try {
    for (let page = 1; page <= 100; page += 1) {
      const result = await loadBlogPage(page)
      for (const article of result.items) {
        if (article.slug) urls.push(`${SITE_URL}/blog/${encodeURIComponent(article.slug)}`)
      }
      if (!result.hasMore) break
    }
  } catch {
    return urls
  }
  return urls
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [propertyUrls, blogUrls] = await Promise.all([publishedPropertyUrls(), publishedBlogUrls()])
  return [...new Set([
    ...STATIC_PATHS.map((path) => `${SITE_URL}${path}`),
    ...propertyUrls,
    ...blogUrls,
  ])].map((url) => ({ url }))
}
