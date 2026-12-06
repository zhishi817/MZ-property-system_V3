"use client"

import type { ReactNode } from 'react'
import { DEFAULT_HOMEPAGE_CONTENT } from '../lib/homepage'
import HomeHeader from './home/HomeHeader'
import SiteFooter from './home/SiteFooter'
import { SiteCopyProvider } from './siteContext'

function BookingChrome({ children }: { children: ReactNode }) {
  return (
    <div>
      <HomeHeader />
      <main>{children}</main>
      <SiteFooter content={DEFAULT_HOMEPAGE_CONTENT} />
    </div>
  )
}

export default function BookingLayout({ children }: { children: ReactNode }) {
  return (
    <SiteCopyProvider>
      <BookingChrome>{children}</BookingChrome>
    </SiteCopyProvider>
  )
}
