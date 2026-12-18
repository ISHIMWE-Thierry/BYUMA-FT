/**
 * Drives the real app against the Firebase emulators and checks the things
 * that only a running system can answer: does an account get made, does an
 * expense reach Firestore, does it come back on another "phone", does the
 * old phone-only data get carried up, and do the rules keep one account out
 * of another's document.
 *
 *   firebase emulators:start --only auth,firestore
 *   node e2e-cloud.mjs
 */
import { chromium } from 'playwright'

const BASE = process.env.APP_URL || 'http://localhost:4173/Byuma-FT-Lite/'
const PROJECT = 'demo-byuma'
const REST = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`

let failures = 0
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`)
  if (!ok) failures++
}

// Start from nothing, so the run says the same thing every time.
await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`, {
  method: 'DELETE',
})
await fetch(
  `http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
  { method: 'DELETE' },
)

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
})

/** A fresh browser context is a fresh phone: no storage, no session. */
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

/** Someone new meets the intro before any account; Skip goes on to sign-up. */
async function pastIntro(page) {
  await page.waitForSelector('.tour-slide', { timeout: 15000 })
  await page.click('text=Skip')
  await page.waitForSelector('text=Track what you spend.')
}

async function signUp(page, name, email, pass, intro = pastIntro) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await intro(page)
  await page.click('text=Use email instead')
  await page.fill('input[placeholder="Name"]', name)
  await page.fill('input[placeholder="Email"]', email)
  await page.fill('input[placeholder="Password"]', pass)
  await page.click('text=Create account')
}

async function record(page, amount, method, note) {
  await page.click('.amount-display')
  await page.fill('input[aria-label="Amount"]', amount)
  await page.click(`.method-btn >> text=${method}`)
  if (note) await page.click(`.chip >> text=${note}`)
  await page.click('.cta')
  await page.waitForTimeout(200)
}

/**
 * Spent this month, as Analytics shows it. Home is the recorder and carries
 * no totals, so this steps over to Analytics, reads, and comes back.
 */
async function reveal(page) {
  await page.click('.tab >> text="Analytics"')
  await page.waitForSelector('.card-month .figure-42', { timeout: 15000 })
  const v = (await page.textContent('.card-month .figure-42')).trim()
  await page.click('.tab >> text="Home"')
  await page.waitForSelector('.amount-display', { timeout: 15000 })
  return v
}

/** Profile opens from the avatar at the top right of Home. */
async function openProfile(page) {
  await page.click('.tab >> text="Home"')
  await page.click('button[aria-label="Profile"]')
}

/**
 * Ask again until the answer is right or time is up. The app opens on the
 * phone's own copy and brings in the server's a moment later, so what
 * another phone did shows up shortly after opening, not at the first frame.
 */
async function until(get, ok, ms = 15000) {
  const end = Date.now() + ms
  let v = await get()
  while (!ok(v) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 250))
    v = await get()
  }
  return v
}

/** The amounts saved in one account's document, as the server has them. */
async function savedAmounts(uid) {
  const res = await fetch(`${REST}/users/${uid}`, { headers: { Authorization: 'Bearer owner' } })
  if (!res.ok) return []
  const d = await res.json()
  return (d.fields?.items?.arrayValue?.values ?? [])
    .map((v) => Number(v.mapValue.fields.amount.doubleValue ?? v.mapValue.fields.amount.integerValue))
    .sort((a, b) => a - b)
}

console.log('\n1. Sign up, record, and reach Firestore')
const alice = await phone()
// Alice walks the whole intro, to its last button.
await signUp(alice.page, 'Thierry', 'thierry@example.com', 'ubuzima2026', async (page) => {
  await page.waitForSelector('.tour-slide', { timeout: 15000 })
  check('someone new meets the intro before signing up', (await page.locator('text=Track what you spend.').count()) === 0)
  for (let k = 0; k < 3; k++) {
    await page.click('text=Next')
    await page.waitForTimeout(500)
  }
  await page.click('text=Get started')
  await page.waitForSelector('text=Track what you spend.')
  check('Get started leads on to sign-up', true)
})
await alice.page.waitForSelector('.amount-display', { timeout: 15000 })
check('the tour is not shown a second time after signing up', (await alice.page.locator('.tour-slide').count()) === 0)
await record(alice.page, '2400', 'Bank', 'Groceries')
await record(alice.page, '12500', 'Bank')
// The save is debounced; give it room to land.
await alice.page.waitForTimeout(2000)

const docs = await (
  await fetch(`${REST}/users`, { headers: { Authorization: 'Bearer owner' } })
).json()
const stored = docs.documents?.[0]
check('a users/{uid} document exists', !!stored, stored ? stored.name.split('/').pop() : 'none')
const items = stored?.fields?.items?.arrayValue?.values ?? []
check('both expenses are in it', items.length === 2, `${items.length} found`)
const amounts = items
  .map((v) => Number(v.mapValue.fields.amount.doubleValue ?? v.mapValue.fields.amount.integerValue))
  .sort((a, b) => a - b)
check('the amounts are right', JSON.stringify(amounts) === '[2400,12500]', amounts.join(', '))

console.log('\n2. The same account on a different phone')
const bob = await phone()
await bob.page.goto(BASE, { waitUntil: 'domcontentloaded' })
await pastIntro(bob.page)
await bob.page.click('text=Sign in')
await bob.page.waitForSelector('text=Welcome back.')
await bob.page.click('text=Use email instead')
await bob.page.fill('input[placeholder="Email"]', 'thierry@example.com')
await bob.page.fill('input[placeholder="Password"]', 'ubuzima2026')
await bob.page.click('.btn-primary >> text=Sign in')
await bob.page.waitForSelector('.amount-display', { timeout: 15000 })
const spent = await reveal(bob.page)
check('the expenses followed the account', spent.includes('14,900'), spent.trim())

