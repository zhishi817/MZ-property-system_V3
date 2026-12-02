import type { Metadata } from 'next'
import ContactPage from './ContactPage'

export const metadata: Metadata = {
  title: 'Contact Us | MZ Property',
  description: 'Contact MZ Property about bookings, short-term rental management, renting while selling, or property staging in Melbourne.',
}

export default function Page() {
  return <ContactPage />
}
