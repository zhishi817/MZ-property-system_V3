import assert from 'node:assert/strict'
import sharp from 'sharp'
import { cameraExifShutterTime, verifiedWorkerCameraCapture } from '../../src/lib/cameraExifShutter'
import { prepareWorkerPhotoEvidence } from '../../src/lib/workerPhotoEvidence'

function exif(date: string, offset?: string) {
  const b = Buffer.alloc(256)
  b.write('II',0,'ascii')
  b.writeUInt16LE(42,2)
  b.writeUInt32LE(8,4)
  b.writeUInt16LE(1,8)
  b.writeUInt16LE(0x8769,10); b.writeUInt16LE(4,12); b.writeUInt32LE(1,14); b.writeUInt32LE(26,18)
  b.writeUInt16LE(offset ? 2 : 1,26)
  function ascii(tag: number, entry: number, value: string, start: number) {
    b.writeUInt16LE(tag,entry); b.writeUInt16LE(2,entry+2); b.writeUInt32LE(value.length+1,entry+4)
    b.writeUInt32LE(start,entry+8); b.write(value,start,'ascii')
  }
  ascii(0x9003,28,date,66)
  if (offset) ascii(0x9011,40,offset,120)
  return Buffer.concat([Buffer.from('Exif\0\0','latin1'),b])
}