console.log('\n3. An expense made on the second phone reaches the first')
await record(bob.page, '600', 'Cash')
await bob.page.waitForTimeout(2000)
await alice.page.reload({ waitUntil: 'domcontentloaded' })
await alice.page.waitForSelector('.amount-display', { timeout: 15000 })
const back = await until(() => reveal(alice.page), (v) => v.includes('15,500'))
check('the first phone sees it after a reload', back.includes('15,500'), back.trim())

console.log('\n4. Data from the phone-only version is carried up')
const old = await phone()
await old.page.goto(BASE, { waitUntil: 'domcontentloaded' })
// Plant exactly what an older build of the app would have left behind.
await old.page.evaluate(() => {
  localStorage.setItem(
    'byuma.accounts.v1',
    JSON.stringify([
      {
        id: 'legacy-1',
        name: 'Old',
        email: 'old@example.com',
        salt: 'x',
        hash: 'y',
        iterations: 210000,
        createdAt: Date.now(),
      },
    ]),
  )
  localStorage.setItem(
    'byuma.data.v1.legacy-1',
    JSON.stringify({
      items: [
        { id: 'a', amount: 7700, method: 'cash', note: 'Rent', cur: 'RWF', at: Date.now() },
      ],
      balances: { RWF: 500000 },
      selCurs: ['RWF'],
      mainCur: 'RWF',
    }),
  )
})
await signUp(old.page, 'Old', 'old@example.com', 'ubuzima2026')
// Someone with expenses already recorded is not new to the app, so the
// tour stays out of their way and they land straight on the money.
await old.page.waitForSelector('.amount-display', { timeout: 15000 })
check('a carried-up save skips the tour', (await old.page.locator('.tour-slide').count()) === 0)
const carried = await reveal(old.page)
check('the old expense survived the move', carried.includes('7,700'), carried.trim())
const cleaned = await old.page.evaluate(() => localStorage.getItem('byuma.accounts.v1'))
check('the phone-only copy was cleared afterwards', cleaned === null)

/** Finances' figures: Money in hand and the lines under it. */
const fin = async (page) => (await page.textContent('.card-balance')).replace(/\s+/g, ' ')

console.log('\n5. The balance, entered on Finances, and the spending since')
// A balance of 840,000 entered by hand becomes the balance; 900 recorded
// after it comes off; entering 800,000 later simply replaces it — no
// check-up is kept any more.
await bob.page.click('.tab >> text="Finances"')
await bob.page.waitForSelector('text=Update balance', { timeout: 10000 })
await bob.page.click('.card-footer-btn >> text=Update balance')
await bob.page.waitForSelector('input[aria-label="Cash balance"]', { timeout: 10000 })
await bob.page.fill('input[aria-label="Cash balance"]', '840000')
await bob.page.click('.btn-save')
await bob.page.waitForSelector('text=What you have', { timeout: 10000 })
await bob.page.waitForTimeout(1500)
const afterFirst = await fin(bob.page)
check('the entered balance becomes the balance', /840,000/.test(afterFirst), afterFirst.slice(0, 60))

await bob.page.click('.tab >> text="Home"')
await bob.page.waitForSelector('.amount-display')
await record(bob.page, '900', 'Cash')
await bob.page.click('.tab >> text="Finances"')
await bob.page.waitForSelector('text=Update balance', { timeout: 10000 })
const running = await fin(bob.page)
check('spending since comes off it', /839,100/.test(running), running.slice(0, 60))

await bob.page.click('.card-footer-btn >> text=Update balance')
await bob.page.waitForSelector('input[aria-label="Cash balance"]', { timeout: 10000 })
await bob.page.fill('input[aria-label="Cash balance"]', '800000')
await bob.page.click('.btn-save')
await bob.page.waitForSelector('text=What you have', { timeout: 10000 })
const second = await fin(bob.page)
check('a new balance simply replaces it', /800,000/.test(second), second.slice(0, 60))
await bob.page.waitForTimeout(1500)
const cuDoc = await (await fetch(`${REST}/users`, { headers: { Authorization: 'Bearer owner' } })).json()
const cuDiffs = (cuDoc.documents ?? [])
  .flatMap((d) => d.fields?.checkups?.arrayValue?.values ?? [])
  .map((v) => v.mapValue.fields.diff?.mapValue?.fields?.RWF)
  .filter(Boolean)
  .map((f) => Number(f?.integerValue ?? f?.doubleValue))
check('and no unrecorded difference is kept', cuDiffs.length === 0, cuDiffs.join(', ') || 'none')

