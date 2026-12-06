export function publicPropertyTitle(value: unknown) {
  const title = typeof value === 'string' ? value.trim() : ''
  return title
    .replace(/\b(Apt|Apartment)\s*#\s*\d+\b(?!\s*\/)/gi, '$1')
    .replace(/\bFree\s*Parking\s*#\s*\d+\b/gi, 'Free Parking')
    .replace(/\s+/g, ' ')
    .trim()
}
