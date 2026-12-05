import { loadEditorialAvailability } from '../../../lib/serverApi'

export async function GET() {
  const available = await loadEditorialAvailability().catch(() => ({ terms: false, privacy: false, blog: false }))
  return Response.json(available, { headers: { 'Cache-Control': 'no-store' } })
}
