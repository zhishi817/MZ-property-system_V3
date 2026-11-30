'use client'

import { Image, Spin } from 'antd'
import { EyeOutlined, PictureOutlined } from '@ant-design/icons'
import { useEffect, useState } from 'react'
import { followupPhotoUrl, loadFollowupPhoto, type FollowupRecord, type FollowupSource } from './propertyFollowupDetail'
import styles from '../cleaning/cleaningSchedule.module.scss'

function FollowupPhoto({ url, alt }: { url: string; alt: string }) {
  const [result, setResult] = useState<{ url: string; src: string } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    let owned = ''
    void loadFollowupPhoto(url, controller.signal).then(src => {
      if (controller.signal.aborted) URL.revokeObjectURL(src)
      else { owned = src; setResult({ url, src }) }
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ url, src: '' })
    })
    return () => { controller.abort(); if (owned) URL.revokeObjectURL(owned) }
  }, [url])
  if (!result || result.url !== url) return <div className={styles.followupImagePlaceholder}><Spin size="small" /></div>
  if (!result.src) return <div className={styles.followupImagePlaceholder} role="status">照片暂无法查看</div>
  return <Image src={result.src} alt={alt} width="100%" height={110} style={{ objectFit: 'cover' }} preview={{ mask: <span><EyeOutlined /> 查看大图</span> }} />
}

export default function PropertyFollowupEvidence({ source, record, before, after, otherPhotos, photoCount }: {
  source: FollowupSource; record: FollowupRecord; before: string[]; after: string[]; otherPhotos: string[]; photoCount: number
}) {
  const groups = [
    { name: source === 'property_maintenance' ? '报修照片' : '处理前', photos: before },
    { name: source === 'property_maintenance' ? '维修后照片' : '处理后', photos: after },
    { name: '其他照片', photos: otherPhotos },
  ]
  return (
    <section className={styles.maintenanceDetailPhotoCard}>
      <div className={styles.maintenanceDetailPhotoTitle}><span><PictureOutlined /> 现场照片</span><em>{photoCount} 张</em></div>
      {photoCount === 0 ? <p className={styles.maintenanceDetailBodyText}>这条待办没有上传照片。</p> : groups.filter(g => g.photos.length).map(group => (
        <div key={group.name} className={styles.followupEvidenceGroup}>
          <div className={styles.followupEvidenceLabel}>{group.name}</div>
          <Image.PreviewGroup>
            <div className={styles.followupPhotoGrid}>
              {group.photos.map((reference, i) => (
                <div key={reference} className={styles.followupPhotoFrame}>
                  <FollowupPhoto url={followupPhotoUrl(reference, source, record)} alt={`${group.name} ${i + 1}`} />
                </div>
              ))}
            </div>
          </Image.PreviewGroup>
        </div>
      ))}
    </section>
  )
}
