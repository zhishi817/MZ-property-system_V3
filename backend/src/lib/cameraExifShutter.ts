/** Read only original capture time with explicit offset from a TIFF EXIF block.
 * No device/locale/Western DST inference, IFD0 DateTime or upload timestamps.
 * Untrusted sizes and offsets are bounded before dereferencing. */
export function cameraExifShutterTime(exif: Buffer | undefined): string | null {
  if (!exif?.length || exif.length > 1024 * 1024) return null
  const data = exif.subarray(exif.subarray(0, 6).equals(Buffer.from('Exif\0\0','latin1')) ? 6 : 0)
  if (data.length < 8) return null
  const little = data[0] === 0x49 && data[1] === 0x49
  if (!little && (data[0] !== 0x4d || data[1] !== 0x4d)) return null
  const u16 = (at: number) => little ? data.readUInt16LE(at) : data.readUInt16BE(at)
  const u32 = (at: number) => little ? data.readUInt32LE(at) : data.readUInt32BE(at)
  if (u16(2) !== 42) return null
  function entries(at: number): number[] {
    if (at < 8 || at + 2 > data.length) return []
    const count = u16(at)
    if (count > 256 || at + 2 + count * 12 > data.length) return []
    return Array.from({ length: count }, (_, index) => at + 2 + index * 12)
  }
  const pointers = entries(u32(4)).filter(at => u16(at) === 0x8769)
  if (pointers.length !== 1 || u16(pointers[0] + 2) !== 4 || u32(pointers[0] + 4) !== 1) return null
  const original = entries(u32(pointers[0] + 8))
  function ascii(tag: number): string | null {
    const matching = original.filter(at => u16(at) === tag)
    if (!matching.length) return null
    if (matching.length !== 1 || u16(matching[0] + 2) !== 2) return ''
    const at = matching[0], n = u32(at + 4)
    if (!n || n > 64) return ''
    const offset = n <= 4 ? at + 8 : u32(at + 8)
    if (offset + n > data.length) return ''
    const raw = data.subarray(offset, offset + n)
    if (Array.from(raw).some((byte, i) => (byte < 32 || byte > 126) && !(byte === 0 && i === n - 1))) return ''
    return raw.toString('ascii').replace(/\0$/, '').trim()
  }
  const matches = ascii(0x9003)?.match(/^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:?\d{2})?$/i)
  if (!matches) return null
  const [,year,month,day,hour,minute,second,embeddedOffset] = matches
  const cleanOffset = (offset: string) => offset.toUpperCase() === 'Z' || offset === '+0000' || offset === '+00:00'
    ? '+00:00' : offset.replace(/^([+-]\d{2})(\d{2})$/,'$1:$2')
  const tag = ascii(0x9011)
  if (tag === '' || !embeddedOffset && !tag || embeddedOffset && tag && cleanOffset(embeddedOffset) !== cleanOffset(tag)) return null
  const offset = cleanOffset(embeddedOffset || tag || "")
  const offsetParts = offset.match(/^[+-](\d{2}):(\d{2})$/)
  if (!offsetParts || offset === '-00:00' || +offsetParts[1] > 14 || +offsetParts[2] > 59 || (+offsetParts[1] === 14 && +offsetParts[2] > 0)) return null
  const wall = `${year}-${month}-${day}T${hour}:${minute}:${second}`
  const wallTime = Date.parse(wall + 'Z')
  if (!Number.isFinite(wallTime) || new Date(wallTime).toISOString().slice(0,19) !== wall) return null
  const epoch = Date.parse(wall + offset)
  return Number.isFinite(epoch) ? new Date(epoch).toISOString() : null
}

/** The picker interval is a plausibility check, not an attestation by the device. */
export function verifiedWorkerCameraCapture(input: {
  exif: Buffer | undefined
  claimed?: string
  launched?: string
  returned?: string
  now: number
}): string | null {
  const canonical = cameraExifShutterTime(input.exif)
  if (!canonical) return null
  const instant = Date.parse(canonical)
  const isoEpoch = (raw?: string) => {
    if (!raw || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(raw)) return NaN
    const epoch = Date.parse(raw)
    return Number.isFinite(epoch) && new Date(epoch).toISOString() === raw ? epoch : NaN
  }
  if (!Number.isFinite(input.now) || instant > input.now + 5000) return null
  if (input.claimed !== undefined && !(Math.abs(isoEpoch(input.claimed) - instant) < 1000)) return null
  if (input.launched === undefined && input.returned === undefined) return input.claimed === undefined ? null : canonical
  const opened = isoEpoch(input.launched)
  const returned = isoEpoch(input.returned)
  if (!(returned >= opened && returned - opened <= 30 * 60_000 && returned <= input.now + 5000)) return null
  // The server parser returns the raw EXIF second, not a manufactured fraction.
  if (instant < Math.floor(opened / 1000) * 1000 || instant > returned) return null
  return canonical
}
