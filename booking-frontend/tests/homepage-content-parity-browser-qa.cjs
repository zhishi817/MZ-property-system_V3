const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const { chromium } = require(path.resolve(__dirname, '../../backend/node_modules/playwright'))

const baseUrl = process.env.HOMEPAGE_QA_URL || 'http://127.0.0.1:3004'
const shotsDir = process.env.HOMEPAGE_QA_SHOTS_DIR || path.resolve(__dirname, '../test-results/homepage-content-parity')
const viewports = [
  { name: 'desktop', width: 1440, height: 900, reviewAuthor: 'Ben' },
  { name: 'mobile', width: 390, height: 844, reviewAuthor: 'Jacinda' },
]

const expectedTestimonials = [
  {
    author: 'Jacinda',
    body: 'What an amazing place to stay! Centrally located and within walking distance of everything I required! Ming was a wonderful host! Very helpful! I can’t wait to come back and stay again!',
  },
  {
    author: 'Justin',
    body: 'Very convenient, great amenities and communication from the host. The building is well maintained and would return anytime visiting Melbourne.',
  },
  {
    author: 'Ben',
    body: 'We stayed at 3 Airbnbs while in Melbourne and this was the best by far. Close to multiple tram stops, excellent accommodation with wonderful views — super responsive host and very good amenities in the house.',
  },
]

async function checkViewport(browser, config) {
  const context = await browser.newContext({
    viewport: { width: config.width, height: config.height },
    hasTouch: config.name === 'mobile',
    isMobile: config.name === 'mobile',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const pageErrors = []
  const consoleErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })

  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  const carousel = page.locator('#testimonials')
  await carousel.scrollIntoViewIfNeeded()

  for (const [index, expected] of expectedTestimonials.entries()) {
    await carousel.getByRole('button', { name: `Show testimonial ${index + 1}` }).click()
    const active = carousel.locator('[data-testimonial-slide][aria-hidden="false"]')
    await active.getByText(expected.author, { exact: true }).waitFor()
    assert.equal(await active.locator('p').textContent(), expected.body, `${config.name} ${expected.author} copy differs from production`)
    assert.equal(await active.locator('[aria-label="5 out of 5 stars"] img').count(), 5, `${config.name} ${expected.author} star count changed`)
  }

  const reviewIndex = expectedTestimonials.findIndex(({ author }) => author === config.reviewAuthor)
  await carousel.getByRole('button', { name: `Show testimonial ${reviewIndex + 1}` }).click()
  await carousel.locator('[data-testimonial-slide][aria-hidden="false"]').getByText(config.reviewAuthor, { exact: true }).waitFor()
  await carousel.screenshot({ path: path.join(shotsDir, `reviews-${config.name}.png`) })

  const contact = page.locator('#contact')
  await contact.scrollIntoViewIfNeeded()
  await page.waitForFunction(() => [...document.querySelectorAll('#contact [data-reveal]')]
    .every((element) => Number.parseFloat(getComputedStyle(element).opacity) > 0.98))
  const chatButton = contact.getByRole('button', { name: "Let's Chat!" })
  assert.equal(await chatButton.evaluate((button) => getComputedStyle(button).position), 'static', `${config.name} chat entry must remain inline after the form`)
  assert.equal(await contact.evaluate((section) => {
    const form = section.querySelector('form')
    const button = [...section.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === "Let's Chat!")
    return Boolean(form && button && (form.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING))
  }), true, `${config.name} chat entry is not after the contact form`)
  if (config.name === 'mobile') {
    await chatButton.scrollIntoViewIfNeeded()
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('#contact button')]
        .find((candidate) => candidate.textContent?.trim() === "Let's Chat!")
      if (!button) return
      const rect = button.getBoundingClientRect()
      window.scrollTo(0, window.scrollY + rect.bottom - window.innerHeight + 32)
    })
    await page.waitForTimeout(100)
    await page.screenshot({ path: path.join(shotsDir, 'letschat-mobile.png') })
  } else {
    await contact.screenshot({ path: path.join(shotsDir, 'letschat-desktop.png') })
  }

  await chatButton.click()
  const dialog = page.getByRole('dialog', { name: "We'd love to help." })
  await dialog.waitFor({ state: 'visible' })
  await dialog.getByText('This is a visual demo only and is not connected to a live support service. Please use the contact form so the MZ Property team can review your message.', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Return to the form' }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await chatButton.evaluate((button) => button === document.activeElement), true, `${config.name} chat close did not return focus to its trigger`)

  const overflow = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }))
  assert.ok(overflow.page <= overflow.viewport + 1, `${config.name} horizontal overflow: ${overflow.page} > ${overflow.viewport}`)
  assert.deepEqual(pageErrors, [], `${config.name} page errors: ${pageErrors.join(' | ')}`)
  assert.deepEqual(consoleErrors, [], `${config.name} console errors: ${consoleErrors.join(' | ')}`)
  await context.close()
}

async function main() {
  fs.mkdirSync(shotsDir, { recursive: true })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    for (const viewport of viewports) await checkViewport(browser, viewport)
    console.log(`homepage-content-parity-browser-qa: passed ${viewports.length} Chromium viewports`)
    console.log(`screenshots: ${shotsDir}`)
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
