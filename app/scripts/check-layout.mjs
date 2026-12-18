/**
 * Drives the built app on every phone we target and checks that nothing
 * overflows sideways. Writes a screenshot per screen per device.
 *
 *   npm run build && node scripts/check-layout.mjs
 */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const BASE = process.env.APP_URL || 'http://localhost:4173'
const OUT = process.env.SHOT_DIR || 'shots'

// Accounts are real and shared now, so each run signs up as somebody new
// rather than colliding with the last run's people.
const RUN = Date.now().toString(36)

const DEVICES = [
  { name: 'tecno-spark-7t', width: 360, height: 800, dpr: 2 },
  { name: 'iphone-14-pro', width: 393, height: 852, dpr: 3 },
  { name: 'iphone-15-pro', width: 393, height: 852, dpr: 3 },
  { name: 'iphone-17-pro-max', width: 440, height: 956, dpr: 3 },
]

mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH || undefined,
})

let failures = 0

/** Anything wider than the phone, or any text spilling out of its box. */
async function checkOverflow(page, device, screen) {
  const problems = await page.evaluate((deviceWidth) => {
    const out = []
    const doc = document.documentElement
    if (doc.scrollWidth > deviceWidth + 1) {
      out.push(`page scrolls sideways: ${doc.scrollWidth}px > ${deviceWidth}px`)
    }
    for (const el of document.querySelectorAll('.phone *')) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      if (r.right > deviceWidth + 1 || r.left < -1) {
        // A sideways scroller is allowed to hold wider content.
        let p = el.parentElement
        let inScroller = false
        while (p) {
          if (getComputedStyle(p).overflowX === 'auto') {
            inScroller = true
            break
          }
          p = p.parentElement
        }
        if (!inScroller) {
          out.push(
            `${el.className || el.tagName} sticks out: ${Math.round(r.left)}..${Math.round(r.right)}`,
          )
        }
      }
    }
    return out.slice(0, 6)
  }, device.width)

  if (problems.length) {
    failures++
    console.log(`  ✗ ${screen}`)
    for (const p of problems) console.log(`      ${p}`)
  } else {
    console.log(`  ✓ ${screen}`)
  }
}

async function shoot(page, device, screen) {
  await page.screenshot({ path: `${OUT}/${device.name}--${screen}.png` })
  await checkOverflow(page, device, screen)
}

