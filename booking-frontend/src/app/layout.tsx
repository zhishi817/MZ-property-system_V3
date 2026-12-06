import './globals.css'
import type { Metadata } from 'next'
import { Cormorant_Garamond, Inter } from 'next/font/google'
import { SITE_URL } from '../lib/siteConfig'
import PreviewActivity from './PreviewActivity'

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-inter',
  display: 'swap',
})

const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['500'],
  variable: '--font-cormorant',
  display: 'swap',
})

const title = 'MZ Property | Melbourne Stays & Property Care'
const description = 'Explore MZ Property’s Melbourne stays and property-management services.'

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title,
  description,
  openGraph: {
    title,
    description,
    url: SITE_URL,
    siteName: 'MZ Property',
    locale: 'en_AU',
    type: 'website',
    images: [{ url: '/homepage/brand-source.png', alt: 'MZ Property' }],
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
    images: ['/homepage/brand-source.png'],
  },
  icons: {
    icon: { url: '/homepage/mz-mark-v2.svg?v=20261017-1', type: 'image/svg+xml' },
    shortcut: '/homepage/mz-mark-v2.svg?v=20261017-1',
    apple: { url: '/homepage/mz-mark-v2.svg?v=20261017-1', type: 'image/svg+xml' },
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${cormorant.variable}`}>
      <body>{children}<PreviewActivity /></body>
    </html>
  )
}
