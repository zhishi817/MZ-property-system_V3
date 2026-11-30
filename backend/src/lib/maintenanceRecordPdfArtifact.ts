import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'

const FORMAT = Buffer.from('MZPDF1')
const IV_SIZE = 12
const TAG_SIZE = 16
export const MAINTENANCE_PDF_ARTIFACT_TYPE = 'application/octet-stream'
export const MAINTENANCE_PDF_ARTIFACT_FORMAT = 'maintenance-aes256gcm-v1'

function artifactKey() {
  const secret = process.env.JWT_SECRET || ''
  if (Buffer.byteLength(secret) < 32) {
    throw Object.assign(new Error('维修 PDF 安全存储未配置。'), { code: 'MAINTENANCE_PDF_STORAGE_NOT_CONFIGURED' })
  }
  return Buffer.from(hkdfSync('sha256', secret, 'mz-property', 'maintenance-record-pdf:v1', 32))
}

export function maintenancePdfArtifactCacheVersion(version: string) {
  // Server-only; if the key rotates, a new request generates a fresh artifact
  // rather than reusing ciphertext created under a retired key.
  const keyId = createHash('sha256').update(artifactKey()).digest('hex').slice(0, 24)
  return `${version}:${keyId}`
}

function aad(jobId: string) {
  return Buffer.from(`maintenance-record-pdf:${jobId}`)
}

export function sealMaintenancePdfArtifact(pdf: Buffer, jobId: string) {
  const iv = randomBytes(IV_SIZE)
  const cipher = createCipheriv('aes-256-gcm', artifactKey(), iv)
  cipher.setAAD(aad(jobId))
  const body = Buffer.concat([cipher.update(pdf), cipher.final()])
  return Buffer.concat([FORMAT, iv, cipher.getAuthTag(), body])
}

export function openMaintenancePdfArtifact(artifact: Buffer, jobId: string) {
  if (artifact.length <= FORMAT.length + IV_SIZE + TAG_SIZE || !artifact.subarray(0, FORMAT.length).equals(FORMAT)) {
    throw new Error('invalid maintenance PDF storage format')
  }
  const ivEnd = FORMAT.length + IV_SIZE
  const tagEnd = ivEnd + TAG_SIZE
  const decipher = createDecipheriv('aes-256-gcm', artifactKey(), artifact.subarray(FORMAT.length, ivEnd))
  decipher.setAAD(aad(jobId))
  decipher.setAuthTag(artifact.subarray(ivEnd, tagEnd))
  return Buffer.concat([decipher.update(artifact.subarray(tagEnd)), decipher.final()])
}
