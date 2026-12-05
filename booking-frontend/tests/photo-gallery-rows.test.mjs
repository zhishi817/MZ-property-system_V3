import assert from 'node:assert/strict'
import test from 'node:test'
import { photoGalleryRows } from '../src/app/properties/[id]/photoGalleryRows.ts'

test('mixed ratios consume the full order with no fixed portrait pattern', () => {
  const ratios = [1.52, .71, 1.4, 1.5, .8, .77, 1.6, 1.6]
  const rows = photoGalleryRows(ratios)
  assert.deepEqual(rows.flatMap(row => row.ratios), ratios)
  let i = 0
  for (const row of rows) { assert.equal(row.start, i); i += row.ratios.length }
  assert.ok(rows.some(row => row.ratios.includes(.71) && row.ratios.length > 1))
  assert.ok(rows.every(row => row.ratios.length >= 2 && row.ratios.length <= 4))
})

test('panorama and singleton are kept and unknown images have a safe ratio', () => {
  assert.deepEqual(photoGalleryRows([]), [])
  assert.deepEqual(photoGalleryRows([.7]), [{ start: 0, ratios: [.7] }])
  assert.deepEqual(photoGalleryRows([3.5, undefined]).map(row => row.ratios), [[3.5], [1.5]])
  assert.deepEqual(photoGalleryRows([0, NaN, Infinity]).flatMap(row => row.ratios), [1.5, 1.5, 1.5])
})
