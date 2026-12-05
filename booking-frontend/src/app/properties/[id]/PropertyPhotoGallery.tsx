import { useState, type CSSProperties } from 'react'
import { photoGalleryRows } from './photoGalleryRows'
import styles from './propertyDetail.module.css'

export default function PropertyPhotoGallery({ photos, title }: { photos: string[]; title: string }) {
  const [ratios, setRatios] = useState<Record<string, number>>({})
  const rows = photoGalleryRows(photos.map((url) => ratios[url]))
  return (
    <div className={styles.photoDialogGrid}>
      {rows.map(({ start, ratios: widths }) => (
        <div key={start} className={styles.photoDialogRow} style={{
          '--gallery-columns': widths.map((ratio) => `minmax(0,${ratio}fr)`).join(' '),
          '--gallery-row-max': widths.length === 1 ? `${Math.min(1100, 520 * widths[0])}px` : '100%',
        } as CSSProperties}>
          {photos.slice(start, start + widths.length).map((url, index) => (
            <img
              key={url}
              src={url}
              alt={`${title}, photo ${start + index + 1}`}
              style={{ aspectRatio: widths[index] }}
              decoding="async"
              onLoad={({ currentTarget: img }) => {
                if (!img.naturalWidth || !img.naturalHeight) return
                const ratio = img.naturalWidth / img.naturalHeight
                setRatios((previous) => previous[url] === ratio ? previous : { ...previous, [url]: ratio })
              }}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