for (const device of DEVICES) {
  console.log(`\n${device.name}  ${device.width}x${device.height} @${device.dpr}x`)
  const ctx = await browser.newContext({
    viewport: { width: device.width, height: device.height },
    deviceScaleFactor: device.dpr,
    isMobile: true,
    hasTouch: true,
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => {
    failures++
    console.log(`  ! page error: ${e.message}`)
  })

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'domcontentloaded' })

  // 1.1 The intro, before any account: first slide, one Next, the last
  // slide's Get started, then sign-up
  await page.waitForSelector('.tour-slide', { timeout: 8000 })
  await page.waitForTimeout(700)
  await shoot(page, device, '1.0-intro')
  await page.click('text=Next')
  await page.waitForTimeout(600)
  await shoot(page, device, '1.0-intro-2')
  for (let k = 0; k < 2; k++) {
    await page.click('text=Next')
    await page.waitForTimeout(600)
  }
  await shoot(page, device, '1.0-intro-last')
  await page.click('text=Get started')
  await page.waitForSelector('text=Track what you spend.')
  await shoot(page, device, '1.1-signup')

  await page.click('text=Use email instead')
  await page.fill('input[placeholder="Name"]', 'Thierry')
  await page.fill('input[placeholder="Email"]', `thierry+${RUN}-${device.name}@example.com`)
  await page.fill('input[placeholder="Password"]', 'ubuzima2026')
  await page.click('text=Create account')

  // The intro was the tour, so a new account goes straight to the money.
  // The recorder is where a fresh account lands.
  await page.waitForSelector('.tabbar', { timeout: 8000 })
  await page.waitForTimeout(400)
  await shoot(page, device, '1.3-add-fresh')

  // 1.3 Nothing recorded yet — the empty state lives on its own tab now
  await page.click('.tab >> text="History"')
  await page.waitForSelector('text=Nothing here yet', { timeout: 8000 })
  await page.waitForTimeout(400)
  await shoot(page, device, '1.3-empty')
  await page.click('.tab >> text="Home"')
  await page.waitForSelector('.recorder')

  // 2.1 Record an expense — the amount is typed on the phone's own keyboard.
  // While it is, the tab bar steps out of the way so the keyboard cannot
  // cover the ways of paying; it is back once a way of paying is tapped.
  await page.click('.amount-display')
  await page.fill('input[aria-label="Amount"]', '2400')
  await page.waitForTimeout(150)
  await shoot(page, device, '2.1-amount')
  if ((await page.locator('.tabbar').count()) !== 0) {
    failures++
    console.log('  ✗ the tab bar stays up while the amount is typed')
  }
  await page.click('.method-btn >> text=Bank')
  await page.click('.chip >> text=Groceries')
  await page.waitForSelector('.tabbar', { timeout: 3000 })
  await shoot(page, device, '2.1-typing')
  await page.click('.cta')
  await page.waitForTimeout(300)

  // A few more, so the charts have something to draw and the home screen has
  // more than the three it shows — which is what puts "More" on the card.
  for (const [amount, method] of [
    ['850', 'Cash'],
    ['12500', 'Bank'],
    ['3200', 'Cash'],
  ]) {
    await page.click('.amount-display')
    await page.fill('input[aria-label="Amount"]', amount)
    await page.click(`.method-btn >> text=${method}`)
    await page.click('.cta')
  }
  await page.waitForTimeout(300)
  await shoot(page, device, '2.1-home-top')
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 99999))
  await page.waitForTimeout(200)
  await shoot(page, device, '2.1-home')
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 0))

  // A new category, named right on Home: Record has to stay in view.
  await page.click('.amount-display')
  await page.fill('input[aria-label="Amount"]', '1500')
  await page.click('.method-btn >> text=Cash')
  await page.click('button[aria-label="New category"]')
  await page.fill('.note-field', 'Books')
  await page.waitForTimeout(400)
  await shoot(page, device, '2.2-new-category')
  const ctaBox = await page.locator('.cta').boundingBox()
  if (!ctaBox || ctaBox.y + ctaBox.height > device.height) {
    failures++
    console.log('  ✗ Record is out of view while a new category is typed')
  }
  await page.click('.cta')
  await page.waitForTimeout(300)
  if ((await page.locator('.chip >> text=Books').count()) === 0) {
    failures++
    console.log('  ✗ the new category is not on the chips after recording')
  }

  // Money in, from the quiet link under the recorder.
  await page.click('text=Record income')
  await page.waitForTimeout(700)
  await page.fill('input[aria-label="Income amount"]', '50000')
  await page.fill('input[aria-label="Where it came from"]', 'Salary')
  await shoot(page, device, '2.3-income')
  await page.click('.recorder-income .editor-save')
  await page.waitForTimeout(300)
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 99999))
  await page.waitForTimeout(200)
  await shoot(page, device, '2.3-home-with-income')
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 0))

  // the history tab, and one row's editor
  await page.click('.tab >> text="History"')
  await page.waitForSelector('.tl-row')
  await shoot(page, device, '2.4-history')
  await page.click('.tl-row:not(.tl-row-static)')
  await page.waitForSelector('.editor')
  await shoot(page, device, '2.4-history-editor')
  await page.click('.editor-cancel')

  // 3.1 Analytics
  await page.click('.tab >> text="Analytics"')
  await page.waitForSelector('text=Where the money went')
  await shoot(page, device, '3.1-stats')

  // the eye hides the totals on Analytics
  await page.click('.eye-btn')
  await page.waitForTimeout(200)
  await shoot(page, device, '3.1-stats-hidden')
  await page.click('.eye-btn')

  // the phone's back key walks back to home instead of leaving the app
  await page.evaluate(() => history.back())
  await page.waitForTimeout(300)
  // 3.5 Finances, before any balance
  await page.click('.tab >> text="Finances"')
  await page.waitForSelector('text=What you have')
  await shoot(page, device, '3.5-finances')

  // 3.2 Update balance
  await page.click('text=Update balance')
  await page.waitForSelector('text=What do you have now?')
  // One line per account, each in its own currency.
  await page.fill('input[aria-label="Cash balance"]', '840000')
  await shoot(page, device, '3.2-balance')
  await page.click('.btn-save')
  await page.waitForSelector('text=What you have', { timeout: 8000 })

  // 3.3 A P1 plan, a safety net and counted income, all from ＋ Add
  await page.click('.fp-add')
  await page.click('.fp-kind >> text="Plan"')
  await page.fill('input[aria-label="Plan name"]', 'Rent')
  await page.fill('.fp-add-box input[aria-label="Amount"]', '460000')
  await shoot(page, device, '3.3-plan-form')
  await page.click('.fp-add-box >> text=Add plan')
  await page.waitForSelector('button[aria-label="Plan Rent"]')

  await page.click('.fp-add')
  await page.click('.fp-kind >> text="Safety net"')
  await page.fill('input[aria-label="Safety net amount"]', '140000')
  await shoot(page, device, '3.3-safety-form')
  await page.click('.fp-add-box >> text=Set safety net')
  await page.waitForSelector('button[aria-label="Safety net"]')

  await page.click('.fp-add')
  await page.click('.fp-kind >> text="Expected income"')
  await page.fill('input[aria-label="Income from"]', 'Salary')
  await page.fill('.fp-add-box input[aria-label="Amount"]', '300000')
  await page.click('.fp-add-box button[aria-label="Count it in already"]')
  await page.click('.fp-add-box >> text=Add income')
  await page.waitForSelector('button[aria-label="Income Salary"]')

  // Tapping a plan offers Paid, Edit and the bin; Edit drops the form in.
  await page.click('button[aria-label="Plan Rent"]')
  await page.waitForSelector('.row-actions')
  await page.waitForTimeout(400)
  await shoot(page, device, '3.3-plan-actions')
  await page.click('button[aria-label="Edit Rent"]')
  await page.waitForSelector('.plan-item .mini-form')
  await shoot(page, device, '3.3-plan-edit')
  // The whole open form, and the space between it and the row after.
  await page.evaluate(() => document.querySelector('.plan-item.is-open .form-actions').scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(250)
  await shoot(page, device, '3.3-plan-edit-form')
  await page.click('button[aria-label="Plan Rent"]')  // tapping the row again folds it
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 0))
  await page.waitForTimeout(300)
  await shoot(page, device, '3.5-finances-with-plans')
  // The one Add button: the choice, then a form per kind.
  await page.click('.fp-add')
  await shoot(page, device, '3.6-add-choice')
  await page.click('.fp-kind >> text="Plan"')
  await page.fill('input[aria-label="Plan name"]', 'School fees')
  await shoot(page, device, '3.6-add-plan')
  await page.click('.fp-add-box >> text=Cancel')
  await page.click('.fp-add')
  await page.click('.fp-kind >> text="Money lent"')
  await page.fill('input[aria-label="Lent to"]', 'Eric')
  await page.fill('input[aria-label="Amount lent"]', '20000')
  await shoot(page, device, '3.6-lend-form')
  await page.click('.fp-form .editor-save')
  await page.waitForSelector('button[aria-label="Loan to Eric"]')
  await page.click('.fp-add')
  await page.click('.fp-kind >> text="Debt"')
  await page.fill('input[aria-label="Owed to"]', 'Mugisha')
  await page.fill('input[aria-label="Amount owed"]', '30000')
  await page.click('button[aria-label="Add it to the balance"]')
  await shoot(page, device, '3.6-debt-form')
  await page.click('.fp-form >> text=Add debt')
  await page.waitForSelector('button[aria-label="Debt to Mugisha"]')
  await page.waitForTimeout(300)
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 99999))
  await page.waitForTimeout(250)
  await shoot(page, device, '3.6-finances-bottom')
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 0))
  // History holds the loan and the debt too, beside the expenses.
  await page.click('.tab >> text="History"')
  await page.waitForSelector('.tl-note >> text=Borrowed from Mugisha')
  await page.waitForTimeout(300)
  await shoot(page, device, '3.7-history-everything')
  await page.click('.tab >> text="Finances"')
  await page.waitForSelector('text=What you have')

  // Analytics with some history: overview, breakdowns, months, phases
  await page.click('.tab >> text="Analytics"')
  await page.waitForSelector('text=Where the money went')
  await page.waitForTimeout(300)
  await shoot(page, device, '3.1-stats-with-data')
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 99999))
  await page.waitForTimeout(250)
  await shoot(page, device, '3.1-stats-bottom')
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 0))

  // the day-by-day graph behind the Graph toggle
  await page.click('.seg-btn >> text=Graph')
  await page.waitForSelector('.day-scroll-line')
  await shoot(page, device, '3.1-stats-graph')
  await page.click('.seg-btn >> text=Bars')

  // 4.1 Profile
  await page.click('.tab >> text="Home"')
  await page.click('button[aria-label="Profile"]')
  await page.waitForSelector('text=Main currency')
  await shoot(page, device, '4.1-profile')

  // 3.4 Currencies
  await page.click('.row-btn >> text=Currencies')
  await page.waitForSelector('text=Rates are estimates. Edit any.')
  await shoot(page, device, '3.4-currencies')
  await page.click('button[aria-label="Back"]')

  // 2.2 Categories
  await page.click('.row-btn >> text=Categories')
  await page.waitForSelector('input[placeholder="New category"]')
  await shoot(page, device, '2.2-categories')
  // Tapping a name opens it for renaming; the expenses under it follow.
  await page.click('button[aria-label="Rename Groceries"]')
  await page.waitForSelector('.cat-edit', { timeout: 8000 })
  await page.fill('.cat-edit input', 'Food shop')
  await shoot(page, device, '2.2-category-rename')
  await page.click('.cat-edit-cancel')
  await page.click('button[aria-label="Back"]')
  // Profile is stepped into from Home, so Back from it is Home again.
  await page.waitForSelector('text=Main currency')
  await page.click('button[aria-label="Back"]')

  // 6.1 Accounts, on the Balance screen: one line each — Albaraka, TL, 700
  await page.click('.tab >> text="Finances"')
  await page.waitForSelector('text=What you have')
  await page.click('text=Update balance')
  await page.waitForSelector('text=What do you have now?')
  await page.click('text=＋ Add an account')
  await page.fill('input[placeholder="What is it? Ziraat, Albaraka…"]', 'Albaraka')
  // Albaraka holds TL only: TL on, RWF off.
  await page.click('.mini-form .pick-chip >> text=TL')
  await page.click('.mini-form .pick-chip >> text=RWF')
  await shoot(page, device, '6.1-account-form')
  await page.click('text=Add account')
  await page.waitForSelector('input[aria-label="Albaraka balance"]', { timeout: 8000 })
  await page.fill('input[aria-label="Albaraka balance"]', '700')
  await shoot(page, device, '6.1-balance-accounts')
  // Tapping a name opens it for changing, with Remove beside Save.
  await page.click('button[aria-label="Change Albaraka"]')
  await page.waitForSelector('.mini-form-card', { timeout: 8000 })
  await shoot(page, device, '6.2-account-change')
  await page.click('.mini-form-card >> text=Cancel')
  // Cash holds RWF, TL and USD: a field for each, under it.
  await page.click('button[aria-label="Change Cash"]')
  await page.click('.mini-form-card .pick-chip >> text=TL')
  await page.click('.mini-form-card .pick-chip >> text=USD')
  await page.click('.mini-form-card >> text=Save changes')
  await page.waitForSelector('input[aria-label="Cash TL balance"]', { timeout: 8000 })
  await page.fill('input[aria-label="Cash TL balance"]', '40')
  await shoot(page, device, '6.2-cash-currencies')
  // A savings account, from its own link.
  await page.click('text=＋ Add a savings account')
  await page.fill('.mini-form input.field', 'Equity Saving')
  await shoot(page, device, '6.2-savings-form')
  await page.click('.mini-form >> text=Add savings')
  await page.waitForSelector('input[aria-label="Equity Saving balance"]', { timeout: 8000 })
  // A new balance simply replaces the old one.
  await page.fill('input[aria-label="Cash RWF balance"]', '800000')
  await page.click('.btn-save')
  await page.waitForSelector('text=What you have', { timeout: 8000 })

  // 6.4 A phase started from History, an expense added into it, and read on its own
  await page.click('.tab >> text="History"')
  await page.waitForSelector('.phase-strip', { timeout: 8000 })
  await page.click('.phase-chip-add')
  await page.fill('.sel-name', 'Rwanda')
  await shoot(page, device, '6.4-phase-start')
  await page.click('.sel-save')
  await page.waitForSelector('.phase-card', { timeout: 8000 })
  await shoot(page, device, '6.4-history-phase')
  // Scrolled: the summary stays pinned over the timeline.
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 99999))
  await page.waitForTimeout(250)
  await shoot(page, device, '6.4-history-pinned')
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 0))
  await page.click('.phase-card-btn >> text=＋ Add')
  await page.waitForSelector('.phase-rec', { timeout: 8000 })
  await page.fill('.phase-rec input[aria-label="Amount"]', '700')
  await page.click('.phase-rec .editor-method >> text=Cash')
  await shoot(page, device, '6.4-phase-add')
  await page.click('text=Record into Rwanda')
  await page.waitForTimeout(400)
  await page.click('.phase-card-btn >> text=Details')
  await page.waitForSelector('text=Spent in this phase', { timeout: 8000 })
  await shoot(page, device, '6.5-phase')
  await page.click('button[aria-label="Back"]')
  await page.waitForSelector('.phase-strip', { timeout: 8000 })

  // 6.6 Ways of paying and reminders, in Profile
  await page.click('.tab >> text="Home"')
  await page.click('button[aria-label="Profile"]')
  await page.waitForSelector('text=Ways of paying')
  await page.click('button[aria-label="Hide MoMo"]')
  await page.waitForTimeout(300)
  await shoot(page, device, '6.6-profile-methods')
  // Show cents: the switch takes, and the setting is kept.
  await page.click('button[aria-label="Show cents"]')
  await page.waitForTimeout(200)
  if ((await page.getAttribute('button[aria-label="Show cents"]', 'aria-checked')) !== 'true') {
    failures++
    console.log('  ✗ Show cents does not switch on')
  }
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 99999))
  await page.waitForTimeout(200)
  await shoot(page, device, '6.7-profile-settings')
  await page.evaluate(() => document.querySelector('.scroll').scrollTo(0, 0))

  // 5.1 Confirm sheet
  await page.click('text=Sign out')
  await page.waitForSelector('text=You will need your password to get back in.')
  await shoot(page, device, '5.1-confirm')
  await page.click('.sheet-cancel')

  // 4.4 Change password (the strength meter)
  await page.click('.row-btn >> text=Password')
  await page.fill('input[placeholder="New password"]', 'abc123!@#')
  await shoot(page, device, '4.4-password')

  await ctx.close()
}

await browser.close()

console.log(failures ? `\n${failures} problem(s) found.` : '\nNo layout problems found.')
process.exit(failures ? 1 : 0)
