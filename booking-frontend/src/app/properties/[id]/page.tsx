import { cache, Suspense } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import PropertyDetailClient from './PropertyDetailClient'
import { resolveAssetUrl } from '../../../lib/api'
import type { GuestSiteProperty } from '../../../lib/guestSite'
import { loadGuestSiteConfig, loadGuestSiteProperty } from '../../../lib/serverApi'
import { publicPropertyTitle } from '../../../lib/publicPropertyPresentation'
import { serializeJsonLd, SITE_URL } from '../../../lib/siteConfig'
import { SiteCopyProvider } from '../../siteContext'

const loadProperty = cache((id: string) => loadGuestSiteProperty(id, 'en'))

function propertyName(property: GuestSiteProperty) {
  return publicPropertyTitle(property.hero_title) || 'Melbourne stay'
}

function propertyDescription(property: GuestSiteProperty) {
  const description = String(property.short_description || property.long_description || '').replace(/\s+/g, ' ').trim()
  return description.slice(0, 160) || `Explore this ${property.public_region_label || 'Melbourne'} stay with MZ Property.`
}

function propertyUrl(id: string) {
  return `${SITE_URL}/properties/${encodeURIComponent(id)}`
}

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const property = await loadProperty(params.id)
  if (!property) notFound()
  const title = `${propertyName(property)} | MZ Property`
  const description = propertyDescription(property)
  const image = resolveAssetUrl(property.hero_image_url) || '/homepage/property-melbourne-web.jpeg'
  const url = propertyUrl(property.id)
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      type: 'website',
      images: [{ url: image, alt: propertyName(property) }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
    },
  }
}

function propertyJsonLd(property: GuestSiteProperty) {
  const images = [property.hero_image_url, ...(property.gallery_urls || [])]
    .map(resolveAssetUrl)
    .filter(Boolean)
  return {
    '@context': 'https://schema.org',
    '@type': 'VacationRental',
    name: propertyName(property),
    description: propertyDescription(property),
    url: propertyUrl(property.id),
    image: images,
    address: {
      '@type': 'PostalAddress',
      addressLocality: property.public_region_label || 'Melbourne',
      addressRegion: 'VIC',
      addressCountry: 'AU',
    },
    occupancy: {
      '@type': 'QuantitativeValue',
      maxValue: property.public_capacity_override || property.capacity,
    },
    checkinTime: property.checkin_time || undefined,
    checkoutTime: property.checkout_time || undefined,
    amenityFeature: (property.amenity_items || []).map((amenity) => ({
      '@type': 'LocationFeatureSpecification',
      name: amenity.label,
      value: true,
    })),
  }
}

export default async function Page({ params }: { params: { id: string } }) {
  const [initialProperty, initialConfig] = await Promise.all([
    loadProperty(params.id),
    loadGuestSiteConfig('en').catch(() => null),
  ])
  if (!initialProperty) notFound()

  return (
    <SiteCopyProvider>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(propertyJsonLd(initialProperty)) }} />
      <Suspense fallback={null}>
        <PropertyDetailClient propertyId={params.id} initialProperty={initialProperty} initialConfig={initialConfig} />
      </Suspense>
    </SiteCopyProvider>
  )
}
