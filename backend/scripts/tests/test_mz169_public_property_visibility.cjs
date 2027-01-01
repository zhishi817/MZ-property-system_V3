const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const source = fs.readFileSync(path.resolve(__dirname, '../../src/modules/guest_site.ts'), 'utf8')

const helperMatch = source.match(
  /export function isPublicGuestSiteProperty\(row: any\): boolean \{\n([\s\S]*?)\n\}/,
)
assert(helperMatch, 'public property eligibility must have one explicit shared predicate')

const isPublicGuestSiteProperty = Function('row', helperMatch[1])
const fixtures = [
  { id: 'TEST-MZ169-A-PUB', archived: false, is_published: true, expected: true },
  { id: 'TEST-MZ169-A-DRAFT', archived: false, is_published: false, expected: false },
  { id: 'TEST-MZ169-X-PUB', archived: true, is_published: true, expected: false },
  { id: 'TEST-MZ169-X-DRAFT', archived: true, is_published: false, expected: false },
  { id: 'TEST-MZ169-R-PUB', archived: null, is_published: true, expected: false },
  { id: 'TEST-MZ169-R-DRAFT', archived: null, is_published: false, expected: false },
]

assert.deepEqual(
  fixtures.filter(isPublicGuestSiteProperty).map((row) => row.id),
  fixtures.filter((row) => row.expected).map((row) => row.id),
  'only an explicitly unarchived and published property is public',
)

const listStart = source.indexOf('async function listPropertiesWithDisplay')
const listEnd = source.indexOf('async function getPropertyWithDisplay', listStart)
assert(listStart >= 0 && listEnd > listStart, 'shared property query must be discoverable')
const listSource = source.slice(listStart, listEnd)

assert.match(
  listSource,
  /includeUnpublished\s*\?\s*'WHERE COALESCE\(p\.archived, false\) = false'\s*:\s*'WHERE p\.archived = false AND d\.is_published = true'/,
  'PostgreSQL public reads must require explicit unarchived and published values while preserving the management query',
)
assert.match(
  listSource,
  /\.filter\(\(p: any\) => includeUnpublished \? !p\?\.archived : p\?\.archived === false\)/,
  'the memory path must preserve management visibility and reject public null archived values',
)
assert.match(
  listSource,
  /\.filter\(\(row: any\) => includeUnpublished \|\| isPublicGuestSiteProperty\(row\)\)/,
  'the memory path must use the same public publication predicate',
)

const publicStart = source.indexOf("publicRouter.get('/guest-site/properties'")
const publicEnd = source.indexOf("adminRouter.get('/guest-site/config'", publicStart)
assert(publicStart >= 0 && publicEnd > publicStart, 'public property routes must be discoverable')
const publicSource = source.slice(publicStart, publicEnd)

assert.match(publicSource, /const rows = await listPropertiesWithDisplay\(false\)/, 'list and homepage featured reads must use public eligibility')
assert.equal(
  (publicSource.match(/getPublicPropertyWithDisplay\(/g) || []).length,
  3,
  'detail, availability, and inquiry eligibility must share the public property lookup',
)
assert.match(source, /adminRouter\.get\('\/guest-site\/properties'[\s\S]*?listPropertiesWithDisplay\(true\)/, 'management reads must remain on the management query')

console.log('MZ-169 public property visibility: 1/1 case, 6/6 synthetic rows ok')