console.log('\n6. Accounts for the balance, a started phase, income received, a way of paying hidden')
// An account named on the Balance screen holds part of the balance, in
// the one currency it is given: "Ziraat, RWF, 100,000".
await bob.page.click('.card-footer-btn >> text=Update balance')
await bob.page.waitForSelector('input[aria-label="Cash balance"]', { timeout: 10000 })
await bob.page.click('text=＋ Add an account')
await bob.page.fill('input[placeholder="What is it? Ziraat, Albaraka…"]', 'Ziraat')
// A new account holds the main currency, RWF, unless told otherwise.
await bob.page.click('text=Add account')
await bob.page.waitForSelector('input[aria-label="Ziraat balance"]', { timeout: 5000 })
check('a named account gets its own line', true)
await bob.page.fill('input[aria-label="Ziraat balance"]', '100000')
const together = (await bob.page.textContent('.bal-together')).replace(/\s+/g, ' ')
check('the lines add up before Save', /900,000/.test(together), together)
await bob.page.click('.btn-save')
await bob.page.waitForSelector('text=What you have', { timeout: 10000 })
await bob.page.waitForTimeout(300)
const withZiraat = await fin(bob.page)
check('the account is in the one balance', /900,000/.test(withZiraat), withZiraat.slice(0, 60))
// Analytics is about spending, phases last; the balance is not on it.
await bob.page.click('.tab >> text="Analytics"')
await bob.page.waitForSelector('text=Where the money went', { timeout: 10000 })
check('Analytics carries no balance card', (await bob.page.locator('.card-balance').count()) === 0)
const order = await bob.page.evaluate(() => {
  const labels = [...document.querySelectorAll('.section-label')].map((el) => el.textContent.trim())
  return labels.join(' > ')
})
check(
  'spending first, then days and months, phases last',
  order === 'How it was paid > By category > Day by day > Month by month > Phases',
  order,
)

// A phase started from History takes what is recorded from now on.
await bob.page.click('.tab >> text="History"')
await bob.page.waitForSelector('.phase-strip', { timeout: 10000 })
await bob.page.click('.phase-chip-add')
await bob.page.fill('.sel-name', 'Trip')
await bob.page.click('.sel-save')
await bob.page.waitForSelector('.phase-card', { timeout: 5000 })
check('a phase can be started from History', /Trip/.test(await bob.page.textContent('.phase-card')))

