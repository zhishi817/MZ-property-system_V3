import type { MetadataRoute } from 'next'
import { loadBlogPage, loadEditorialAvailability } from '../lib/serverApi'

const origin = 'https://mzproperty.com.au'
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const items: MetadataRoute.Sitemap = ['', '/properties', '/our-story', '/contact'].map(path => ({ url: origin + path }))
  const available = await loadEditorialAvailability().catch(() => null)
  if (available?.terms) items.push({ url: origin + '/terms' })
  if (available?.privacy) items.push({ url: origin + '/privacy' })
  if (available?.blog) {
    items.push({ url: origin + '/blog' })
    for (let page = 1; page <= 10; page++) {
      const index = await loadBlogPage(page).catch(() => null)
      if (!index) break
      for (const article of index.items) items.push({ url: origin + '/blog/' + encodeURIComponent(article.slug) })
      if (!index.hasMore) break
    }
  }
  return items
}
