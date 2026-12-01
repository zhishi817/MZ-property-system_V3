import sharp from 'sharp'
import { verifiedWorkerCameraCapture } from './cameraExifShutter'
import { cleaningPhotoWatermarkLines } from './cleaningMediaWatermark'

export class WorkerPhotoEvidenceError extends Error {
  constructor(readonly code: 'shutter_time_unverified' | 'photo_invalid') { super(code) }
}

export async function prepareWorkerPhotoEvidence(raw: Buffer, input: {
  origin: 'camera' | 'gallery'; actorId: string; actorName?: string; label: string;
  claimed?: string; launched?: string; returned?: string; now?: number;
}) {
  const { origin } = input
  let buffer = raw
  let contentType = ''
  let embeddedShutterTime: string | null = null
  try {
    const image = sharp(buffer, { limitInputPixels: 24_000_000 })
    const metadata = await image.metadata()
    if (origin === 'camera') {
      embeddedShutterTime = metadata.format === 'jpeg' ? verifiedWorkerCameraCapture({
        exif: metadata.exif, claimed: input.claimed, launched: input.launched,
        returned: input.returned, now: input.now ?? Date.now(),
      }) : null
      if (!embeddedShutterTime) throw new WorkerPhotoEvidenceError('shutter_time_unverified')
    }
    const mime: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heif: 'image/heif' }
    contentType = mime[String(metadata.format || '')] || ''
    if (!contentType || !metadata.width || !metadata.height || (metadata.pages ?? 1) !== 1) throw new Error('invalid')
    // A gallery photo retains original bytes. Camera content is actually
    // rendered and fails closed if the stamp cannot safely be applied.
    if (origin === 'camera') {
      const rotated = await image.rotate().jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true })
      const { width: w, height: h } = rotated.info
      const lines = cleaningPhotoWatermarkLines({
        propertyCode: input.label,
        capturedAt: embeddedShutterTime, authenticatedName: input.actorName, capturedByUserId: input.actorId,
      })
      const escapeXml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c] || ''))
      const font = Math.max(12, Math.round(Math.min(w, h) * 0.032))
      const svg = `<svg width="${w}" height="${h}"><g text-anchor="end" font-family="sans-serif" font-size="${font}" fill="white" stroke="black" stroke-width="1" paint-order="stroke">${lines.map((line, i) => `<text x="${w - font}" y="${h - (2 - i) * font * 1.2}">${escapeXml(line)}</text>`).join('')}</g></svg>`
      buffer = await sharp(rotated.data).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 88 }).toBuffer()
      contentType = 'image/jpeg'
    }
  } catch (error) {
    if (error instanceof WorkerPhotoEvidenceError) throw error
    throw new WorkerPhotoEvidenceError('photo_invalid')
  }
  return { buffer, contentType, embeddedShutterTime }
}
