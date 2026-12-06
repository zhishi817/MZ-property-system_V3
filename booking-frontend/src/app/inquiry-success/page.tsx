"use client"

import Link from 'next/link'
import BookingLayout from '../BookingLayout'
import styles from './inquirySuccess.module.css'
import { useSiteCopy } from '../siteContext'

function InquirySuccessContent() {
  const { t } = useSiteCopy()

  return (
    <section className={styles.section}>
      <div className={styles.shell}>
        <div className={`${styles.panel} ${styles.successPanel}`}>
          <div className={styles.inquiryBadge}>{t.inquiryReceived}</div>
          <h1 className={styles.sectionTitle}>{t.inquirySent}</h1>
          <p className={styles.sectionSubtitle}>{t.inquirySentSubtitle}</p>
          <div className={styles.successActions}>
            <Link href="/properties" className="ds-button ds-button--primary">
              {t.browseMore}
            </Link>
            <Link href="/" className="ds-button ds-button--secondary">
              {t.backHome}
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}

export default function Page() {
  return (
    <BookingLayout>
      <InquirySuccessContent />
    </BookingLayout>
  )
}
