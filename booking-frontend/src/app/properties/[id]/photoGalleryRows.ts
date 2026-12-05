const FALLBACK_RATIO = 1.5
const TARGET_ROW_RATIO = 3.1
const MAX_PHOTOS_PER_ROW = 4

export type GalleryRow = { start: number; ratios: number[] }

function validRatio(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : FALLBACK_RATIO
}

export function photoGalleryRows(input: readonly (number | undefined)[]): GalleryRow[] {
  const ratios = input.map(validRatio)
  const rows: GalleryRow[] = []
  for (let start = 0; start < ratios.length;) {
    const remaining = ratios.length - start
    let count = 1
    let total = ratios[start]
    if (remaining > 1 && total < 2.4) {
      while (count < Math.min(MAX_PHOTOS_PER_ROW, remaining)) {
        const next = ratios[start + count]
        if (count > 1 && Math.abs(total + next - TARGET_ROW_RATIO) > Math.abs(total - TARGET_ROW_RATIO)) break
        total += next
        count += 1
      }
    }
    // Keep a final compatible image with its row rather than creating an avoidable singleton.
    if (remaining - count === 1 && count > 1 && count < MAX_PHOTOS_PER_ROW && total + ratios[start + count] <= 4.6) count += 1
    rows.push({ start, ratios: ratios.slice(start, start + count) })
    start += count
  }
  return rows
}