async function main() {
  const valid = exif('2026:11:21 14:05:07','+11:00')
  assert.equal(cameraExifShutterTime(valid), '2026-11-21T03:05:07.000Z')
  assert.equal(cameraExifShutterTime(exif('2026:11:21 14:05:07')),null)
  assert.equal(cameraExifShutterTime(exif('2026:11:21 14:05:07+1100')), '2026-11-21T03:05:07.000Z')
  assert.equal(cameraExifShutterTime(exif('2026:11:21 14:05:07+11:00','+10:00')),null)
  assert.equal(cameraExifShutterTime(exif('2026:02:30 14:05:07','+11:00')),null)
  assert.equal(cameraExifShutterTime(exif('2026:11:21 14:05:07','+16:00')),null)
  assert.equal(cameraExifShutterTime(valid.subarray(0,45)),null)
  const image = await sharp({create:{width:32,height:32,channels:3,background:'white'}}).jpeg().toBuffer()
  const h=Buffer.alloc(4);h.writeUInt16BE(0xffe1,0);h.writeUInt16BE(valid.length+2,2)
  const jpg = Buffer.concat([image.subarray(0,2),h,valid,image.subarray(2)])
  const loaded = await sharp(jpg).metadata()
  assert.equal(cameraExifShutterTime(loaded.exif), '2026-11-21T03:05:07.000Z', 'read through actual JPEG/Sharp ingestion')
  assert.equal(cameraExifShutterTime((await sharp(image).metadata()).exif), null)
  const window = { launched: '2026-11-21T03:05:00.000Z', returned: '2026-11-21T03:05:20.000Z', now: Date.parse('2026-11-21T03:06:00.000Z') }
  assert.equal(verifiedWorkerCameraCapture({ exif: loaded.exif, ...window }), '2026-11-21T03:05:07.000Z')
  const evidence = { actorId: 'worker', actorName: 'Fixture A', label: '维修', ...window }
  const stamped = await prepareWorkerPhotoEvidence(jpg, { ...evidence, origin: 'camera' })
  assert.equal(stamped.embeddedShutterTime, '2026-11-21T03:05:07.000Z')
  assert(!stamped.buffer.equals(jpg))
  const unmodified = await prepareWorkerPhotoEvidence(jpg, { ...evidence, origin: 'gallery' })
  assert.equal(unmodified.embeddedShutterTime, null)
  assert(unmodified.buffer.equals(jpg))
  await assert.rejects(prepareWorkerPhotoEvidence(image, { ...evidence, origin: 'camera' }), /shutter_time_unverified/)

  assert.equal(verifiedWorkerCameraCapture({ exif: exif('2026:11:20 22:05:07','-05:00'), ...window }), '2026-11-21T03:05:07.000Z')
  assert.equal(verifiedWorkerCameraCapture({ exif: exif('2026:11:21 13:05:07','+10:00'), ...window }), '2026-11-21T03:05:07.000Z')
  assert.equal(verifiedWorkerCameraCapture({ exif: exif('2026:11:21 14:05:07','+10:00'), ...window }), null)
  assert.equal(verifiedWorkerCameraCapture({ exif: loaded.exif, ...window, claimed: '2026-11-21T03:05:20.000Z' }), null)
  assert.equal(verifiedWorkerCameraCapture({ exif: loaded.exif, ...window, returned: undefined }), null)
  assert.equal(verifiedWorkerCameraCapture({ exif: loaded.exif, now: window.now }), null)
  assert.equal(cameraExifShutterTime(exif('2026:11:21 14:05:07+11:00', '')), '2026-11-21T03:05:07.000Z')
  assert.equal(cameraExifShutterTime(exif('2026:11:21 14:05:07+11:00', 'INVALID')), null)
  assert.equal(cameraExifShutterTime(exif('2026:11:21 14:05:07','-00:00')), null)

  function stub(path: string, exports: any) {
    const key = require.resolve(path)
    require.cache[key] = { id: key, filename: key, loaded: true, exports } as any
  }
  const stored = new Map<string, { type: string; bytes: Buffer; fingerprint: string }>()
  stub('../../src/r2', { hasR2: true, r2UploadImmutable: async (key: string, type: string, bytes: Buffer, fingerprint: string) => {
    if (stored.has(key)) assert.equal(stored.get(key)?.fingerprint, fingerprint)
    else stored.set(key, { type, bytes, fingerprint })
  } })
  stub('../../src/lib/maintenanceRuntimeSchema', { isMaintenanceRuntimeSchemaReady: () => true })
  stub('../../src/dbAdapter', { pgPool: { query: async (sql: string) => {
    if (sql.includes('SELECT source_type, source_id')) return { rows: [{ source_type: 'property_maintenance', source_id: 'r1' }] }
    if (sql.includes('FROM property_maintenance')) return { rows: [{ id:'r1', property_id:'p1', submitted_at:'fixture', status:'pending_review', assignee_id:'worker',details:'fixture' }] }
    if (sql.includes('SELECT * FROM work_tasks')) return { rows: [{ id:'property_maintenance:r1', assignee_id:'worker' }] }
    if (sql.includes('FROM maintenance_workflow_events')) return { rows: [{ event_type:'executor_completed', actor_user_id:'worker' }] }
    if (sql.includes('expenses')) return { rows: [] }
    throw Error('Unexpected synthetic route query')
  } } })
  const { workerTaskCorrectionRouter } = require('../../src/modules/workerTaskCorrection')
  const handler = workerTaskCorrectionRouter.stack.find((layer: any) =>
    layer.route?.path === '/work-tasks/:id/worker-correction/photos').route.stack.at(-1).handle
  const stage = { stage: 'before', media_id: '00000000-0000-4000-8000-000000000101' }
  const camera = { ...stage, origin: 'camera', captured_by_user_id:'worker', camera_launched_at:window.launched, camera_returned_at:window.returned }
  const run = async (body: any, bytes = jpg, sub = 'worker') => {
    const result = { status: 200, json: undefined as any }
    await handler({params: { id:'property_maintenance:r1' }, user: { sub, username:'Fixture A', role:'maintenance_staff' }, body, file: { buffer:bytes }}, {
      status(value: number) { result.status=value; return this },
      json(value: any) { result.json=value; return this },
    })
    return result
  }
  const opened = await run(camera)
  assert.equal(opened.status, 201, JSON.stringify(opened))
  const cameraRecord = stored.get(opened.json.reference)
  assert(cameraRecord && !cameraRecord.bytes.equals(jpg))
  assert.equal((await run({...camera,captured_at:'2026-11-21T03:05:07.875Z'})).json.reference, opened.json.reference)
  assert.equal((await run({...camera,captured_at:'2026-11-21T03:05:20.000Z'})).status, 422)
  assert.equal((await run(camera, image)).status, 422)
  assert.equal((await run({...camera,captured_by_user_id:'someone-else'})).status, 422)
  assert.equal((await run(camera, jpg, 'another-worker')).status, 404)
  const gallery = await run({...camera, origin:'gallery'})
  assert.equal(gallery.status, 201)
  assert(stored.get(gallery.json.reference)?.bytes.equals(jpg), 'gallery remains unchanged even with EXIF and tagged fields')
  assert.equal(stored.size, 2)
  console.log('Camera shutter provenance: explicit EXIF timezone; absent, conflicting, invalid and truncated metadata fail closed')
}
main().catch(error=>{console.error(error);process.exitCode=1})
