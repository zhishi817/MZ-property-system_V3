"use client"

import { useEffect, useRef } from 'react'
import { DEFAULT_HOMEPAGE_CONTENT } from '../../lib/homepage'
import HomeHeader from '../home/HomeHeader'
import SiteFooter from '../home/SiteFooter'
import home from '../home/home.module.css'
import s from './ourStory.module.css'
import { resolveAssetUrl } from '../../lib/api'
import { normalizeStory, type StoryContent } from './storyContent'

function StoryImage({ src, alt, caption, className = '', eager = false }: { src: string; alt: string; caption: string; className?: string; eager?: boolean }) {
  return (
    <figure className={`${s.storyImage} ${className} ${s.reveal}`} data-reveal>
      <img
        src={src.startsWith('/our-story/') ? src : resolveAssetUrl(src)}
        referrerPolicy="no-referrer"
        alt={alt}
        width="1536"
        height="1024"
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : 'auto'}
        decoding="async"
        data-story-image
      />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  )
}

export default function OurStoryPage({ content }: { content?: StoryContent | null }) {
  const story = normalizeStory(content)
  const pageRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const root = pageRef.current
    if (!root) return
    const elements = [...root.querySelectorAll<HTMLElement>('[data-reveal]')]
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
      elements.forEach((element) => element.classList.add(s.visible))
      return
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return
        entry.target.classList.add(s.visible)
        observer.unobserve(entry.target)
      })
    }, { threshold: 0.12, rootMargin: '0px 0px -5% 0px' })
    elements.forEach((element) => observer.observe(element))
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={pageRef} className={`${home.page} ${s.page}`}>
      <a className={home.skipLink} href="#story-content">Skip to story</a>
      <HomeHeader />
      <main id="story-content">
        <section className={s.hero} id="story-top" aria-labelledby="story-page-title">
          <div className={`${s.heroCopy} ${s.reveal}`} data-reveal>
            <p className={s.eyebrow}>{story['hero.eyebrow']}</p>
            <h1 id="story-page-title">{story['hero.title']}</h1>
            <p className={s.heroIntro}>{story['hero.paragraph1']}</p>
            <a className="ds-text-link" href="#beginning">{story['hero.button']} <span aria-hidden="true">↓</span></a>
          </div>
          <StoryImage
            src={story['hero.image']}
            alt={story['hero.alt']}
            caption={story['hero.caption']}
            className={s.heroPhoto}
            eager
          />
          <p className={s.heroNote}>{story['hero.note']}</p>
        </section>

        <section className={`${s.chapter} ${s.beginning}`} id="beginning" aria-labelledby="beginning-title">
          <div className={`${s.chapterNumber} ${s.reveal}`} data-reveal aria-hidden="true">01</div>
          <div className={`${s.chapterHeading} ${s.reveal}`} data-reveal>
            <p className={s.eyebrow}>{story['beginning.eyebrow']}</p>
            <h2 id="beginning-title">{story['beginning.title']}</h2>
          </div>
          <div className={`${s.chapterBody} ${s.reveal}`} data-reveal>
            <p>{story['beginning.paragraph1']}</p>
            <p>{story['beginning.paragraph2']}</p>
            <p>{story['beginning.paragraph3']}</p>
          </div>
        </section>

        <section className={s.growth} id="growth" aria-labelledby="growth-title">
          <div className={s.growthIntro}>
            <div className={`${s.growthHeading} ${s.reveal}`} data-reveal>
              <span className={s.growthNumber} aria-hidden="true">02</span>
              <p className={`${s.eyebrow} ${s.eyebrowLight}`}>{story['growth.eyebrow']}</p>
              <h2 id="growth-title">{story['growth.title']}</h2>
            </div>
            <div className={`${s.growthBody} ${s.reveal}`} data-reveal>
              <p>{story['growth.paragraph1']}</p>
              <p>{story['growth.paragraph2']}</p>
              <p>{story['growth.paragraph3']}</p>
            </div>
          </div>
          <div className={`${s.timeline} ${s.reveal}`} data-reveal aria-label="MZ Property growth timeline">
            <div><strong>{story['growth.milestone1Year']}</strong><span>{story['growth.milestone1Value']}</span><small>{story['growth.milestone1Note']}</small></div>
            <div><strong>{story['growth.milestone2Year']}</strong><span>{story['growth.milestone2Value']}</span><small>{story['growth.milestone2Note']}</small></div>
            <div><strong>{story['growth.milestone3Year']}</strong><span>{story['growth.milestone3Value']}</span><small>{story['growth.milestone3Note']}</small></div>
            <div><strong>{story['growth.milestone4Year']}</strong><span>{story['growth.milestone4Value']}</span><small>{story['growth.milestone4Note']}</small></div>
            <div><strong>{story['growth.milestone5Year']}</strong><span>{story['growth.milestone5Value']}</span><small>{story['growth.milestone5Note']}</small></div>
            <div><strong>{story['growth.milestone6Year']}</strong><span>{story['growth.milestone6Value']}</span><small>{story['growth.milestone6Note']}</small></div>
            <div className={s.timelineCurrent}><strong>{story['growth.milestone7Year']}</strong><span>{story['growth.milestone7Value']}</span><small>{story['growth.milestone7Note']}</small></div>
          </div>
          <StoryImage
            src={story['growth.image']}
            alt={story['growth.alt']}
            caption={story['growth.caption']}
            className={s.widePhoto}
          />
        </section>

        <section className={`${s.chapter} ${s.care}`} id="care" aria-labelledby="care-title">
          <div className={`${s.chapterNumber} ${s.reveal}`} data-reveal aria-hidden="true">03</div>
          <div className={`${s.chapterHeading} ${s.reveal}`} data-reveal>
            <p className={s.eyebrow}>{story['care.eyebrow']}</p>
            <h2 id="care-title">{story['care.title']}</h2>
          </div>
          <div className={`${s.chapterBody} ${s.reveal}`} data-reveal>
            <p>{story['care.paragraph1']}</p>
            <p>{story['care.paragraph2']}</p>
            <p>{story['care.paragraph3']}</p>
          </div>
          <StoryImage
            src={story['care.image']}
            alt={story['care.alt']}
            caption={story['care.caption']}
            className={s.carePhoto}
          />
        </section>

        <section className={s.lessons} id="lessons" aria-labelledby="lessons-title">
          <div className={s.lessonsVisual}>
            <StoryImage
              src={story['lessons.image']}
              alt={story['lessons.alt']}
              caption={story['lessons.caption']}
              className={s.portraitPhoto}
            />
            <blockquote className={`${s.pullQuote} ${s.reveal}`} data-reveal>{story['lessons.quote']}</blockquote>
          </div>
          <div className={`${s.lessonsCopy} ${s.reveal}`} data-reveal>
            <p className={s.eyebrow}>{story['lessons.eyebrow']}</p>
            <h2 id="lessons-title">{story['lessons.title']}</h2>
            <p>{story['lessons.paragraph1']}</p>
            <p>{story['lessons.paragraph2']}</p>
            <p>{story['lessons.paragraph3']}</p>
          </div>
        </section>

        <section className={s.contactCta} id="story-contact" aria-labelledby="story-contact-title">
          <p className={`${s.eyebrow} ${s.eyebrowLight} ${s.reveal}`} data-reveal>{story['contact.eyebrow']}</p>
          <h2 id="story-contact-title" className={s.reveal} data-reveal>{story['contact.title']}</h2>
          <p className={s.reveal} data-reveal>{story['contact.paragraph1']}</p>
          <a className={`ds-button ds-button--primary ${s.reveal}`} data-reveal href="/contact">{story['contact.button']} <span aria-hidden="true">→</span></a>
        </section>
      </main>
      <SiteFooter content={DEFAULT_HOMEPAGE_CONTENT} />
    </div>
  )
}
