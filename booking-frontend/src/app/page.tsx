import type { Metadata } from 'next'
import HomePage from './home/HomePage'
import { homepageSearchFromQuery, mzYearsInBusiness } from '../lib/homepage'
import { loadHomepageContent, loadHomepagePropertyFeed } from '../lib/homepageServer'
import { serializeJsonLd, SITE_CONTACT, SITE_URL } from '../lib/siteConfig'

export const metadata: Metadata = {
  alternates: { canonical: SITE_URL },
}

const organizationJsonLd = {
  '@context': 'https://schema.org',
  '@type': ['Organization', 'LodgingBusiness'],
  name: 'MZ Property',
  url: SITE_URL,
  email: SITE_CONTACT.email,
  telephone: SITE_CONTACT.phoneDisplay,
  address: {
    '@type': 'PostalAddress',
    streetAddress: '130 Gladstone St',
    addressLocality: 'South Melbourne',
    addressRegion: 'VIC',
    postalCode: '3205',
    addressCountry: 'AU',
  },
}

export default async function Page({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  const [initialContent, initialFeed] = await Promise.all([
    loadHomepageContent(),
    loadHomepagePropertyFeed(),
  ])
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(organizationJsonLd) }} />
    <HomePage initialContent={initialContent} initialFeed={initialFeed} initialSearch={homepageSearchFromQuery(searchParams)} initialYearsInBusiness={mzYearsInBusiness()} />
  </>
}
