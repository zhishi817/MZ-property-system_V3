export function publicPropertyTitle(value: unknown) {
  const title = typeof value === 'string' ? value.trim() : ''
  return title
    .replace(/\b(Apt|Apartment)\s*#\s*\d+\b(?!\s*\/)/gi, '$1')
    .replace(/\bFree\s*Parking\s*#\s*\d+\b/gi, 'Free Parking')
    .replace(/\s+/g, ' ')
    .trim()
}

export function startingPriceDisplay(value: unknown) {
  const label = typeof value === 'string' ? value.trim() : ''
  if (!label || /非实时|旧资料|legacy|old\s+static|not\s+real[ -]?time/i.test(label)) return ''
  const match = label.match(/^(?:from\s+)?(?:A\$|AUD\s*|\$)?\s*((?:[1-9]\d{0,4}|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d{1,2})?)\s*(?:(?:\/|per)\s*night|nightly)?$/i)
  if (!match) return ''
  const amount = Number(match[1].replaceAll(',', ''))
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) return ''
  return `From $${new Intl.NumberFormat('en-AU', { maximumFractionDigits: 2 }).format(amount)} / night`
}
