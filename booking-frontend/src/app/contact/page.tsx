import type { Metadata } from 'next'
import { contactPrefillFromQuery } from '../../lib/bookingEnquiry'
import { SITE_URL } from '../../lib/siteConfig'
import ContactPage from './ContactPage'

export const metadata: Metadata = {
  title: 'Contact Us | MZ Property',
  description: 'Contact MZ Property about bookings, short-term rental management, renting while selling, or property staging in Melbourne.',
  alternates: { canonical: `${SITE_URL}/contact` },
}

export default function Page({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  return <ContactPage initialPrefill={contactPrefillFromQuery(searchParams)} />
}