// A second phase with no end, while Trip runs, is refused; one drawn
// around past days is fine, and History opens on it.
const ymd = (daysAgo) => {
  const d = new Date(Date.now() - daysAgo * 864e5)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
await bob.page.click('.phase-chip-add')
await bob.page.fill('.sel-name', 'Semester')
await bob.page.click('.sel-save')
const refusal = (await bob.page.textContent('.new-phase .form-error')).replace(/\s+/g, ' ').trim()
check('only one phase runs at a time', /End Trip first/.test(refusal), refusal)
await bob.page.fill('input[aria-label="Phase start"]', ymd(60))
await bob.page.fill('input[aria-label="Phase end"]', ymd(30))
await bob.page.click('.sel-save')
await bob.page.waitForSelector('.phase-card >> text=Semester', { timeout: 5000 })
check('a past phase can be drawn by dates from History', true)
// Picking it keeps the whole timeline: today's expenses are still there,
// stepped back because they are outside it.
const rowsShown = await bob.page.locator('.tl-row').count()
const dimmed = await bob.page.locator('.tl-out-phase').count()
check('a picked phase keeps the whole timeline in view', rowsShown >= 4 && dimmed > 0, `${rowsShown} rows, ${dimmed} days dimmed`)
await bob.page.click('.phase-chip >> text=Trip')
await bob.page.waitForSelector('.phase-card >> text=Trip', { timeout: 5000 })
await bob.page.click('.tab >> text="Home"')
await bob.page.waitForSelector('.amount-display')
await record(bob.page, '5000', 'Bank')
await bob.page.click('.tab >> text="History"')
await bob.page.waitForSelector('.phase-strip', { timeout: 10000 })
// History still has Trip open from when it was started; tapping its chip
// again would close it.
if ((await bob.page.locator('.phase-card').count()) === 0) await bob.page.click('.phase-chip >> text=Trip')
await bob.page.waitForSelector('.phase-card', { timeout: 5000 })
const tripCard = (await bob.page.textContent('.phase-card')).replace(/\s+/g, ' ')
// A phase starts on a day, not at a moment: one begun today holds everything
// recorded today — the 2,400 + 12,500 + 600 + 900 from before and this 5,000.
check(
  'what is recorded while it runs falls into it',
  /21,400/.test(tripCard) && /5 expenses/.test(tripCard),
  tripCard.slice(0, 60),
)
// An expense added from the phase's card lands in it, on a day of it. A day
// outside the phase is refused — and the phase began today.
await bob.page.click('.phase-card-btn >> text=＋ Add')
await bob.page.waitForSelector('.phase-rec', { timeout: 5000 })
await bob.page.fill('.phase-rec input[aria-label="Amount"]', '700')
await bob.page.click('.phase-rec .editor-method >> text=Cash')
const yesterday = new Date(Date.now() - 864e5)
const pad = (n) => String(n).padStart(2, '0')
await bob.page.fill(
  '.phase-rec input[aria-label="Day"]',
  `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`,
)
await bob.page.click('text=Record into Trip')
await bob.page.waitForSelector('.phase-rec .form-error', { timeout: 5000 })
const dayErr = (await bob.page.textContent('.phase-rec .form-error')).replace(/\s+/g, ' ')
check('a day outside the phase is refused', /inside Trip/.test(dayErr), dayErr)
const todayKey = new Date()
await bob.page.fill(
  '.phase-rec input[aria-label="Day"]',
  `${todayKey.getFullYear()}-${pad(todayKey.getMonth() + 1)}-${pad(todayKey.getDate())}`,
)
await bob.page.click('text=Record into Trip')
await bob.page.waitForSelector('text=into Trip, today', { timeout: 5000 })
await bob.page.waitForTimeout(300)
const tripAfter = (await bob.page.textContent('.phase-card')).replace(/\s+/g, ' ')
check(
  'an expense added from the card is in the phase',
  /22,100/.test(tripAfter) && /6 expenses/.test(tripAfter),
  tripAfter.slice(0, 60),
)
// Out of the totals: Spent this month drops it, the graph keeps it. Every
// expense this month is in the phase, so the Home card has nothing to show.
await bob.page.click('.phase-card-btn >> text=Details')
await bob.page.waitForSelector('[aria-label="Count in totals"]', { timeout: 5000 })
await bob.page.click('[aria-label="Count in totals"]')
await bob.page.click('button[aria-label="Back"]')
await bob.page.waitForSelector('.phase-strip', { timeout: 10000 })
await bob.page.click('.tab >> text="Home"')
await bob.page.waitForSelector('.amount-display', { timeout: 10000 })
await bob.page.waitForTimeout(300)
check(
  'a phase left out of totals is not in Spent this month',
  (await reveal(bob.page)) === 'RWF 0',
)
// The day strip draws everything, so today's bar still carries the 22,100.
await bob.page.click('.tab >> text="Analytics"')
await bob.page.waitForSelector('.bar-col[aria-pressed="true"]', { timeout: 10000 })
const todayBar = (await bob.page.textContent('.bar-col[aria-pressed="true"]')).replace(/\s+/g, ' ')
check('but the graph still draws it', /22,100/.test(todayBar), todayBar)
const monthCard = (await bob.page.textContent('.card-month .figure-42')).trim()
check('while Spent this month leaves it out', monthCard === 'RWF 0', monthCard)

// Expected income, added from the one Add button; Received puts it in the balance.
await bob.page.click('.tab >> text="Finances"')
await bob.page.waitForSelector('text=Update balance', { timeout: 10000 })
await bob.page.click('.fp-add')
await bob.page.click('.fp-kind >> text=Expected income')
await bob.page.fill('input[aria-label="Income from"]', 'Salary')
await bob.page.fill('.fp-add-box input[aria-label="Amount"]', '50000')
await bob.page.click('.fp-add-box >> text=Add income')
await bob.page.waitForSelector('button[aria-label="Income Salary"]', { timeout: 5000 })
check('＋ Add takes expected income, and it is listed', true)
check('with no Received button showing until the row is tapped', (await bob.page.locator('button[aria-label="Received Salary"]').count()) === 0)
await bob.page.click('button[aria-label="Income Salary"]')
await bob.page.click('button[aria-label="Received Salary"]')
await bob.page.waitForSelector('button[aria-label="Income Salary"]', { state: 'detached', timeout: 5000 })
// A stray Received is taken back from the toast.
await bob.page.click('.toast-undo')
await bob.page.waitForSelector('button[aria-label="Income Salary"]', { timeout: 5000 })
check('Received can be undone from the toast', true)
await bob.page.click('button[aria-label="Income Salary"]')
await bob.page.click('button[aria-label="Received Salary"]')
await bob.page.waitForSelector('button[aria-label="Income Salary"]', { state: 'detached', timeout: 5000 })
// 900,000 entered, less the 5,000 and 700 recorded since, plus 50,000.
const withIncome = await fin(bob.page)
check('received income is in the balance', /944,300/.test(withIncome), withIncome.slice(0, 60))

// Money in, recorded straight from Home: in Recent, and in the balance.
await bob.page.click('.tab >> text="Home"')
await bob.page.click('text=Record income')
await bob.page.fill('input[aria-label="Income amount"]', '10000')
await bob.page.fill('input[aria-label="Where it came from"]', 'Client')
await bob.page.click('.recorder-income .editor-save')
await bob.page.waitForSelector('.recent-row >> text=Client', { timeout: 5000 })
check('income recorded on Home shows in Recent', true)
await bob.page.click('.tab >> text="Finances"')
await bob.page.waitForSelector('text=What you have', { timeout: 10000 })
const withRecorded = await fin(bob.page)
check('and it is in the balance', /954,300/.test(withRecorded), withRecorded.slice(0, 60))

// Finances is short now: no account list, Update balance inside the card.
const clean = await bob.page.evaluate(() => ({
  accounts: !!document.querySelector('.fp-acc') ||
    [...document.querySelectorAll('.section-label')].some((el) => /Accounts/.test(el.textContent)),
  update: !!document.querySelector('.card-balance .card-footer-btn'),
}))
check('Finances shows no account list', !clean.accounts)
check('and Update balance sits in the Money in hand card', clean.update)
const layout = await bob.page.evaluate(() => {
  const top = document.querySelector('.card-balance')?.textContent ?? ''
  const add = document.querySelector('.fp-add')
  const labels = [...document.querySelectorAll('.card-balance .label-sm, .card-balance .bal-label')].map((el) => el.textContent.trim())
  return {
    top: labels.join(' | '),
    sum: !!document.querySelector('.fp-sum') || /How it adds up/.test(document.body.textContent),
    add: !!add,
  }
})
check(
  'the big number is Money in hand; savings, planned spending and planned income are left out while zero',
  layout.top === 'Money in hand | Spendable | Total balance',
  layout.top,
)
check('and there is no breakdown card', !layout.sum && layout.add)

const card = async () => await fin(bob.page)
const add = async (kind) => {
  await bob.page.click('.fp-add')
  await bob.page.click(`.fp-kind >> text="${kind}"`)
}

// Money lent: out of the total, not spending; back as repaid.
await add('Money lent')
await bob.page.fill('input[aria-label="Lent to"]', 'Eric')
await bob.page.fill('input[aria-label="Amount lent"]', '20000')
await bob.page.click('.fp-form .pick-chip >> text=Cash')
await bob.page.click('.fp-form .editor-save')
await bob.page.waitForSelector('button[aria-label="Loan to Eric"]', { timeout: 5000 })
const afterLoan = await card()
check('lending takes it out of the balance', /934,300/.test(afterLoan), afterLoan.slice(0, 60))
check('but it is not spending', (await reveal(bob.page)) === 'RWF 0')
await bob.page.click('.tab >> text="Finances"')
await bob.page.click('button[aria-label="Loan to Eric"]')
await bob.page.fill('input[aria-label="Amount paid back"]', '5000')
await bob.page.click('.fp-form >> text=Paid back')
await bob.page.waitForSelector('button[aria-label="Loan to Eric"] >> text=of RWF 20,000', { timeout: 5000 })
const afterPart = await card()
check('a repayment comes back', /939,300/.test(afterPart), afterPart.slice(0, 60))
await bob.page.click('button[aria-label="Loan to Eric"]')
await bob.page.click('.fp-form >> text=Paid back')
await bob.page.waitForSelector('button[aria-label="Loan to Eric"]', { state: 'detached', timeout: 5000 })
const afterAll = await card()
check('and paid in full it is all back, and off the list', /954,300/.test(afterAll), afterAll.slice(0, 60))

// The fix: money lent before the balance was entered is already out of
// it. Recorded now, it is only tracked; the balance is not cut twice.
await add('Money lent')
await bob.page.fill('input[aria-label="Lent to"]', 'Jean')
await bob.page.fill('input[aria-label="Amount lent"]', '10000')
await bob.page.click('button[aria-label="Take it out of the balance"]')
await bob.page.click('.fp-form .editor-save')
await bob.page.waitForSelector('button[aria-label="Loan to Jean"]', { timeout: 5000 })
const oldLoan = await card()
check('a loan from before is tracked without cutting the balance', /Money in hand\s*RWF 954,300/.test(oldLoan), oldLoan.slice(0, 80))

// A debt: borrowed into Cash, so the balance goes up but spendable does not.
const spendOf = (t) => Number((t.match(/Spendable\s*RWF ([\d,]+)/) || [])[1]?.replace(/,/g, '') ?? NaN)
const spendBefore = spendOf(await card())
await add('Debt')
await bob.page.fill('input[aria-label="Owed to"]', 'Mugisha')
await bob.page.fill('input[aria-label="Amount owed"]', '30000')
await bob.page.click('.fp-form .pick-chip >> text=Cash')
await bob.page.click('.fp-form >> text=Add debt')
await bob.page.waitForSelector('button[aria-label="Debt to Mugisha"]', { timeout: 5000 })
const withDebt = await card()
check('a debt puts the money in the balance', /Money in hand\s*RWF 984,300/.test(withDebt), withDebt.slice(0, 80))
check('and is kept off spendable', /RWF 30,000 you owe/.test(await bob.page.textContent('.page')) && spendOf(withDebt) === spendBefore, `${spendBefore} → ${spendOf(withDebt)}`)
await bob.page.click('button[aria-label="Debt to Mugisha"]')
await bob.page.fill('input[aria-label="Amount paid"]', '10000')
await bob.page.click('.fp-form >> text="Paid"')
await bob.page.waitForSelector('button[aria-label="Debt to Mugisha"] >> text=of RWF 30,000', { timeout: 5000 })
const paidSome = await card()
check('paying it back takes it out of both', /Money in hand\s*RWF 974,300/.test(paidSome) && /RWF 20,000 you owe/.test(await bob.page.textContent('.page')), paidSome.slice(0, 120))

// A plan from the same button, with its priority.
await add('Plan')
await bob.page.fill('input[aria-label="Plan name"]', 'Rent')
await bob.page.fill('.fp-add-box input[aria-label="Amount"]', '100000')
await bob.page.click('.fp-add-box .prio-btn >> text=P2')
await bob.page.click('.fp-add-box >> text=Add plan')
await bob.page.waitForSelector('button[aria-label="Plan Rent"]', { timeout: 5000 })
const withPlan = await card()
check('＋ Add takes a plan, priority and all: half of a P2 comes off spendable', spendOf(paidSome) - spendOf(withPlan) === 50000, `${spendOf(paidSome)} → ${spendOf(withPlan)}`)
check('and it shows in full as planned spending', /Planned spending\s*RWF 100,000/.test(withPlan), withPlan.slice(0, 160))
await bob.page.click('button[aria-label="Plan Rent"]')
await bob.page.click('button[aria-label="Remove Rent"]')
await bob.page.click('.sheet-go')
await bob.page.waitForSelector('button[aria-label="Plan Rent"]', { state: 'detached', timeout: 5000 })
check('and a plan is removed from its own row', spendOf(await card()) === spendOf(paidSome))

// The safety net comes from the same Add button; the old fixed line is gone.
check('there is no fixed safety-net line', (await bob.page.locator('.fp-safety').count()) === 0 && (await bob.page.locator('button[aria-label="Safety net"]').count()) === 0)
await add('Safety net')
await bob.page.fill('input[aria-label="Safety net amount"]', '10000')
await bob.page.click('.fp-add-box >> text=Set safety net')
await bob.page.waitForSelector('button[aria-label="Safety net"]', { timeout: 5000 })
const withSafety = await card()
check('＋ Add sets the safety net, and 70% of it comes off spendable', spendOf(paidSome) - spendOf(withSafety) === 7000, `${spendOf(paidSome)} → ${spendOf(withSafety)}`)
await bob.page.click('button[aria-label="Safety net"]')
await bob.page.click('.plan-item .mini-form >> text=Remove')
await bob.page.waitForSelector('button[aria-label="Safety net"]', { state: 'detached', timeout: 5000 })
check('and it is removed from its own row', spendOf(await card()) === spendOf(paidSome))

// Paid: the plan becomes an expense, off the balance and into History.
const handOf = (t) => Number((t.match(/Money in hand\s*RWF ([\d,]+)/) || [])[1]?.replace(/,/g, '') ?? NaN)
await add('Plan')
await bob.page.fill('input[aria-label="Plan name"]', 'Phone bill')
await bob.page.fill('.fp-add-box input[aria-label="Amount"]', '5000')
await bob.page.click('.fp-add-box >> text=Add plan')
await bob.page.waitForSelector('button[aria-label="Plan Phone bill"]', { timeout: 5000 })
const beforePay = await card()
const payPhone = async () => {
  await bob.page.click('button[aria-label="Plan Phone bill"]')
  await bob.page.click('button[aria-label="Paid Phone bill"]')
  await bob.page.waitForSelector('button[aria-label="Plan Phone bill"]', { state: 'detached', timeout: 5000 })
}
await payPhone()
// A stray Paid is taken back from the toast: the plan returns, the money too.
await bob.page.click('.toast-undo')
await bob.page.waitForSelector('button[aria-label="Plan Phone bill"]', { timeout: 5000 })
check('Paid can be undone from the toast', handOf(await card()) === handOf(beforePay))
await payPhone()
const afterPay = await card()
check('a plan marked Paid comes off the list and its amount off the balance', handOf(beforePay) - handOf(afterPay) === 5000, `${handOf(beforePay)} → ${handOf(afterPay)}`)
check('and spendable stays put, the money having been set aside', spendOf(afterPay) === spendOf(beforePay), `${spendOf(beforePay)} → ${spendOf(afterPay)}`)

// One Cash, several currencies: a field for each under it.
const totalOf = async () => {
  const t = await card()
  return Number((t.match(/Money in hand\s*RWF ([\d,]+)/) || [])[1]?.replace(/,/g, '') ?? NaN)
}
const allOf = async () => {
  const t = await card()
  return Number((t.match(/Total balance\s*RWF ([\d,]+)/) || [])[1]?.replace(/,/g, '') ?? NaN)
}
await bob.page.click('.card-footer-btn >> text=Update balance')
await bob.page.click('button[aria-label="Change Cash"]')
await bob.page.click('.mini-form-card .pick-chip >> text=TL')
await bob.page.click('.mini-form-card >> text=Save changes')
await bob.page.waitForSelector('input[aria-label="Cash TL balance"]', { timeout: 5000 })
check('Cash can hold several currencies, a field each', (await bob.page.locator('input[aria-label="Cash RWF balance"]').count()) === 1)
await bob.page.fill('input[aria-label="Cash TL balance"]', '100')
await bob.page.click('.btn-save')
await bob.page.waitForSelector('text=What you have', { timeout: 10000 })
await bob.page.click('.card-footer-btn >> text=Update balance')
await bob.page.waitForSelector('input[aria-label="Cash TL balance"]', { timeout: 5000 })
const tlKept = await bob.page.inputValue('input[aria-label="Cash TL balance"]')
check('and keeps what each holds', /^100$/.test(tlKept.replace(/[^\d]/g, '')), tlKept)
await bob.page.click('button[aria-label="Back"]')
await bob.page.waitForSelector('text=What you have', { timeout: 10000 })

// An account left out of the total: still there, not counted.
const before = await totalOf()
const allBefore = await allOf()
await bob.page.click('.card-footer-btn >> text=Update balance')
await bob.page.click('button[aria-label="Change Ziraat"]')
await bob.page.click('.mini-form-card button[aria-label="Count in total balance"]')
await bob.page.click('.mini-form-card >> text=Save changes')
await bob.page.click('button[aria-label="Back"]')
await bob.page.waitForSelector('text=What you have', { timeout: 10000 })
const after = await totalOf()
check('an account switched out of the total leaves money in hand', before - after === 100000, `${before} → ${after}`)
const allAfter = await allOf()
check('and the total balance too', allBefore - allAfter === 100000, `${allBefore} → ${allAfter}`)
const spendNoSaving = spendOf(await card())

// A savings account, in its own group on Update balance.
await bob.page.click('.card-footer-btn >> text=Update balance')
check('but is still there to update', (await bob.page.locator('input[aria-label="Ziraat balance"]').count()) === 1)
await bob.page.click('text=＋ Add a savings account')
await bob.page.fill('.mini-form input.field', 'Equity Saving')
await bob.page.click('.mini-form >> text=Add savings')
await bob.page.waitForSelector('input[aria-label="Equity Saving balance"]', { timeout: 5000 })
const inSavings = await bob.page.evaluate(() => {
  const label = [...document.querySelectorAll('.section-label')].find((el) => el.textContent.trim() === 'Savings')
  const field = document.querySelector('input[aria-label="Equity Saving balance"]')
  return !!label && !!field && !!(label.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING)
})
check('savings sit in their own group', inSavings)
await bob.page.fill('input[aria-label="Equity Saving balance"]', '100000')
await bob.page.click('.btn-save')
await bob.page.waitForSelector('text=What you have', { timeout: 10000 })
const withSaving = await allOf()
// Savings are not money in hand: they have their own line, and the total
// balance is the two together.
const savingsOf = async () => {
  const t = await card()
  return Number((t.match(/Savings\s*RWF ([\d,]+)/) || [])[1]?.replace(/,/g, '') ?? NaN)
}
const inHandNow = await totalOf()
check('savings stay out of money in hand', inHandNow === after, `${after} → ${inHandNow}`)
check('and show on their own line', (await savingsOf()) === 100000, String(await savingsOf()))
check('the total balance is money in hand plus savings', withSaving === inHandNow + 100000, `${withSaving} = ${inHandNow} + 100000`)
const spendSaving = spendOf(await card())
check('savings count in spendable', spendSaving - spendNoSaving === 100000, `${spendNoSaving} → ${spendSaving}`)

// An account holding money can still change its currency: RWF swapped for
// USD carries the amount across, and the field follows.
await bob.page.click('.card-footer-btn >> text=Update balance')
await bob.page.click('button[aria-label="Change Equity Saving"]')
await bob.page.click('.mini-form-card .pick-chip >> text=USD')
await bob.page.click('.mini-form-card .pick-chip >> text=RWF')
await bob.page.click('.mini-form-card >> text=Save changes')
await bob.page.waitForSelector('.mini-form-card', { state: 'detached', timeout: 5000 })
const eqCur = (await bob.page.textContent('.bal-line:has(button[aria-label="Change Equity Saving"]) .bal-line-cur')).trim()
const eqVal = await bob.page.inputValue('input[aria-label="Equity Saving balance"]')
check('an account holding money can change its currency', eqCur === 'USD' && eqVal.replace(/\D/g, '') === '100000', `${eqCur} ${eqVal}`)

// …and can be removed, the confirm saying what it holds.
await bob.page.click('button[aria-label="Change Equity Saving"]')
await bob.page.click('button[aria-label="Remove Equity Saving"]')
await bob.page.waitForSelector('.sheet', { timeout: 5000 })
const sheet = (await bob.page.textContent('.sheet-body')).replace(/\s+/g, ' ')
check('an account holding money can be removed, after saying so', /USD 100,000/.test(sheet), sheet)
await bob.page.click('.sheet-go')
await bob.page.waitForSelector('input[aria-label="Equity Saving balance"]', { state: 'detached', timeout: 5000 })
await bob.page.click('button[aria-label="Back"]')
await bob.page.waitForSelector('text=What you have', { timeout: 10000 })
const afterRemove = await allOf()
check('and its money leaves the total with it', withSaving - afterRemove === 100000, `${withSaving} → ${afterRemove}`)

// Lending in another currency: Cash holds RWF and TL; lent in USD, it
// holds USD now too, and the loan is in USD.
await add('Money lent')
await bob.page.fill('input[aria-label="Lent to"]', 'Aline')
await bob.page.fill('input[aria-label="Amount lent"]', '5')
await bob.page.click('.fp-form .pick-chip >> text=Cash')
await bob.page.click('.fp-form .cur-opt >> text=USD')
await bob.page.click('.fp-form .editor-save')
await bob.page.waitForSelector('button[aria-label="Loan to Aline"]', { timeout: 5000 })
const aline = (await bob.page.textContent('button[aria-label="Loan to Aline"]')).replace(/\s+/g, ' ')
check('a loan can be in any currency', /USD 5/.test(aline), aline)
await bob.page.click('.card-footer-btn >> text=Update balance')
check('and the account takes that currency on', (await bob.page.locator('input[aria-label="Cash USD balance"]').count()) === 1)
await bob.page.click('button[aria-label="Back"]')
await bob.page.waitForSelector('text=What you have', { timeout: 10000 })

// A category renamed: the chip changes, and the expenses under it follow.
await openProfile(bob.page)
await bob.page.waitForSelector('.row-btn >> text=Categories', { timeout: 10000 })
await bob.page.click('.row-btn >> text=Categories')
await bob.page.waitForSelector('button[aria-label="Rename Groceries"]', { timeout: 10000 })
await bob.page.click('button[aria-label="Rename Groceries"]')
await bob.page.fill('.cat-edit input', 'Food shop')
await bob.page.click('.cat-edit .add-btn')
await bob.page.waitForSelector('button[aria-label="Rename Food shop"]', { timeout: 5000 })
check('a category can be renamed', (await bob.page.locator('button[aria-label="Rename Groceries"]').count()) === 0)
// Back to Profile, and back again to Home, where the tab bar is.
await bob.page.click('button[aria-label="Back"]')
await bob.page.waitForSelector('text=Ways of paying', { timeout: 10000 })
await bob.page.click('button[aria-label="Back"]')
await bob.page.click('.tab >> text="History"')
await bob.page.waitForSelector('.tl-row', { timeout: 10000 })
check(
  'and the expenses filed under it follow',
  (await bob.page.locator('.tl-note >> text="Food shop"').count()) === 1 &&
    (await bob.page.locator('.tl-note >> text="Groceries"').count()) === 0,
)

// History holds every movement of money, not only the expenses.
const notes = (await bob.page.locator('.tl-note').allTextContents()).map((t) => t.trim())
const has = (t) => notes.includes(t)
check('History shows a paid plan, tagged', (await bob.page.locator('.tl-note:has(.tl-tag) >> text=Phone bill').count()) === 1)
await bob.page.click('.tl-row:has(.tl-tag)')
check('and it can be put back as a plan from there', (await bob.page.locator('.editor-undo >> text=Not paid').count()) === 1)
await bob.page.click('.tl-row:has(.tl-tag)')
check(
  'and lending, borrowing and what was paid back',
  has('Lent to Eric') && has('Eric paid back') && has('Borrowed from Mugisha') && has('Paid back Mugisha'),
  notes.filter((t) => /Eric|Mugisha/.test(t)).join(' | '),
)
check('and income received', has('Salary'), notes.slice(0, 12).join(' | '))
check('and balance updates and savings', has('Balance updated') && has('Savings'), notes.filter((t) => /Balance|Savings/.test(t)).join(' | '))
check(
  'and the timeline has no rail down its side',
  (await bob.page.locator('.tl-dot, .tl-rule').count()) === 0,
)

// A way of paying kept off the recorder.
await openProfile(bob.page)
await bob.page.waitForSelector('text=Ways of paying', { timeout: 10000 })
await bob.page.click('button[aria-label="Hide MoMo"]')
await bob.page.click('button[aria-label="Back"]')
await bob.page.waitForSelector('.amount-display')
check('a hidden way of paying leaves the recorder', (await bob.page.locator('.method-btn >> text=MoMo').count()) === 0)
check('the others stay', (await bob.page.locator('.method-btn').count()) === 2)

console.log('\n7. Opening from the phone’s own copy')
// A person of their own, so nothing here moves the figures checked above.
const carol = await phone()
await signUp(carol.page, 'Merge', 'merge@example.com', 'ubuzima2026')
await carol.page.waitForSelector('.amount-display', { timeout: 10000 })
await record(carol.page, '1000', 'Cash')
await carol.page.waitForTimeout(2000)
// Their document is the one holding that 1,000.
const carolUid = await until(
  async () => {
    const all = await (await fetch(`${REST}/users`, { headers: { Authorization: 'Bearer owner' } })).json()
    const mine = (all.documents ?? []).find((d) =>
      (d.fields?.items?.arrayValue?.values ?? []).some(
        (v) => Number(v.mapValue.fields.amount.doubleValue ?? v.mapValue.fields.amount.integerValue) === 1000,
      ),
    )
    return mine ? mine.name.split('/').pop() : ''
  },
  (v) => !!v,
)

// With no internet at all, the saved money is on screen at once.
await carol.ctx.setOffline(true)
const t0 = Date.now()
await carol.page.reload({ waitUntil: 'domcontentloaded' })
await carol.page.waitForSelector('.amount-display', { timeout: 15000 })
const offlineMs = Date.now() - t0
const offlineFigure = await reveal(carol.page)
check(
  'with no internet it opens straight onto the saved money',
  offlineFigure.includes('1,000') && offlineMs < 5000,
  `${offlineMs} ms, ${offlineFigure}`,
)
await carol.ctx.setOffline(false)

// Another phone records while this one is closed. This one opens and
// records before the server has answered. Neither expense may be lost.
const dave = await phone()
await dave.page.goto(BASE, { waitUntil: 'domcontentloaded' })
await pastIntro(dave.page)
await dave.page.click('text=Sign in')
await dave.page.click('text=Use email instead')
await dave.page.fill('input[placeholder="Email"]', 'merge@example.com')
await dave.page.fill('input[placeholder="Password"]', 'ubuzima2026')
await dave.page.click('.btn-primary >> text=Sign in')
await dave.page.waitForSelector('.amount-display', { timeout: 15000 })
await record(dave.page, '333', 'Cash')
await until(() => savedAmounts(carolUid), (a) => a.includes(333))

// Hold the server's answer back for a moment, as a slow connection would.
await carol.ctx.route('http://127.0.0.1:8080/**', async (route) => {
  await new Promise((r) => setTimeout(r, 2500))
  await route.continue().catch(() => {})
})
await carol.page.reload({ waitUntil: 'domcontentloaded' })
await carol.page.waitForSelector('.amount-display', { timeout: 15000 })
await record(carol.page, '444', 'Cash')
await carol.ctx.unroute('http://127.0.0.1:8080/**')
const merged = await until(
  () => savedAmounts(carolUid),
  (a) => a.includes(333) && a.includes(444),
  30000,
)
check(
  'an expense recorded before the server answered is merged, not lost',
  JSON.stringify(merged) === '[333,444,1000]',
  merged.join(', '),
)
const carolSees = await until(() => reveal(carol.page), (v) => v.includes('1,777'))
check('and this phone shows both', carolSees.includes('1,777'), carolSees)
await dave.page.reload({ waitUntil: 'domcontentloaded' })
await dave.page.waitForSelector('.amount-display', { timeout: 15000 })
const daveSees = await until(() => reveal(dave.page), (v) => v.includes('1,777'))
check('and so does the other one', daveSees.includes('1,777'), daveSees)

// A phone updating from the version before: Firebase's copy is on it, the
// app's own is not yet. It opens on Firebase's, and keeps one for next time.
await dave.page.evaluate(() => {
  localStorage.removeItem('byuma.snapshot.meta.v1')
  localStorage.removeItem('byuma.snapshot.data.v1')
})
await dave.page.reload({ waitUntil: 'domcontentloaded' })
await dave.page.waitForSelector('.amount-display', { timeout: 20000 })
const upgraded = await until(() => reveal(dave.page), (v) => v.includes('1,777'))
check('a phone on the last version opens on its own data after the update', upgraded.includes('1,777'), upgraded)
const kept = await until(
  () => dave.page.evaluate(() => !!localStorage.getItem('byuma.snapshot.data.v1')),
  (v) => v,
  5000,
)
check('and keeps a copy for the next opening', kept)

// Signing out takes the phone's copy with it.
await openProfile(carol.page)
await carol.page.click('text=Sign out')
await carol.page.click('.sheet-go')
await carol.page.waitForSelector('text=Welcome back.', { timeout: 15000 })
const leftover = await carol.page.evaluate(() => localStorage.getItem('byuma.snapshot.data.v1'))
check('signing out leaves no copy of the money on the phone', leftover === null)
await carol.page.reload({ waitUntil: 'domcontentloaded' })
await carol.page.waitForSelector('text=Welcome back.', { timeout: 15000 })
check('and the next opening goes straight to sign-in', true)

console.log('\n8. The rules keep one account out of another')
const uid = stored?.name.split('/').pop()
const open = await fetch(`${REST}/users/${uid}`)
check('an unauthenticated read is refused', open.status === 403 || open.status === 401,
  'HTTP ' + open.status)

await browser.close()
console.log(failures ? `\n${failures} problem(s).\n` : '\nEverything checked out.\n')
process.exit(failures ? 1 : 0)
