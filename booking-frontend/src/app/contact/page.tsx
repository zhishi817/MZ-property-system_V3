import type { Metadata } from 'next'
import { bookingSelectionFromQuery, contactPrefillFromQuery } from '../../lib/bookingEnquiry'
import { loadGuestSiteProperty } from '../../lib/serverApi'
import { publicPropertyTitle } from '../../lib/publicPropertyPresentation'
import { SITE_URL } from '../../lib/siteConfig'
import ContactPage from './ContactPage'

export const metadata: Metadata = {
  title: 'Contact Us | MZ Property',
  description: 'Contact MZ Property about bookings, short-term rental management, renting while selling, or property staging in Melbourne.',
  alternates: { canonical: `${SITE_URL}/contact` },
}

export default async function Page({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  const selection = bookingSelectionFromQuery(searchParams)
  if (!selection) return <ContactPage key="general" initialPrefill={contactPrefillFromQuery(searchParams)} />

  const listing = selection.propertyId ? await loadGuestSiteProperty(selection.propertyId) : null
  if (!listing || listing.id !== selection.propertyId) return <ContactPage key="invalid-booking" invalidBooking />

  const configuredCapacity = Number(listing.public_capacity_override ?? listing.capacity)
  const capacity = Number.isInteger(configuredCapacity) && configuredCapacity > 0 ? Math.min(configuredCapacity, 50) : 50
  const booking = {
    ...selection,
    guests: String(Math.min(Number(selection.guests), capacity)),
    title: publicPropertyTitle(listing.hero_title) || 'Your selected property',
    capacity,
  }
  return <ContactPage key={JSON.stringify(selection)} booking={booking} />
}
