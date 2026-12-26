/**
 * Sample data, for screenshots: Profile → Show sample data fills the app
 * with made-up money, and nothing done there reaches the account — not the
 * server, not the phone's own copy. Leaving puts the real account back.
 *
 *   firebase emulators:start --only auth,firestore
 *   node scripts/check-sample.mjs
 */
import { chromium } from 'playwright'

const BASE = process.env.APP_URL || 'http://localhost:4173/Byuma-FT-Lite/'
const PROJECT = 'demo-byuma'
const REST = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`
const OWNER = { headers: { Authorization: 'Bearer owner' } }

let failures = 0
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`)
  if (!ok) failures++
}

await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' })
await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {
  method: 'DELETE',
})

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })

async function phone() {
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => {
    console.log('  ! page error:', e.message)
    failures++
  })
  return { ctx, page }
}

async function record(page, amount, method) {
  await page.click('.amount-display')
  await page.fill('input[aria-label="Amount"]', amount)
  await page.click(`.method-btn >> text=${method}`)
  await page.click('.cta')
  await page.waitForTimeout(200)
}

async function spent(page) {
  await page.click('.tab >> text="Analytics"')
  await page.waitForSelector('.card-month .figure-42', { timeout: 15000 })
  const v = (await page.textContent('.card-month .figure-42')).trim()
  await page.click('.tab >> text="Home"')
  await page.waitForSelector('.amount-display', { timeout: 15000 })
  return v
}

async function openProfile(page) {
  if (await page.locator('.profile-name').count()) return
  // A screen under Profile has no tabs; its back arrow returns there.
  if (!(await page.locator('.tab').count())) {
    await page.click('button[aria-label="Back"]')
    await page.waitForTimeout(300)
    if (await page.locator('.profile-name').count()) return
  }
  await page.click('.tab >> text="Home"')
  await page.click('button[aria-label="Profile"]')
}

async function savedAmounts() {
  const all = await (await fetch(`${REST}/users`, OWNER)).json()
  const doc = all.documents?.[0]
  return (doc?.fields?.items?.arrayValue?.values ?? [])
    .map((v) => Number(v.mapValue.fields.amount.doubleValue ?? v.mapValue.fields.amount.integerValue))
    .sort((a, b) => a - b)
}

const snapshot = (page) => page.evaluate(() => localStorage.getItem('byuma.snapshot.data.v1'))

console.log('\n1. A real account with one expense')
const a = await phone()
await a.page.goto(BASE, { waitUntil: 'domcontentloaded' })
await a.page.waitForSelector('.tour-slide', { timeout: 15000 })
await a.page.click('text=Skip')
await a.page.click('text=Use email instead')
await a.page.fill('input[placeholder="Name"]', 'Thierry')
await a.page.fill('input[placeholder="Email"]', 'thierry@example.com')
await a.page.fill('input[placeholder="Password"]', 'ubuzima2026')
await a.page.click('text=Create account')
await a.page.waitForSelector('.amount-display', { timeout: 20000 })
await record(a.page, '500', 'Cash')
await a.page.waitForTimeout(2000)
check('the expense reached the server', JSON.stringify(await savedAmounts()) === '[500]')
const realSpent = await spent(a.page)
const realSnap = await snapshot(a.page)

console.log('\n2. Profile → Show sample data')
await openProfile(a.page)
await a.page.click('text=Show sample data')
await a.page.waitForURL(/\?sample/, { timeout: 15000 })
await a.page.waitForSelector('.amount-display', { timeout: 15000 })
check('opens straight on Home, no intro', (await a.page.locator('.tour-slide').count()) === 0)
const sampleSpent = await spent(a.page)
check('shows the sample month, not the account', sampleSpent !== realSpent, `${realSpent} → ${sampleSpent}`)
await a.page.click('.tab >> text="Finances"')
await a.page.waitForTimeout(400)
check('sample plans are there', (await a.page.locator('text=School fees').count()) > 0)
await a.page.click('.tab >> text="Home"')

console.log('\n3. Nothing done there is saved')
await record(a.page, '7777', 'Cash')
await openProfile(a.page)
await a.page.click('text=Name')
await a.page.waitForTimeout(300)
await a.page.fill('input[placeholder="Name"]', 'Somebody else').catch(() => {})
await a.page.click('.cta').catch(() => {})
await a.page.waitForTimeout(2500)
check('the server still holds only the real expense', JSON.stringify(await savedAmounts()) === '[500]')
check("the phone's own copy is untouched", (await snapshot(a.page)) === realSnap)

console.log('\n4. Leave sample data')
await openProfile(a.page)
await a.page.click('text=Leave sample data')
await a.page.waitForURL((u) => !u.search.includes('sample'), { timeout: 15000 })
await a.page.waitForSelector('.amount-display', { timeout: 20000 })
check('the real account is back', (await spent(a.page)) === realSpent)
await openProfile(a.page)
check('with its own name', (await a.page.textContent('.profile-name')).trim() === 'Thierry')

console.log('\n5. The link alone, on a phone with no account')
const b = await phone()
await b.page.goto(BASE + '?sample', { waitUntil: 'domcontentloaded' })
await b.page.waitForSelector('.amount-display', { timeout: 15000 })
check('opens on Home with sample data', (await spent(b.page)) === sampleSpent)
check('saves nothing to the phone', (await snapshot(b.page)) === null)

await browser.close()
console.log(failures ? `\n${failures} problem(s).` : '\nEverything checked out.')
process.exit(failures ? 1 : 0)
