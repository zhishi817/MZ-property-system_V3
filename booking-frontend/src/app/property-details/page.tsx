import { permanentRedirect } from 'next/navigation'
import { homepageSearchFromQuery, homepageSearchQuery } from '../../lib/homepage'

export default function Page({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  permanentRedirect(`/properties?${homepageSearchQuery(homepageSearchFromQuery(searchParams))}`)
}
