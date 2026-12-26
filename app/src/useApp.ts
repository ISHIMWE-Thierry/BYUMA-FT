import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  Account,
  Checkup,
  Phase,
  User,
  ConfirmState,
  Expense,
  Income,
  Loan,
  Method,
  Plan,
  Prio,
  Screen,
  Settings,
  ToastState,
  UserData,
} from './types'
import { clean, fmt as fmtMoney, toNumber } from './lib/money'
import { BASE_CURS, convert, estRate, fetchRates, withRate } from './lib/rates'
import {
  countedIncome,
  countedItems,
  debtsTake,
  dueSoon,
  p1Shortfall,
  plansTake,
  recentCats,
  safetyTake,
  owed,
  shortDate,
  streaks,
  totalBalance,
} from './lib/calc'
import { passkeyAvailable, registerPasskey, verifyPasskey } from './lib/passkey'
import {
  clearLegacyFor,
  clearPasskeyId,
  freshData,
  METHODS,
  METHOD_NAME,
  loadPasskeyId,
  newId,
  normalise,
  rememberCategory,
  renameCategory,
  savePasskeyId,
} from './lib/storage'
import { isConfigured, live } from './lib/firebase'
import { askPeriodicChecks, askToRemind, handToWorker, nudgeWorker, remindNow } from './lib/remind'
import { deleteCloud, loadCloud, localDataFor, saveCloud } from './lib/cloud'
import {
  clearSnapshot,
  introSeen,
  markIntroSeen,
  markSignedOut,
  readSnapshot,
  wasSignedOut,
  writeSnapshot,
  writeSnapshotMeta,
} from './lib/snapshot'
import { reconcile, type CloudCopy } from './lib/sync'
import { isSample, sampleData, sampleUrl, SAMPLE_USER } from './lib/sample'
// Only the type: the Firebase code itself arrives through live().
import type { User as FbUser } from 'firebase/auth'

/**
 * Opened with ?sample: made-up data for screenshots. The account is never
 * touched — Firebase is not started, and nothing is saved anywhere.
 */
const SAMPLE = isSample()

/** How long each consequential action holds the freeze, from the spec. */
const FREEZE = {
  signup: 1100,
  signin: 1000,
  saveName: 700,
  saveEmail: 900,
  savePassword: 1000,
  unlock: 700,
  resetPassword: 900,
  erase: 1200,
  saveBalance: 800,
  deleteOne: 600,
  deleteAll: 1200,
  signOut: 1100,
  retry: 900,
} as const

/** Today as yyyy-mm-dd in the phone's own timezone, for a date input. */
export function today(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Turn a picked day into a timestamp. Today keeps the current time so the
 * newest expense still sorts to the top; any other day lands at midday, far
 * enough from either midnight that a timezone will not shunt it into the
 * neighbouring day.
 */
/** A timestamp as yyyy-mm-dd, for filling a date input. */
export function dayInput(at: number): string {
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function atOn(day: string, now: number = Date.now()): number {
  if (!day) return now
  if (day === today()) return now
  const [y, m, d] = day.split('-').map(Number)
  if (!y || !m || !d) return now
  return new Date(y, m - 1, d, 12, 0, 0, 0).getTime()
}

const emailOk = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim())

/**
 * Firebase speaks in codes; the app speaks in sentences. Anything not named
 * here falls back to a plain line rather than showing a raw code.
 */
function authMessage(err: unknown): string {
  const code = (err as { code?: string })?.code ?? ''
  switch (code) {
    case 'auth/email-already-in-use':
      return 'That email already has an account.'
    case 'auth/invalid-email':
      return 'That email does not look right.'
    case 'auth/weak-password':
      return 'Use at least 8 characters.'
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Wrong email or password.'
    case 'auth/too-many-requests':
      return 'Too many tries. Wait a minute and try again.'
    case 'auth/network-request-failed':
      return 'No internet. Connect and try again.'
    case 'auth/requires-recent-login':
      return 'Sign out and back in first, then try again.'
    case 'auth/unauthorized-domain':
      // The app is being served from an address Firebase has not been told
      // about — say which, because the fix is to add exactly that one under
      // Authentication → Settings → Authorized domains.
      return 'This address is not allowed by Firebase yet: ' + location.hostname
    case 'auth/operation-not-allowed':
      return 'Email sign-in is switched off in Firebase.'
    default:
      return 'That did not work. Try again.'
  }
}

/** The Firebase user as the app holds it, plus this phone's passkey. */
function userFrom(user: FbUser): User {
  return {
    id: user.uid,
    name: user.displayName || (user.email ?? '').split('@')[0] || 'You',
    email: user.email ?? '',
    createdAt: Date.parse(user.metadata.creationTime ?? '') || Date.now(),
    passkeyId: loadPasskeyId(user.uid),
  }
}

/**
 * An expense being added straight into a phase, on a day of that phase.
 * The day is the guide: it starts inside the phase and is held there.
 */
export interface PhaseRec {
  phaseId: string
  amt: string
  method: Method | null
  note: string
  /** yyyy-mm-dd, between the phase's first day and its last (or today). */
  day: string
}

/** A plan or income being typed. id is null while it is a new one. */
export interface PlanForm {
  id: string | null
  name: string
  amt: string
  cur: string
  prio: Prio
  date: string
}

export interface IncomeForm {
  id: string | null
  name: string
  amt: string
  cur: string
  date: string
  counted: boolean
}

export interface AccForm {
  id: string | null
  name: string
  kind: Method
  /** The currencies it holds, the main one first. */
  curs: string[]
  savings: boolean
  /** Counted in the total balance (on unless switched off). */
  counted: boolean
}

/** Money lent or borrowed: who, how much, through which account. */
export interface LoanForm {
  person: string
  amt: string
  accountId: string
  /** Which currency it is in; the account takes it on if new to it. */
  cur: string
  /** Borrowed by you: a debt. */
  owe: boolean
  /** It moves through the account now, rather than already being in the balance. */
  moves: boolean
}

/** What the one Add button on Finances can add. */
export type AddKind = 'plan' | 'income' | 'lent' | 'debt' | 'safety'

export interface PhaseForm {
  id: string | null
  name: string
  from: string
  to: string
}

/** Screens the phone's back button leaves the app from, not walks back from. */
const ROOTS: Screen[] = ['home', 'signin', 'signup', 'error']

/** Screens that belong to nobody being signed in. */
const SIGNED_OUT: Screen[] = ['signin', 'signup', 'forgot']

/**
 * The app opens on the phone's copy before Firebase has confirmed the
 * sign-in. Changing the account itself has to wait for that confirmation,
 * which is seconds at most.
 */
const NOT_YET = 'Still connecting to your account. Try again in a moment.'

/** Where a signed-in person lands: the tour once, then the lock or the money. */
function landing(d: UserData, passkeyId?: string): Screen {
  return !d.settings.seenTour ? 'tour' : passkeyId ? 'lock' : 'home'
}

interface Boot {
  user: User | null
  data: UserData
  ready: boolean
  screen: Screen
  base: number
  pending: boolean
  deleted: string[]
}

/**
 * How the app opens, decided from the phone alone and at once.
 *
 *   - the last session's copy is here → open straight onto it; Firebase
 *     confirms the sign-in and brings the data up to date behind it;
 *   - this phone last saw nobody signed in → the sign-in screen, at once;
 *   - neither (first run, or the copy was lost) → wait for Firebase, as the
 *     app always used to.
 */
function bootFromPhone(): Boot {
  const blank: Boot = {
    user: null,
    data: freshData(),
    ready: false,
    // Someone new to the app meets the intro before any account is asked for.
    screen: introSeen() ? 'signup' : 'tour',
    base: 0,
    pending: false,
    deleted: [],
  }
  if (SAMPLE) {
    return { ...blank, user: SAMPLE_USER, data: sampleData(), ready: true, screen: 'home' }
  }
  if (!isConfigured) return blank
  const snap = readSnapshot()
  if (snap) {
    const passkeyId = loadPasskeyId(snap.meta.user.id)
    const data = normalise(snap.data as Partial<UserData>)
    return {
      user: { ...snap.meta.user, passkeyId },
      data,
      ready: true,
      screen: landing(data, passkeyId),
      base: snap.meta.base,
      pending: snap.meta.pending,
      deleted: snap.meta.deleted,
    }
  }
  if (wasSignedOut()) return { ...blank, ready: true, screen: introSeen() ? 'signin' : 'tour' }
  return blank
}

export function useApp() {
  const [boot] = useState(bootFromPhone)
  const [user, setUser] = useState<User | null>(boot.user)
  const [data, setData] = useState<UserData>(boot.data)
  const [ready, setReady] = useState(boot.ready)

  const [screen, setScreen] = useState<Screen>(boot.screen)
  const [back, setBack] = useState<Screen>('home')

  // recorder
  const [amt, setAmt] = useState('')
  const [method, setMethod] = useState<Method | null>(null)
  const [note, setNote] = useState('')
  // Money coming in, recorded from Home: closed while null.
  const [incomeRec, setIncomeRec] = useState<{ amt: string; name: string } | null>(null)
  // True while the amount is being typed: the tab bar steps aside so the
  // phone's keyboard does not cover the ways of paying.
  const [typing, setTyping] = useState(false)

  // forms
  const [fName, setFName] = useState('')
  const [fEmail, setFEmail] = useState('')
  const [fPass, setFPass] = useState('')
  const [fNew, setFNew] = useState('')
  const [fNew2, setFNew2] = useState('')
  const [newCat, setNewCat] = useState('')
  // A category being renamed: which one, and the name typed so far.
  const [catEdit, setCatEdit] = useState<{ from: string; value: string } | null>(null)
  const [newCur, setNewCur] = useState('')
  const [formError, setFormError] = useState('')
  const [errField, setErrField] = useState('')

  // overlays
  const [toast, setToast] = useState<ToastState | null>(null)
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  // money screens
  const [balCur, setBalCur] = useState(boot.data.mainCur)
  // Keyed by account id: each account holds one currency, so one field.
  const [fBal, setFBal] = useState<Record<string, string>>({})
  const [planForm, setPlanForm] = useState<PlanForm | null>(null)
  const [incomeForm, setIncomeForm] = useState<IncomeForm | null>(null)
  const [fSafety, setFSafety] = useState('')
  /** The safety-net form on Finances is open, with its staged currency. */
  const [safetyForm, setSafetyForm] = useState<{ cur: string } | null>(null)
  const [rateEdit, setRateEdit] = useState<{ code: string; value: string } | null>(null)

  // inline editor
  const [editId, setEditId] = useState<string | null>(null)
  const [eAmt, setEAmt] = useState('')
  const [eNote, setENote] = useState('')
  const [eDetail, setEDetail] = useState('')
  const [eMethod, setEMethod] = useState<Method>('cash')
  // The editor can move an expense to another day; recording always stamps
  // the moment it happened.
  const [eDate, setEDate] = useState(today())

  // accounts and phases
  const [accForm, setAccForm] = useState<AccForm | null>(null)
  // Lending, and paying back: closed while null.
  const [loanForm, setLoanForm] = useState<LoanForm | null>(null)
  const [repay, setRepay] = useState<{ loanId: string; amt: string } | null>(null)
  const [phaseForm, setPhaseForm] = useState<PhaseForm | null>(null)
  const [viewPhase, setViewPhase] = useState<string | null>(null)
  // The expense being added into a phase, under that phase's card.
  const [phaseRec, setPhaseRec] = useState<PhaseRec | null>(null)

  // History: the period being read (a phase or a month), and the name of
  // a phase about to be started — null while that little form is closed.
  const [histPeriod, setHistPeriod] = useState<string | null>(null)
  const [newPhase, setNewPhase] = useState<string | null>(null)

  // locking the app with the phone
  const [canUsePhone, setCanUsePhone] = useState(false)
  // true once the reset link has gone out, on the forgot-password screen
  const [sent, setSent] = useState(false)

  const toastT = useRef<number | undefined>(undefined)
  const busyT = useRef<number | undefined>(undefined)

  /* ---------------- derived ---------------- */

  const selCurs = data.selCurs.length ? data.selCurs : ['RWF']
  const mainCur = selCurs.includes(data.mainCur) ? data.mainCur : selCurs[0]
  const activeCur = selCurs.includes(balCur) ? balCur : mainCur

  const cents = data.settings.cents
  const fmt = useCallback((n: number) => fmtMoney(n, mainCur, cents), [mainCur, cents])
  const fmtIn = useCallback((n: number, code: string) => fmtMoney(n, code, cents), [cents])

  const accounts = data.accounts.length ? data.accounts : freshData().accounts
  /** The ways of paying the recorder offers: cash, bank and MoMo, less any kept off. */
  const methods = METHODS.filter((m) => !data.settings.hiddenMethods.includes(m))

  /** The name to show for an account id, even one since removed. */
  const accName = useCallback(
    (id: string) => accounts.find((a) => a.id === id)?.name ?? 'Account',
    [accounts],
  )
  const methodName = useCallback((m: Method) => METHOD_NAME[m], [])

  /* ---------------- helpers ---------------- */

  // A toast that can be taken back stays a little longer, long enough to
  // reach the Undo beside it.
  const showToast = useCallback(
    (text: string, kind: ToastState['kind'] = 'warn', undo?: () => void) => {
      window.clearTimeout(toastT.current)
      setToast({ text, kind, undo })
      toastT.current = window.setTimeout(() => setToast(null), undo ? 6000 : 2600)
    },
    [],
  )

  /** The toast's Undo: runs what it offered, once, and lets the toast go. */
  const undoToast = useCallback(() => {
    const undo = toast?.undo
    window.clearTimeout(toastT.current)
    setToast(null)
    undo?.()
  }, [toast])

  const freeze = useCallback((label: string, ms: number, done: () => void) => {
    setBusy(label)
    setConfirm(null)
    window.clearTimeout(busyT.current)
    busyT.current = window.setTimeout(() => {
      setBusy(null)
      done()
    }, ms)
  }, [])

  const clearErr = useCallback(() => {
    setFormError('')
    setErrField('')
  }, [])

  const fail = useCallback((field: string, msg: string) => {
    setErrField(field)
    setFormError(msg)
  }, [])

  const resetForms = useCallback(() => {
    setFName('')
    setFEmail('')
    setFPass('')
    setFNew('')
    setFNew2('')
    setNewCat('')
    setNewCur('')
    clearErr()
  }, [clearErr])

  /* ---------------- boot, and keeping the account in step ---------------- */

  // The latest values, for callbacks that outlive the render they came from.
  const userRef = useRef(user)
  userRef.current = user
  const dataRef = useRef(data)
  dataRef.current = data
  const readyRef = useRef(ready)
  readyRef.current = ready

  // True when the next change to the data came from outside — the phone's
  // copy, the server — rather than from an edit, so it is not written back.
  const justLoaded = useRef(true)
  // A change made here that the server has not confirmed yet. While it is
  // up, what the server says is merged in rather than taken.
  const dirty = useRef(boot.pending)
  // The `updatedAt` stamp of the server copy the data last matched.
  const base = useRef(boot.base)
  // What was deleted here since then, so a merge does not bring it back.
  const tomb = useRef(new Set(boot.deleted))
  // Edits counted, and the count last sent up: one save per change.
  const edits = useRef(0)
  const lastSent = useRef(-1)
  const pulling = useRef(false)
  // True once the server has been heard from this session, or could not be
  // reached. Saving waits for it, so nothing is written over the account
  // before the two copies have been compared.
  const [synced, setSynced] = useState(false)

  const forget = useCallback(() => {
    dirty.current = false
    base.current = 0
    tomb.current = new Set()
    edits.current = 0
    lastSent.current = -1
  }, [])

  /** Send the whole of it up. Once the server confirms, it is no longer pending. */
  const saveNow = useCallback((uid: string, d: UserData) => {
    if (SAMPLE) return
    const version = edits.current
    lastSent.current = version
    void saveCloud(uid, d)
      .then((stamp) => {
        if (userRef.current?.id !== uid) return
        base.current = stamp
        if (edits.current === version) {
          dirty.current = false
          tomb.current = new Set()
        }
        writeSnapshotMeta(uid, {
          base: stamp,
          pending: dirty.current,
          deleted: [...tomb.current],
        })
      })
      .catch(() => {
        // Firestore keeps the write and retries it; the change stays
        // pending, so the next opening sends it again if it has to.
      })
  }, [])

  /**
   * Ask the server for the account's copy and bring the two together —
   * take it, keep ours, or merge them (lib/sync.ts). With no internet this
   * changes nothing: the phone's copy stands and the next pull tries again.
   */
  const pull = useCallback(
    async (uid: string) => {
      if (pulling.current || SAMPLE) return
      pulling.current = true
      try {
        let got: CloudCopy | null
        try {
          got = await loadCloud(uid, 'server')
        } catch {
          return
        }
        if (userRef.current?.id !== uid) return
        const r = reconcile(dataRef.current, base.current, dirty.current, tomb.current, got)
        if (r.kind === 'take') {
          justLoaded.current = true
          base.current = r.base
          setData(r.data)
        } else if (r.kind === 'merge') {
          // An edit like any other, so it is saved like one.
          base.current = r.base
          setData(r.data)
        } else if (r.kind === 'push') {
          dirty.current = true
          saveNow(uid, dataRef.current)
        }
      } finally {
        pulling.current = false
      }
    },
    [saveNow],
  )

  /**
   * Someone signed in who is not on screen yet — a sign-in, a sign-up, or
   * the first opening on this phone. Their data comes from Firebase's copy
   * on the phone when it has one, at once, and from the server otherwise.
   */
  const openFor = useCallback(
    async (fbUser: FbUser) => {
      const acc = userFrom(fbUser)
      let d: UserData
      let stamp = 0
      let fresh = false
      let carried = false
      let fromPhone = false
      let got: CloudCopy | null = null
      try {
        got = await loadCloud(fbUser.uid, 'cache')
        fromPhone = !!got
      } catch {
        // Nothing on the phone yet; the server has to answer.
      }
      try {
        if (!got) got = await loadCloud(fbUser.uid, 'server')
        if (got) {
          d = got.data
          stamp = got.updatedAt
        } else {
          // Nothing saved under this account yet. If this phone still holds
          // what an older, phone-only version recorded for the same email,
          // that history becomes the account's opening data.
          const legacy = localDataFor(acc.email)
          d = legacy ?? freshData()
          fresh = true
          if (legacy) {
            clearLegacyFor(acc.email)
            carried = true
          }
        }
      } catch {
        // Offline with nothing cached yet. Start on an empty set rather than
        // failing to open; the first save carries whatever is recorded up.
        d = freshData()
      }
      // Someone who went through the intro before signing up has seen the
      // tour already; it is not shown to them a second time.
      if (!d.settings.seenTour && introSeen()) {
        d = { ...d, settings: { ...d.settings, seenTour: true } }
      }
      markIntroSeen()
      forget()
      base.current = stamp
      justLoaded.current = true
      userRef.current = acc
      setUser(acc)
      setData(d)
      setBalCur(d.selCurs.includes(d.mainCur) ? d.mainCur : d.selCurs[0])
      // A passkey enrolled on this phone turns it into a lock on the app
      // itself: Firebase keeps the session, so the fingerprint is what stands
      // between someone holding the phone and the money on it.
      // A first sign-in — by any route, Google included — opens on the tour
      // once; every one after that opens on the money.
      setScreen(landing(d, acc.passkeyId))
      setBack('home')
      setReady(true)
      if (carried) showToast('Your expenses moved into your account.', 'ok')
      if (fresh) {
        // The account's first save: its opening data.
        dirty.current = true
        saveNow(fbUser.uid, d)
      } else if (fromPhone) {
        // Opened from the phone's copy: the server may know something newer.
        await pull(fbUser.uid)
      }
      setSynced(true)
    },
    [forget, pull, saveNow, showToast],
  )

  /**
   * What Firebase says about who is signed in: once on start-up, then on
   * every sign-in and sign-out, here or — for a session ended elsewhere,
   * as a password change does — on the next opening.
   */
  const onAuth = useCallback(
    (fbUser: FbUser | null) => {
      if (!fbUser) {
        // Nobody. The phone's copy goes with the session.
        clearSnapshot()
        markSignedOut(true)
        forget()
        const wasIn = !!userRef.current
        if (userRef.current) {
          userRef.current = null
          setUser(null)
          justLoaded.current = true
          setData(freshData())
        }
        setSynced(false)
        // The intro, shown before any account, stays where it is.
        setScreen((s) => (SIGNED_OUT.includes(s) || (s === 'tour' && !wasIn) ? s : 'signin'))
        setReady(true)
        return
      }
      markSignedOut(false)
      const cur = userRef.current
      if (cur && cur.id === fbUser.uid) {
        // Already on screen from the phone's copy. Firebase has confirmed
        // who it is; bring the data up to date behind it.
        const now = userFrom(fbUser)
        if (now.name !== cur.name || now.email !== cur.email) {
          setUser({ ...cur, name: now.name, email: now.email })
        }
        void pull(fbUser.uid).finally(() => setSynced(true))
        return
      }
      void openFor(fbUser)
    },
    [forget, openFor, pull],
  )

  useEffect(() => {
    if (SAMPLE) return
    if (!isConfigured) {
      // The Firebase keys have not been filled in. Say so on the error
      // screen rather than failing silently at the first sign-in.
      setScreen('error')
      setReady(true)
      return
    }
    void passkeyAvailable().then(setCanUsePhone)
    // Firebase loads after the first screen is drawn; see live().
    let stop: (() => void) | undefined
    let gone = false
    live()
      .then((fb) => {
        if (!gone) stop = fb.onAuthStateChanged(fb.auth, onAuth)
      })
      .catch(() => {
        // Firebase could not even be loaded. With the phone's copy on
        // screen the app carries on; with nothing to show, say so.
        if (!gone && !readyRef.current) {
          setScreen('error')
          setReady(true)
        }
      })
    return () => {
      gone = true
      stop?.()
    }
  }, [onAuth])

  /* ---------------- persist ---------------- */

  // Every change to the data is an edit, unless it came from the phone's
  // copy or the server.
  useEffect(() => {
    if (justLoaded.current) {
      justLoaded.current = false
      return
    }
    if (!userRef.current) return
    dirty.current = true
    edits.current++
  }, [data])

  // Every edit is written up, a moment after the typing stops so that a
  // held-down key is one save rather than ten — and never before the server
  // has been heard from. Firestore queues the write when there is no
  // internet and sends it on reconnection.
  useEffect(() => {
    if (!ready || !user || !synced) return
    if (!dirty.current || lastSent.current === edits.current) return
    const uid = user.id
    const t = window.setTimeout(() => saveNow(uid, data), 700)
    return () => window.clearTimeout(t)
  }, [ready, user, data, synced, saveNow])

  // The phone's own copy, kept in step, so the next opening is instant.
  useEffect(() => {
    if (!ready || !user || SAMPLE) return
    writeSnapshot(user, data, {
      base: base.current,
      pending: dirty.current,
      deleted: [...tomb.current],
    })
  }, [ready, user, data])

  // Coming back to the app is when another phone's work should appear.
  const uid = user?.id
  useEffect(() => {
    if (!ready || !uid || !synced) return
    const onShow = () => {
      if (document.visibilityState === 'visible') void pull(uid)
    }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [ready, uid, synced, pull])

  /* ---------------- live rates ---------------- */

  // Once per opening, after the server has been heard from, so the new
  // rates are an edit on top of the account's latest copy. Unchanged rates
  // change nothing, and so cost no save.
  useEffect(() => {
    if (!synced || !uid) return
    const ctl = new AbortController()
    let cancelled = false
    void (async () => {
      const fresh = await fetchRates(dataRef.current.allCurs, ctl.signal)
      if (!fresh || cancelled) return
      setData((d) => {
        let changed = false
        const next = { ...d.rates }
        for (const [code, value] of Object.entries(fresh)) {
          // Never overwrite a rate the person typed themselves.
          if (d.manualRates.includes(code) || next[code] === value) continue
          next[code] = value
          changed = true
        }
        return changed ? { ...d, rates: next, ratesFetchedAt: Date.now() } : d
      })
    })()
    return () => {
      cancelled = true
      ctl.abort()
    }
  }, [synced, uid])

  useEffect(() => {
    return () => {
      window.clearTimeout(toastT.current)
      window.clearTimeout(busyT.current)
    }
  }, [])

  const go = useCallback(
    (next: Screen, from: Screen = 'home') => {
      setScreen(next)
      setBack(from)
      resetForms()
      setEditId(null)
      setPlanForm(null)
      setIncomeForm(null)
      setNewPhase(null)
      setPhaseForm(null)
      setPhaseRec(null)
      setLoanForm(null)
      setRepay(null)
      setSafetyForm(null)
    },
    [resetForms],
  )

  const goBack = useCallback(() => {
    go(['stats', 'position', 'profile'].includes(screen) ? 'home' : back)
  }, [go, screen, back])

  /* ---------------- the phone's back button ---------------- */

  // The app is one page, so the phone's back button would close it from any
  // screen. One spare history entry is kept above the real one; pressing
  // back pops it, which closes whatever is open — the confirm sheet, an
  // expense editor, a plan or income form — or walks one screen back, and
  // the entry is put back for the next press. On home or sign-in nothing is
  // re-armed, so pressing back there leaves the app, as the phone expects.
  const armed = useRef(false)
  const onHardwareBack = useRef<() => boolean>(() => false)
  onHardwareBack.current = () => {
    if (busy) return true
    if (confirm) {
      setConfirm(null)
      return true
    }
    if (editId) {
      setEditId(null)
      return true
    }
    if (newPhase !== null) {
      setNewPhase(null)
      return true
    }
    if (planForm) {
      setPlanForm(null)
      return true
    }
    if (incomeForm) {
      setIncomeForm(null)
      return true
    }
    if (screen === 'tour') {
      // Back skips the tour, as Skip does.
      finishTour()
      return false
    }
    if (ROOTS.includes(screen)) return false
    const dest = screen === 'stats' || screen === 'profile' ? 'home' : back
    goBack()
    return !ROOTS.includes(dest)
  }

  useEffect(() => {
    const onPop = () => {
      armed.current = false
      if (onHardwareBack.current()) {
        history.pushState({ byuma: true }, '')
        armed.current = true
      }
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    if (!ready) return
    const needsGuard =
      !ROOTS.includes(screen) ||
      !!confirm ||
      !!editId ||
      !!planForm ||
      !!incomeForm ||
      newPhase !== null
    if (needsGuard && !armed.current) {
      history.pushState({ byuma: true }, '')
      armed.current = true
    }
  }, [ready, screen, confirm, editId, planForm, incomeForm, newPhase])

  /* ---------------- auth ---------------- */

  /**
   * Make the account with Firebase. Nothing is written here beyond the
   * name: onAuthStateChanged hears about the new user and opens the app
   * for them, which is also what seeds their first saved data.
   */
  const signUp = useCallback(async () => {
    if (!isConfigured) return
    if (!fName.trim()) return fail('name', 'Your name is missing.')
    if (!emailOk(fEmail)) return fail('email', 'That email does not look right.')
    if (fPass.length < 8) return fail('pass', 'Use at least 8 characters.')

    setBusy('Creating your account')
    try {
      const fb = await live()
      const cred = await fb.createUserWithEmailAndPassword(fb.auth, fEmail.trim(), fPass)
      await fb.updateProfile(cred.user, { displayName: fName.trim() })
      resetForms()
    } catch (err) {
      const code = (err as { code?: string })?.code ?? ''
      fail(code.includes('email') ? 'email' : 'pass', authMessage(err))
    } finally {
      setBusy(null)
    }
  }, [fName, fEmail, fPass, fail, resetForms])

  const signIn = useCallback(async () => {
    if (!isConfigured) return
    if (!emailOk(fEmail)) return fail('email', 'That email does not look right.')
    if (!fPass) return fail('pass', 'Enter your password.')

    setBusy('Signing in')
    try {
      const fb = await live()
      await fb.signInWithEmailAndPassword(fb.auth, fEmail.trim(), fPass)
      resetForms()
      showToast('Signed in.', 'ok')
    } catch (err) {
      fail('pass', authMessage(err))
    } finally {
      setBusy(null)
    }
  }, [fEmail, fPass, fail, resetForms, showToast])

  /**
   * Google, in a popup rather than a redirect: a redirect loses the page
   * and comes back through a round trip that installed web apps handle
   * badly. If the popup is blocked the person is told, rather than left
   * looking at a screen that did nothing.
   *
   * Someone who first signed up with a password and then uses Google on
   * the same address is one account, not two — Firebase links them when
   * the address is verified, which Google's always is.
   *
   * The helper Google's window needs is handed over here, not at start-up,
   * so a signed-in phone never loads it (see firebase-live.ts).
   */
  const signInWithGoogle = useCallback(async () => {
    if (!isConfigured) return
    setBusy('Signing in')
    try {
      const fb = await live()
      const provider = new fb.GoogleAuthProvider()
      provider.setCustomParameters({ prompt: 'select_account' })
      await fb.signInWithPopup(fb.auth, provider, fb.browserPopupRedirectResolver)
      resetForms()
      showToast('Signed in.', 'ok')
    } catch (err) {
      const code = (err as { code?: string })?.code ?? ''
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        // They shut the window themselves; nothing to report.
      } else if (code === 'auth/popup-blocked') {
        fail('pass', 'Your browser blocked the Google window. Allow it and try again.')
      } else {
        fail('pass', authMessage(err))
      }
    } finally {
      setBusy(null)
    }
  }, [fail, resetForms, showToast])

  const askSignOut = useCallback(() => {
    setConfirm({
      title: 'Sign out?',
      body: 'Your expenses stay in your account. You will need your password to get back in.',
      cta: 'Sign out',
      yes: () =>
        freeze('Signing out', FREEZE.signOut, () => {
          // The listener clears the account, and the phone's copy of it,
          // and lands on the sign-in screen.
          void live().then((fb) => fb.signOut(fb.auth))
          resetForms()
          showToast('Signed out.', 'ok')
        }),
    })
  }, [freeze, resetForms, showToast])

  /* ---------------- sample data, for screenshots ---------------- */

  const openSample = useCallback(() => location.assign(sampleUrl(true)), [])
  const leaveSample = useCallback(() => location.replace(sampleUrl(false)), [])
  const sampleOnly = useCallback(async () => {
    showToast('This is sample data. Nothing here is saved.', 'ok')
    setScreen((s) => (s === 'name' || s === 'email' || s === 'password' ? 'profile' : s))
  }, [showToast])

  /* ---------------- unlocking with the phone ---------------- */

  /**
   * Firebase keeps you signed in, so the fingerprint is no longer how you
   * get an account back — it is what keeps whoever picks up the phone out
   * of it. Passing it opens the app; failing it leaves the lock in place.
   */
  const unlockWithPhone = useCallback(async () => {
    if (!user?.passkeyId) return
    const ok = await verifyPasskey(user.passkeyId)
    if (!ok) return fail('pass', 'That did not match. Try again.')
    freeze('Opening', FREEZE.unlock, () => {
      setScreen('home')
      setBack('home')
      clearErr()
    })
  }, [user, fail, freeze, clearErr])

  /** Ask the phone to guard this account, from Profile. */
  const enablePhoneUnlock = useCallback(async () => {
    if (!user) return
    const id = await registerPasskey(user.id, user.email, user.name)
    if (!id) return showToast('Your phone did not confirm it.')
    savePasskeyId(user.id, id)
    setUser({ ...user, passkeyId: id })
    showToast('Phone lock is on.', 'ok')
  }, [user, showToast])

  const disablePhoneUnlock = useCallback(() => {
    if (!user) return
    setConfirm({
      title: 'Turn off phone lock?',
      body: 'The app will open without asking for your fingerprint.',
      cta: 'Turn off',
      yes: () => {
        clearPasskeyId(user.id)
        setUser({ ...user, passkeyId: undefined })
        showToast('Phone lock is off.', 'ok')
      },
    })
  }, [user, showToast])

  /* ---------------- forgot password ---------------- */

  const goForgot = useCallback(() => {
    setSent(false)
    setScreen('forgot')
    setBack('signin')
    setFPass('')
    clearErr()
  }, [clearErr])

  /**
   * There is a mail server behind the app now: Firebase sends the reset
   * link itself, so a forgotten password is a link in the inbox rather
   * than something this phone has to vouch for.
   *
   * It reports success whether or not that email has an account, which is
   * deliberate — otherwise this screen would tell a stranger which of your
   * friends is registered.
   */
  const sendReset = useCallback(async () => {
    if (!isConfigured) return
    if (!emailOk(fEmail)) return fail('email', 'That email does not look right.')
    setBusy('Sending')
    try {
      const fb = await live()
      await fb.sendPasswordResetEmail(fb.auth, fEmail.trim())
      setSent(true)
      clearErr()
    } catch (err) {
      const code = (err as { code?: string })?.code ?? ''
      if (code === 'auth/user-not-found') setSent(true)
      else fail('email', authMessage(err))
    } finally {
      setBusy(null)
    }
  }, [fEmail, fail, clearErr])

  /* ---------------- recorder ---------------- */

  const num = toNumber(amt)

  const record = useCallback(() => {
    if (num <= 0) return
    if (!method) return showToast('Pick how you paid first.')
    const item: Expense = {
      id: newId(),
      amount: num,
      method,
      note: note.trim(),
      cur: mainCur,
      at: Date.now(),
    }
    // Nothing else moves: the balance is worked out from the last check-up
    // and everything recorded since, so recording is only recording.
    setData((d) => ({
      ...d,
      items: [item, ...d.items],
      // A note typed by hand becomes a category, ready as a chip next time.
      cats: rememberCategory(d.cats, item.note),
      cleared: false,
    }))
    setAmt('')
    setNote('')
    setMethod(null)
    showToast('Recorded ' + fmt(num) + '.', 'ok')
  }, [num, method, note, mainCur, fmt, showToast])

  /**
   * Money that came in, recorded as it arrives: it joins the balance at
   * once, like an expected income marked Received, and sits with the
   * incomes on the Plans screen where it can be undone.
   */
  const recordIncome = useCallback(() => {
    if (!incomeRec) return
    const v = toNumber(incomeRec.amt)
    if (v <= 0) return fail('incamt', 'Give it an amount.')
    const name = incomeRec.name.trim() || 'Income'
    const now = Date.now()
    setData((d) => ({
      ...d,
      incomes: [
        {
          id: newId(),
          name,
          amt: v,
          cur: mainCur,
          date: today(),
          counted: false,
          receivedAt: now,
          recorded: true,
        },
        ...d.incomes,
      ],
    }))
    setIncomeRec(null)
    clearErr()
    showToast(fmt(v) + ' in, from ' + name + '.', 'ok')
  }, [incomeRec, mainCur, fail, clearErr, fmt, showToast])

  const askDelete = useCallback(
    (item: Expense) => {
      setEditId(null)
      setConfirm({
        title: 'Delete this expense?',
        body:
          fmtIn(item.amount, item.cur) +
          ' · ' +
          (item.note || methodName(item.method)),
        cta: 'Delete',
        danger: true,
        yes: () =>
          freeze('Deleting', FREEZE.deleteOne, () => {
            tomb.current.add(item.id)
            setData((d) => ({ ...d, items: d.items.filter((x) => x.id !== item.id) }))
            showToast('Expense deleted.', 'ok')
          }),
      })
    },
    [freeze, showToast, fmtIn],
  )

  const openEditor = useCallback(
    (item: Expense) => {
      if (editId === item.id) {
        setEditId(null)
        return
      }
      setEditId(item.id)
      setEAmt(String(item.amount))
      setENote(item.note)
      setEDetail(item.detail ?? '')
      setEMethod(item.method)
      setEDate(dayInput(item.at))
    },
    [editId],
  )

  const saveEdit = useCallback(
    (item: Expense) => {
      const v = toNumber(eAmt)
      if (v <= 0) {
        showToast('Amount cannot be zero.')
        return
      }
      setData((d) => ({
        ...d,
        items: d.items.map((x) =>
          x.id === item.id
            ? {
                ...x,
                amount: v,
                note: eNote.trim(),
                detail: eDetail.trim() || undefined,
                method: eMethod,
                at: atOn(eDate, item.at),
              }
            : x,
        ),
        cats: rememberCategory(d.cats, eNote),
      }))
      setEditId(null)
      showToast('Expense updated.', 'ok')
    },
    [eAmt, eNote, eDetail, eMethod, eDate, showToast],
  )

  const askClear = useCallback(() => {
    if (!data.items.length) return showToast('Nothing to delete.')
    setConfirm({
      title: 'Delete all expenses?',
      body: 'All ' + data.items.length + ' of them. This cannot be undone.',
      cta: 'Delete all',
      danger: true,
      yes: () =>
        freeze('Deleting everything', FREEZE.deleteAll, () => {
          for (const i of dataRef.current.items) tomb.current.add(i.id)
          setData((d) => ({ ...d, items: [], cleared: true }))
          setScreen('home')
          showToast('All expenses deleted.', 'ok')
        }),
    })
  }, [data.items.length, freeze, showToast])

  /* ---------------- balance ---------------- */

  // `from` is where the back chevron returns to. Analytics is the usual way
  // in, but the empty home screen also offers it to a person who has not set
  // a balance yet. One field per account, starting at what it held.
  const goBalance = useCallback(
    (from: Screen = 'position') => {
      const next: Record<string, string> = {}
      // One field per currency an account holds, keyed "account|currency".
      for (const a of accounts) {
        for (const c of a.curs) {
          const held = data.balances[a.id]?.[c]
          next[a.id + '|' + c] = held ? String(held) : ''
        }
      }
      setFBal(next)
      setAccForm(null)
      clearErr()
      setScreen('balance')
      setBack(from)
    },
    [accounts, data.balances, clearErr],
  )

  /* ---------------- plans, safety net, expected income ---------------- */

  /**
   * Open the form empty for a new plan, or filled to edit one — dropped in
   * right under its own row. Tapping the row again folds it away.
   */
  const openPlanForm = useCallback(
    (p?: Plan) => {
      setIncomeForm(null)
      setPlanForm((cur) => {
        if (p && cur && cur.id === p.id) return null
        return p
          ? { id: p.id, name: p.name, amt: String(p.amt), cur: p.cur, prio: p.prio, date: p.date }
          : { id: null, name: '', amt: '', cur: mainCur, prio: 1, date: '' }
      })
      clearErr()
    },
    [mainCur, clearErr],
  )

  const savePlan = useCallback(() => {
    if (!planForm) return
    const name = planForm.name.trim()
    const amt = Number(planForm.amt) || 0
    if (!name) return fail('pname', 'Say what it is.')
    if (amt <= 0) return fail('pamt', 'Give it an amount.')
    const saved: Plan = {
      id: planForm.id ?? newId(),
      name,
      amt,
      cur: planForm.cur,
      prio: planForm.prio,
      date: planForm.date,
    }
    setData((d) => ({
      ...d,
      plans: planForm.id
        ? d.plans.map((p) => (p.id === planForm.id ? saved : p))
        : [...d.plans, saved],
    }))
    setPlanForm(null)
    showToast(planForm.id ? 'Plan updated.' : 'Plan added.', 'ok')
  }, [planForm, fail, showToast])

  const askDeletePlan = useCallback(
    (p: Plan) => {
      setConfirm({
        title: 'Remove ' + p.name + '?',
        body: fmtIn(p.amt, p.cur) + ' · P' + p.prio + '. Its share comes back to spendable.',
        cta: 'Remove',
        danger: true,
        yes: () => {
          tomb.current.add(p.id)
          setData((d) => ({ ...d, plans: d.plans.filter((x) => x.id !== p.id) }))
          setPlanForm(null)
          showToast('Plan removed.', 'ok')
        },
      })
    },
    [fmtIn, showToast],
  )

  /**
   * Back from a paid plan to the plan it was: the expense goes and the plan
   * returns, with its priority and date, as a new entry.
   */
  const unpayPlan = useCallback(
    (item: Expense) => {
      tomb.current.add(item.id)
      const plan: Plan = {
        id: newId(),
        name: item.note || 'Plan',
        amt: item.amount,
        cur: item.cur,
        prio: item.planPrio ?? 1,
        date: item.planDate ?? '',
      }
      setData((d) => ({
        ...d,
        items: d.items.filter((x) => x.id !== item.id),
        plans: [...d.plans, plan],
      }))
      setEditId(null)
      showToast(plan.name + ' is a plan again.', 'ok')
    },
    [showToast],
  )

  /**
   * Paid: the plan becomes an expense, recorded now in its own currency. It
   * comes off the balance like any expense, stops being set aside, and
   * shows in History with a Plan tag. The toast offers Undo for a stray
   * tap; later, "Not paid" on the expense in History does the same.
   */
  const payPlan = useCallback(
    (p: Plan) => {
      const paid: Expense = {
        id: newId(),
        amount: p.amt,
        method: methods.includes('cash') ? 'cash' : (methods[0] ?? 'cash'),
        note: p.name,
        cur: p.cur,
        at: Date.now(),
        plan: true,
        planPrio: p.prio,
        ...(p.date ? { planDate: p.date } : {}),
      }
      tomb.current.add(p.id)
      setData((d) => ({
        ...d,
        items: [paid, ...d.items],
        plans: d.plans.filter((x) => x.id !== p.id),
        cleared: false,
      }))
      setPlanForm(null)
      showToast(p.name + ' paid: ' + fmtIn(p.amt, p.cur) + ' off the balance.', 'ok', () =>
        unpayPlan(paid),
      )
    },
    [methods, fmtIn, showToast, unpayPlan],
  )

  const openIncomeForm = useCallback(
    (i?: Income) => {
      setPlanForm(null)
      setIncomeForm((cur) => {
        if (i && cur && cur.id === i.id) return null
        return i
          ? { id: i.id, name: i.name, amt: String(i.amt), cur: i.cur, date: i.date, counted: i.counted }
          : { id: null, name: '', amt: '', cur: mainCur, date: '', counted: false }
      })
      clearErr()
    },
    [mainCur, clearErr],
  )

  const saveIncome = useCallback(() => {
    if (!incomeForm) return
    const name = incomeForm.name.trim()
    const amt = Number(incomeForm.amt) || 0
    if (!name) return fail('iname', 'Say where it comes from.')
    if (amt <= 0) return fail('iamt', 'Give it an amount.')
    const saved: Income = {
      id: incomeForm.id ?? newId(),
      name,
      amt,
      cur: incomeForm.cur,
      date: incomeForm.date,
      counted: incomeForm.counted,
    }
    setData((d) => ({
      ...d,
      incomes: incomeForm.id
        ? d.incomes.map((i) => (i.id === incomeForm.id ? saved : i))
        : [...d.incomes, saved],
    }))
    setIncomeForm(null)
    showToast(incomeForm.id ? 'Income updated.' : 'Income added.', 'ok')
  }, [incomeForm, fail, showToast])

  const askDeleteIncome = useCallback(
    (i: Income) => {
      setConfirm({
        title: 'Remove ' + i.name + '?',
        body: fmtIn(i.amt, i.cur) + (i.counted ? '. It stops counting into spendable.' : '.'),
        cta: 'Remove',
        danger: true,
        yes: () => {
          tomb.current.add(i.id)
          setData((d) => ({ ...d, incomes: d.incomes.filter((x) => x.id !== i.id) }))
          setIncomeForm(null)
          showToast('Income removed.', 'ok')
        },
      })
    },
    [fmtIn, showToast],
  )

  /** The switch on an income row: count it into spendable, or not. */
  const toggleCounted = useCallback((id: string) => {
    setData((d) => ({
      ...d,
      incomes: d.incomes.map((i) => (i.id === id ? { ...i, counted: !i.counted } : i)),
    }))
  }, [])

  /**
   * Received: it is in the balance from now on rather than waiting to be
   * counted. Reversible, in case the button was pressed by mistake.
   */
  const receiveIncome = useCallback(
    (inc: Income) => {
      const now = Date.now()
      const set = (at: number | undefined) =>
        setData((d) => ({
          ...d,
          incomes: d.incomes.map((i) => (i.id === inc.id ? { ...i, receivedAt: at } : i)),
        }))
      setIncomeForm(null)
      if (inc.receivedAt) {
        set(undefined)
        showToast(inc.name + ' is expected again.', 'ok')
        return
      }
      set(now)
      showToast(fmtIn(inc.amt, inc.cur) + ' from ' + inc.name + ' is in your balance.', 'ok', () => {
        set(undefined)
        showToast(inc.name + ' is expected again.', 'ok')
      })
    },
    [showToast, fmtIn],
  )

  /** Typing only stages the safety net; the Set button makes it count. */
  const editSafety = useCallback(
    (raw: string) => {
      setFSafety(clean(raw))
      clearErr()
    },
    [clearErr],
  )

  const saveSafety = useCallback(() => {
    const amt = Number(fSafety) || 0
    if (amt <= 0) return fail('safety', 'Give it an amount first.')
    // The form on Finances stages its currency; the Plans screen sets it live.
    const cur = safetyForm?.cur
    setData((d) => ({ ...d, safety: { amt, cur: cur ?? d.safety.cur } }))
    setSafetyForm(null)
    clearErr()
    showToast('Safety net set.', 'ok')
  }, [fSafety, safetyForm, fail, clearErr, showToast])

  const resetSafety = useCallback(() => {
    setData((d) => ({ ...d, safety: { ...d.safety, amt: 0 } }))
    setFSafety('')
    setSafetyForm(null)
    clearErr()
    showToast('Safety net removed.', 'ok')
  }, [clearErr, showToast])

  /** Open the safety-net form, filled with what is set now. */
  const openSafety = useCallback(() => {
    setFSafety(data.safety.amt ? String(data.safety.amt) : '')
    setSafetyForm({ cur: data.safety.cur })
    clearErr()
  }, [data.safety, clearErr])

  const setSafetyCur = useCallback((cur: string) => {
    setData((d) => ({ ...d, safety: { ...d.safety, cur } }))
  }, [])

  /**
   * What each account holds now. It replaces the balances, and spending
   * recorded from here on comes off them.
   */
  const saveBalance = useCallback(() => {
    const vals: Record<string, Record<string, number>> = {}
    let anything = 0
    for (const a of accounts) {
      vals[a.id] = {}
      for (const c of a.curs) {
        const key = a.id + '|' + c
        const raw = (fBal[key] ?? '').trim()
        if (raw && isNaN(Number(raw))) return fail('bal' + key, 'That is not a number.')
        const n = Number(raw) || 0
        vals[a.id][c] = n
        anything += n
      }
    }
    if (anything <= 0) {
      return fail('bal' + accounts[0].id + '|' + accounts[0].curs[0], 'Enter at least one total.')
    }
    const now = Date.now()
    // What the counted accounts hold, everyday and savings apart, kept so
    // History can show the update and what the savings did.
    const hand: Record<string, number> = {}
    const saved: Record<string, number> = {}
    const total: Record<string, number> = {}
    for (const a of accounts) {
      if (a.excluded) continue
      for (const c of a.curs) {
        const n = vals[a.id][c]
        if (!n) continue
        const into = a.savings ? saved : hand
        into[c] = (into[c] ?? 0) + n
        total[c] = (total[c] ?? 0) + n
      }
    }
    const checkup: Checkup = { id: newId(), at: now, diff: {}, total, hand, saved }

    freeze('Saving balance', FREEZE.saveBalance, () => {
      setData((d) => ({
        ...d,
        balances: vals,
        balancesAt: now,
        checkups: [checkup, ...d.checkups],
      }))
      setScreen('position')
      setBack('home')
      showToast('Balance updated.', 'ok')
    })
  }, [accounts, fBal, fail, freeze, showToast])

  /* ---------------- rates ---------------- */

  const shownRate = useCallback(
    (code: string) =>
      rateEdit && rateEdit.code === code
        ? rateEdit.value
        : String(estRate(data.rates, code, mainCur)),
    [rateEdit, data.rates, mainCur],
  )

  const editRate = useCallback(
    (code: string, raw: string) => {
      const value = clean(raw)
      setRateEdit({ code, value })
      const n = Number(value)
      if (!value || !n || n <= 0) return
      setData((d) => ({
        ...d,
        rates: withRate(d.rates, code, n, mainCur),
        manualRates: d.manualRates.includes(code)
          ? d.manualRates
          : [...d.manualRates, code],
      }))
    },
    [mainCur],
  )

  /* ---------------- currencies ---------------- */

  const addCur = useCallback(() => {
    const n = newCur.trim()
    if (n.length < 2) return fail('cur', 'Use 2 to 4 letters.')
    if (data.allCurs.includes(n)) return fail('cur', 'You already have that one.')
    setData((d) => ({ ...d, allCurs: [...d.allCurs, n] }))
    setNewCur('')
    clearErr()
    showToast(n + ' added.', 'ok')
  }, [newCur, data.allCurs, fail, clearErr, showToast])

  const toggleCur = useCallback(
    (code: string) => {
      const on = selCurs.includes(code)
      if (on) {
        if (selCurs.length <= 1) return showToast('Keep at least one currency.')
        // Unpicking a currency an account holds would orphan that money.
        const holder = accounts.find((a) => a.curs.includes(code))
        if (holder) return showToast(holder.name + ' holds ' + code + '. Change that account first.')
        const next = selCurs.filter((x) => x !== code)
        setData((d) => ({
          ...d,
          selCurs: next,
          mainCur: code === d.mainCur ? next[0] : d.mainCur,
        }))
        setBalCur((b) => (next.includes(b) ? b : next[0]))
      } else {
        if (selCurs.length >= 3) return showToast('Three at a time. Unpick one first.')
        setData((d) => ({
          ...d,
          selCurs: [...selCurs, code],
          balances: { ...d.balances, [code]: d.balances[code] ?? 0 },
        }))
      }
    },
    [selCurs, showToast],
  )

  const removeCur = useCallback(
    (code: string) => {
      if (selCurs.includes(code)) return showToast('Unpick it first.')
      setData((d) => ({ ...d, allCurs: d.allCurs.filter((x) => x !== code) }))
      showToast(code + ' removed.', 'ok')
    },
    [selCurs, showToast],
  )

  const canRemoveCur = useCallback((code: string) => !BASE_CURS.includes(code), [])

  /* ---------------- categories ---------------- */

  const addCat = useCallback(() => {
    const n = newCat.trim()
    if (!n) return fail('cat', 'Type a name first.')
    if (n.length > 18) return fail('cat', 'Keep it under 18 characters.')
    if (data.cats.some((c) => c.toLowerCase() === n.toLowerCase())) {
      return fail('cat', 'You already have that one.')
    }
    setData((d) => ({ ...d, cats: [...d.cats, n] }))
    setNewCat('')
    clearErr()
    showToast(n + ' added.', 'ok')
  }, [newCat, data.cats, fail, clearErr, showToast])

  const removeCat = useCallback(
    (name: string) => {
      setConfirm({
        title: 'Remove ' + name + '?',
        body: 'Expenses already filed under it keep their label.',
        cta: 'Remove',
        danger: true,
        yes: () => {
          setData((d) => ({ ...d, cats: d.cats.filter((x) => x !== name) }))
          showToast(name + ' removed.', 'ok')
        },
      })
    },
    [showToast],
  )

  /** Tap a category to rename it; tap it again to close the row. */
  const openCatEdit = useCallback(
    (name: string) => {
      setCatEdit((cur) => (cur && cur.from === name ? null : { from: name, value: name }))
      clearErr()
    },
    [clearErr],
  )

  /** The new name — and every expense filed under the old one follows it. */
  const saveCatEdit = useCallback(() => {
    if (!catEdit) return
    const from = catEdit.from
    const to = catEdit.value.trim()
    if (!to) return fail('catedit', 'Type a name first.')
    if (to.length > 18) return fail('catedit', 'Keep it under 18 characters.')
    const clash = data.cats.some((c) => c !== from && c.toLowerCase() === to.toLowerCase())
    if (clash) return fail('catedit', 'You already have that one.')
    if (to === from) {
      setCatEdit(null)
      clearErr()
      return
    }
    const { moved } = renameCategory(data.cats, data.items, from, to)
    setData((d) => {
      const r = renameCategory(d.cats, d.items, from, to)
      return { ...d, cats: r.cats, items: r.items }
    })
    // The recorder or the editor may be holding the old name.
    if (note.toLowerCase() === from.toLowerCase()) setNote(to)
    if (eNote.toLowerCase() === from.toLowerCase()) setENote(to)
    setCatEdit(null)
    clearErr()
    showToast(
      from +
        ' is now ' +
        to +
        (moved ? '. ' + moved + (moved === 1 ? ' expense follows.' : ' expenses follow.') : '.'),
      'ok',
    )
  }, [catEdit, data.cats, data.items, note, eNote, fail, clearErr, showToast])

  /* ---------------- profile edits ---------------- */

  const saveName = useCallback(async () => {
    if (!fName.trim()) return fail('name', 'Your name is missing.')
    const next = fName.trim()
    const fb = await live().catch(() => null)
    const fbUser = fb?.auth.currentUser
    if (!fb || !fbUser) return fail('name', NOT_YET)
    try {
      await fb.updateProfile(fbUser, { displayName: next })
    } catch (err) {
      return fail('name', authMessage(err))
    }
    freeze('Saving', FREEZE.saveName, () => {
      setUser((a) => (a ? { ...a, name: next } : a))
      setScreen('profile')
      resetForms()
      showToast('Name changed.', 'ok')
    })
  }, [fName, fail, freeze, resetForms, showToast])

  /** Prove it is really them before a change that touches the user. */
  const reauth = useCallback(async (password: string) => {
    const fb = await live()
    const user = fb.auth.currentUser
    if (!user?.email) throw new Error('not signed in')
    await fb.reauthenticateWithCredential(
      user,
      fb.EmailAuthProvider.credential(user.email, password),
    )
  }, [])

  /**
   * Changing the email is the one thing that does not take effect at once:
   * Firebase sends a link to the new address first, and the user moves
   * over only when that link is opened. That is what stops someone typing
   * an address they cannot read and locking themselves out.
   */
  const saveEmail = useCallback(async () => {
    if (!user) return
    if (!emailOk(fEmail)) return fail('email', 'That email does not look right.')
    if (fEmail.trim().toLowerCase() === user.email.toLowerCase()) {
      return fail('email', 'That is already your email.')
    }
    if (!fPass) return fail('pass', 'Enter your password to confirm.')
    const next = fEmail.trim()
    const fb = await live().catch(() => null)
    const fbUser = fb?.auth.currentUser
    if (!fb || !fbUser) return fail('email', NOT_YET)
    try {
      await reauth(fPass)
    } catch (err) {
      return fail('pass', authMessage(err))
    }
    setConfirm({
      title: 'Change your email?',
      body: 'A link goes to ' + next + '. Open it and that becomes your sign-in.',
      cta: 'Send the link',
      yes: () => {
        void (async () => {
          setBusy('Sending')
          try {
            await fb.verifyBeforeUpdateEmail(fbUser, next)
            setScreen('profile')
            resetForms()
            showToast('Link sent. Open it to finish.', 'ok')
          } catch (err) {
            fail('email', authMessage(err))
          } finally {
            setBusy(null)
          }
        })()
      },
    })
  }, [user, fEmail, fPass, fail, reauth, resetForms, showToast])

  const savePassword = useCallback(async () => {
    if (!user) return
    if (!fPass) return fail('pass', 'Enter your current password.')
    if (fNew.length < 8) return fail('new', 'New password needs 8 characters.')
    if (fNew !== fNew2) return fail('new2', 'The two new passwords do not match.')
    if (fNew === fPass) return fail('new', 'Pick a password you have not used.')
    const fb = await live().catch(() => null)
    const fbUser = fb?.auth.currentUser
    if (!fb || !fbUser) return fail('pass', NOT_YET)
    try {
      await reauth(fPass)
    } catch (err) {
      return fail('pass', authMessage(err))
    }
    const next = fNew
    setConfirm({
      title: 'Change your password?',
      body: 'You stay signed in on this phone. Other phones sign out.',
      cta: 'Change',
      yes: () => {
        void (async () => {
          setBusy('Saving')
          try {
            await fb.updatePassword(fbUser, next)
            setScreen('profile')
            resetForms()
            showToast('Password changed.', 'ok')
          } catch (err) {
            fail('new', authMessage(err))
          } finally {
            setBusy(null)
          }
        })()
      },
    })
  }, [user, fPass, fNew, fNew2, fail, reauth, resetForms, showToast])

  /**
   * The whole user, gone: the saved data, then the Firebase user
   * itself. Said plainly before anything happens, and it now means every
   * phone rather than only this one.
   */
  const askDeleteAccount = useCallback(() => {
    if (!user) return
    setConfirm({
      title: 'Delete your account?',
      body:
        'Your account and everything saved under ' +
        user.email +
        ' are deleted, on every phone. This cannot be undone.',
      cta: 'Delete user',
      danger: true,
      yes: () => {
        void (async () => {
          setBusy('Deleting user')
          const fb = await live().catch(() => null)
          const user = fb?.auth.currentUser
          if (!fb || !user) {
            setBusy(null)
            return showToast(NOT_YET)
          }
          try {
            await deleteCloud(user.uid)
            clearPasskeyId(user.uid)
            clearLegacyFor(user?.email ?? '')
            await fb.deleteUser(user)
            resetForms()
            showToast('Account deleted.', 'ok')
          } catch (err) {
            showToast(authMessage(err))
          } finally {
            setBusy(null)
          }
        })()
      },
    })
  }, [user, resetForms, showToast])

  const setSetting = useCallback((key: keyof Settings) => {
    setData((d) => ({ ...d, settings: { ...d.settings, [key]: !d.settings[key] } }))
  }, [])

  const setMainCur = useCallback((code: string) => {
    setData((d) => ({ ...d, mainCur: code }))
    setBalCur(code)
  }, [])

  /* ---------------- accounts ---------------- */

  /**
   * Open the form empty for a new account — a savings one when asked — or
   * filled to change one.
   */
  const openAccForm = useCallback(
    (a?: Account, savings = false) => {
      setAccForm((cur) => {
        if (a && cur && cur.id === a.id) return null
        return a
          ? {
              id: a.id,
              name: a.name,
              kind: a.kind,
              curs: a.curs.slice(),
              savings: !!a.savings,
              counted: !a.excluded,
            }
          : { id: null, name: '', kind: 'bank' as Method, curs: [mainCur], savings, counted: true }
      })
      clearErr()
    },
    [mainCur, clearErr],
  )

  const saveAcc = useCallback(() => {
    if (!accForm) return
    const name = accForm.name.trim()
    if (!name) return fail('accname', 'Give it a name.')
    if (name.length > 18) return fail('accname', 'Keep it under 18 characters.')
    const clash = data.accounts.some(
      (a) => a.id !== accForm.id && a.name.toLowerCase() === name.toLowerCase(),
    )
    if (clash) return fail('accname', 'You already have one with that name.')
    const curs = accForm.curs.filter((c) => selCurs.includes(c))
    if (!curs.length) return fail('acccur', 'Pick at least one currency.')
    // A currency taken off an account never takes its money with it. One
    // swapped for another (RWF for USD) moves the amount across as it is:
    // the account was in the wrong currency, and the field is right there
    // to correct. Otherwise the money is converted into the first currency.
    const was = accForm.id ? data.accounts.find((a) => a.id === accForm.id) : undefined
    const before = was?.curs ?? []
    const removed = before.filter((c) => !curs.includes(c))
    const added = curs.filter((c) => !before.includes(c))
    const swap = removed.length === 1 && added.length === 1
    const shift = (held: Record<string, number>) => {
      const out: Record<string, number> = Object.fromEntries(curs.map((c) => [c, held[c] ?? 0]))
      for (const c of removed) {
        const n = held[c] ?? 0
        if (!n) continue
        if (swap) out[added[0]] += n
        else out[curs[0]] = Math.round((out[curs[0]] + convert(data.rates, n, c, curs[0])) * 100) / 100
      }
      return out
    }
    const moved = removed.some((c) => (data.balances[accForm.id ?? '']?.[c] ?? 0) !== 0 || Number(fBal[accForm.id + '|' + c]))
    const flags = {
      ...(accForm.savings ? { savings: true } : {}),
      ...(!accForm.counted ? { excluded: true } : {}),
    }

    setData((d) => {
      const id = accForm.id ?? newId()
      const next: Account = { id, name, kind: accForm.kind, curs, ...flags }
      return {
        ...d,
        accounts: accForm.id
          ? d.accounts.map((a) => (a.id === id ? next : a))
          : [...d.accounts, next],
        balances: { ...d.balances, [id]: shift(d.balances[id] ?? {}) },
      }
    })
    // The fields on Update balance follow, keeping whatever was typed.
    if (was) {
      setFBal((f) => {
        const typed = Object.fromEntries(before.map((c) => [c, Number(f[was.id + '|' + c]) || 0]))
        const now = shift(typed)
        const out = { ...f }
        for (const c of before) delete out[was.id + '|' + c]
        for (const c of curs) {
          const key = was.id + '|' + c
          out[key] = removed.length ? (now[c] ? String(now[c]) : '') : (f[key] ?? '')
        }
        return out
      })
    }
    setAccForm(null)
    clearErr()
    showToast(
      moved
        ? name + ' holds ' + curs.join(' and ') + ' now. Check the amount.'
        : accForm.id
          ? 'Account updated.'
          : name + ' added.',
      'ok',
    )
  }, [accForm, data.accounts, data.balances, data.rates, fBal, selCurs, fail, clearErr, showToast])

  /**
   * Removing an account. Money still in it goes with it — the confirm says
   * how much first. Refused only while a loan or debt runs through it, as
   * its repayments would have nowhere to land.
   */
  const askRemoveAcc = useCallback(
    (a: Account) => {
      if (data.accounts.length <= 1) return fail('accrm', 'Keep at least one account.')
      if (data.loans.some((l) => l.accountId === a.id && owed(l) > 0.005)) {
        return fail('accrm', 'A loan or debt still runs through ' + a.name + '. Settle it first.')
      }
      const held = Object.entries(data.balances[a.id] ?? {}).filter(([, v]) => v !== 0)
      setConfirm({
        title: 'Remove ' + a.name + '?',
        body: held.length
          ? 'It holds ' +
            held.map(([c, v]) => fmtIn(v, c)).join(' and ') +
            (a.excluded ? '.' : '. That comes out of your total balance.')
          : 'It holds nothing.',
        cta: 'Remove',
        danger: true,
        yes: () => {
          setData((d) => {
            const balances = { ...d.balances }
            delete balances[a.id]
            return { ...d, accounts: d.accounts.filter((x) => x.id !== a.id), balances }
          })
          setFBal((f) =>
            Object.fromEntries(Object.entries(f).filter(([k]) => !k.startsWith(a.id + '|'))),
          )
          setAccForm(null)
          clearErr()
          showToast(a.name + ' removed.', 'ok')
        },
      })
    },
    [data.accounts.length, data.balances, data.loans, fail, clearErr, fmtIn, showToast],
  )

  /* ---------------- money lent ---------------- */

  const openLoanForm = useCallback(
    (owe = false) => {
      setLoanForm({
        person: '',
        amt: '',
        accountId: accounts[0]?.id ?? '',
        cur: accounts[0]?.curs[0] ?? mainCur,
        owe,
        moves: true,
      })
      setRepay(null)
      clearErr()
    },
    [accounts, mainCur, clearErr],
  )

  /**
   * Lend or borrow. Moving now, lent money leaves the account and borrowed
   * money comes into it; otherwise the balance already has it and it is
   * only tracked. Neither is spending or income.
   */
  const saveLoan = useCallback(() => {
    if (!loanForm) return
    const { owe, moves } = loanForm
    const person = loanForm.person.trim()
    if (!person) return fail('lperson', owe ? 'Who do you owe?' : 'Who did you lend it to?')
    const v = toNumber(loanForm.amt)
    if (v <= 0) return fail('lamt', 'Give it an amount.')
    const acc = accounts.find((a) => a.id === loanForm.accountId)
    if (!acc) return fail('lacc', 'Pick an account.')
    const cur = selCurs.includes(loanForm.cur) ? loanForm.cur : acc.curs[0]
    setData((d) => {
      // In a currency the account did not hold yet: it holds it now.
      const adds = !acc.curs.includes(cur)
      const loan: Loan = {
        id: newId(),
        person,
        amt: v,
        accountId: acc.id,
        cur,
        at: Date.now(),
        repayments: [],
        ...(owe ? { owe: true } : {}),
        ...(moves ? {} : { before: true }),
      }
      return {
        ...d,
        accounts: adds
          ? d.accounts.map((a) => (a.id === acc.id ? { ...a, curs: [...a.curs, cur] } : a))
          : d.accounts,
        balances: adds
          ? { ...d.balances, [acc.id]: { ...(d.balances[acc.id] ?? {}), [cur]: 0 } }
          : d.balances,
        loans: [loan, ...d.loans],
      }
    })
    setLoanForm(null)
    clearErr()
    const amt = fmtIn(v, cur)
    showToast(
      owe
        ? moves
          ? 'Borrowed ' + amt + ' from ' + person + ', into ' + acc.name + '.'
          : 'You owe ' + person + ' ' + amt + '.'
        : moves
          ? 'Lent ' + amt + ' to ' + person + ', from ' + acc.name + '.'
          : person + ' owes you ' + amt + '.',
      'ok',
    )
  }, [loanForm, accounts, selCurs, fail, clearErr, showToast, fmtIn])

  /** The one Add button: every form closes, then the chosen one opens. */
  const openAdd = useCallback(
    (kind: AddKind | null) => {
      setPlanForm(null)
      setIncomeForm(null)
      setLoanForm(null)
      setRepay(null)
      setSafetyForm(null)
      clearErr()
      if (kind === 'plan') setPlanForm({ id: null, name: '', amt: '', cur: mainCur, prio: 1, date: '' })
      if (kind === 'income')
        setIncomeForm({ id: null, name: '', amt: '', cur: mainCur, date: '', counted: false })
      if (kind === 'lent' || kind === 'debt') openLoanForm(kind === 'debt')
      if (kind === 'safety') openSafety()
    },
    [mainCur, clearErr, openLoanForm, openSafety],
  )

  const openRepay = useCallback(
    (loanId: string) => {
      setRepay((cur) => (cur && cur.loanId === loanId ? null : { loanId, amt: '' }))
      setLoanForm(null)
      clearErr()
    },
    [clearErr],
  )

  /** Paid back, in part or in full: it returns to the account it left. */
  const saveRepay = useCallback(() => {
    if (!repay) return
    const loan = data.loans.find((l) => l.id === repay.loanId)
    if (!loan) return setRepay(null)
    const left = owed(loan)
    const v = repay.amt === '' ? left : toNumber(repay.amt)
    if (v <= 0) return fail('rpamt', 'Give it an amount.')
    if (v > left + 0.005) return fail('rpamt', 'Only ' + fmtIn(left, loan.cur) + ' is left.')
    setData((d) => ({
      ...d,
      loans: d.loans.map((l) =>
        l.id === loan.id
          ? { ...l, repayments: [...l.repayments, { id: newId(), amt: v, at: Date.now() }] }
          : l,
      ),
    }))
    setRepay(null)
    clearErr()
    const all = v >= left - 0.005
    showToast(
      loan.owe
        ? all
          ? 'Debt to ' + loan.person + ' paid off.'
          : 'Paid ' + fmtIn(v, loan.cur) + ' to ' + loan.person + '.'
        : all
          ? loan.person + ' has paid it all back.'
          : fmtIn(v, loan.cur) + ' back from ' + loan.person + '.',
      'ok',
    )
  }, [repay, data.loans, fail, clearErr, showToast, fmtIn])

  /** A loan or debt entered by mistake: gone, as if it never happened. */
  const askDeleteLoan = useCallback(
    (loanId: string) => {
      const loan = data.loans.find((l) => l.id === loanId)
      if (!loan) return
      setConfirm({
        title: loan.owe ? 'Remove the debt to ' + loan.person + '?' : 'Remove the loan to ' + loan.person + '?',
        body: 'For one entered by mistake: it is as if it never happened.',
        cta: 'Remove',
        danger: true,
        yes: () => {
          tomb.current.add(loan.id)
          setData((d) => ({ ...d, loans: d.loans.filter((l) => l.id !== loan.id) }))
          setRepay(null)
          showToast(loan.owe ? 'Debt removed.' : 'Loan removed.', 'ok')
        },
      })
    },
    [data.loans, showToast],
  )

  /* ---------------- phases ---------------- */

  const goPhases = useCallback(() => {
    setPhaseForm(null)
    clearErr()
    setScreen('phases')
    setBack('stats')
  }, [clearErr])

  const openPhase = useCallback(
    (id: string, from: Screen = 'phases') => {
      setViewPhase(id)
      setScreen('phase')
      setBack(from)
    },
    [],
  )

  const openPhaseForm = useCallback(
    (ph?: Phase) => {
      setPhaseForm((cur) => {
        if (ph && cur && cur.id === ph.id) return null
        return ph
          ? { id: ph.id, name: ph.name, from: ph.from, to: ph.to }
          : { id: null, name: '', from: today(), to: '' }
      })
      clearErr()
    },
    [clearErr],
  )

  const savePhase = useCallback(() => {
    if (!phaseForm) return
    const name = phaseForm.name.trim()
    if (!name) return fail('phname', 'Give the phase a name.')
    if (!phaseForm.from) return fail('phfrom', 'Say when it started.')
    if (phaseForm.to && phaseForm.to < phaseForm.from) {
      return fail('phto', 'It cannot end before it started.')
    }
    // Only one phase runs at a time: a second open-ended one would leave
    // it unclear which one today's expenses belong to.
    const other = data.phases.find((x) => !x.to && x.id !== phaseForm.id)
    if (!phaseForm.to && other) {
      return fail('phto', 'End ' + other.name + ' first, or give this one an end date.')
    }
    const was = phaseForm.id ? data.phases.find((x) => x.id === phaseForm.id) : undefined
    const saved: Phase = {
      id: phaseForm.id ?? newId(),
      name,
      from: phaseForm.from,
      to: phaseForm.to,
      ...(was?.offBooks ? { offBooks: true } : {}),
    }
    setData((d) => ({
      ...d,
      phases: phaseForm.id
        ? d.phases.map((x) => (x.id === phaseForm.id ? saved : x))
        : [...d.phases, saved],
    }))
    setPhaseForm(null)
    // A new one is selected, so History opens straight onto it.
    if (!phaseForm.id) setHistPeriod(saved.id)
    showToast(phaseForm.id ? 'Phase updated.' : name + ' added.', 'ok')
  }, [phaseForm, data.phases, fail, showToast])

  /** Close a running phase today, which is how one season becomes the last. */
  const endPhase = useCallback(
    (ph: Phase) => {
      setData((d) => ({
        ...d,
        phases: d.phases.map((x) => (x.id === ph.id ? { ...x, to: today() } : x)),
      }))
      showToast(ph.name + ' ended today.', 'ok')
    },
    [showToast],
  )

  const askRemovePhase = useCallback(
    (ph: Phase) => {
      setConfirm({
        title: 'Remove ' + ph.name + '?',
        body: 'The expenses stay exactly where they are — only the name for that stretch goes.',
        cta: 'Remove',
        danger: true,
        yes: () => {
          tomb.current.add(ph.id)
          setData((d) => ({ ...d, phases: d.phases.filter((x) => x.id !== ph.id) }))
          setPhaseForm(null)
          setHistPeriod((cur) => (cur === ph.id ? null : cur))
          if (viewPhase === ph.id) setScreen('phases')
          showToast('Phase removed.', 'ok')
        },
      })
    },
    [viewPhase, showToast],
  )

  /* ---------------- pro ---------------- */

  /* ---------------- phases on the History screen ---------------- */

  /**
   * Start a phase from today. What is recorded while it runs falls into it;
   * the months take over again once it is ended.
   */
  const startPhase = useCallback(() => {
    const name = (newPhase ?? '').trim()
    if (!name) return fail('newphase', 'Give it a name.')
    if (data.phases.some((p) => !p.to)) return fail('newphase', 'End the running phase first.')
    const ph: Phase = { id: newId(), name, from: today(), to: '' }
    setData((d) => ({ ...d, phases: [...d.phases, ph] }))
    setNewPhase(null)
    setHistPeriod(ph.id)
    clearErr()
    showToast(name + ' started.', 'ok')
  }, [newPhase, data.phases, fail, clearErr, showToast])

  /** In or out of the totals. The graphs draw it either way. */
  const togglePhaseBooks = useCallback(
    (ph: Phase) => {
      setData((d) => ({
        ...d,
        phases: d.phases.map((p) =>
          p.id === ph.id ? (p.offBooks ? { ...p, offBooks: undefined } : { ...p, offBooks: true }) : p,
        ),
      }))
      showToast(ph.offBooks ? ph.name + ' counts again.' : ph.name + ' is out of the totals.', 'ok')
    },
    [showToast],
  )

  /* ---------------- recording into a phase ---------------- */

  /**
   * Open the little form under a phase, or close it. The day starts at
   * today while the phase runs, else at its last day, and is held inside
   * the phase's dates — that is what places the expense where it belongs.
   */
  const openPhaseRec = useCallback(
    (ph: Phase) => {
      setPhaseRec((cur) => {
        if (cur && cur.phaseId === ph.id) return null
        const t = today()
        const over = !!ph.to && ph.to < t
        const day = over ? ph.to : ph.from > t ? ph.from : t
        return { phaseId: ph.id, amt: '', method: null, note: '', day }
      })
      clearErr()
    },
    [clearErr],
  )

  const savePhaseRec = useCallback(() => {
    if (!phaseRec) return
    const ph = data.phases.find((p) => p.id === phaseRec.phaseId)
    if (!ph) return setPhaseRec(null)
    const v = toNumber(phaseRec.amt)
    if (v <= 0) return fail('pramt', 'Give it an amount.')
    if (!phaseRec.method) return fail('prmethod', 'Pick how you paid.')
    const t = today()
    const last = ph.to && ph.to < t ? ph.to : t
    if (!phaseRec.day || phaseRec.day < ph.from || phaseRec.day > last) {
      return fail(
        'prday',
        'Pick a day inside ' +
          ph.name +
          ': ' +
          shortDate(ph.from) +
          ' to ' +
          (last === t ? 'today' : shortDate(last)) +
          '.',
      )
    }
    const item: Expense = {
      id: newId(),
      amount: v,
      method: phaseRec.method,
      note: phaseRec.note.trim(),
      cur: mainCur,
      at: atOn(phaseRec.day),
    }
    setData((d) => ({
      ...d,
      items: [item, ...d.items],
      cats: rememberCategory(d.cats, item.note),
      cleared: false,
    }))
    setPhaseRec(null)
    clearErr()
    showToast(
      'Recorded ' +
        fmt(v) +
        ' into ' +
        ph.name +
        ', ' +
        (phaseRec.day === t ? 'today' : shortDate(phaseRec.day)) +
        '.',
      'ok',
    )
  }, [phaseRec, data.phases, mainCur, fail, clearErr, fmt, showToast])

  /* ---------------- reminders ---------------- */

  /**
   * On: ask the phone once for permission, then remind. The switch is on
   * the data, so it follows the person, but the permission is the phone's.
   */
  const toggleRemind = useCallback(async () => {
    const on = !data.settings.remind
    if (on) {
      const ok = await askToRemind()
      if (!ok) {
        showToast('Your phone is not allowing notes from this app.')
      } else {
        void askPeriodicChecks()
        showToast('You will be reminded two days before, and on the day.', 'ok')
      }
    }
    setData((d) => ({ ...d, settings: { ...d.settings, remind: on } }))
  }, [data.settings.remind, showToast])

  /* ---------------- ways of paying ---------------- */

  /** Keep a way of paying off the recorder, or bring it back. */
  const toggleMethod = useCallback(
    (m: Method) => {
      const hidden = data.settings.hiddenMethods
      const hiding = !hidden.includes(m)
      if (hiding && METHODS.length - hidden.length <= 1) return showToast('Keep one way to pay.')
      setData((d) => ({
        ...d,
        settings: {
          ...d.settings,
          hiddenMethods: hiding
            ? [...d.settings.hiddenMethods, m]
            : d.settings.hiddenMethods.filter((x) => x !== m),
        },
      }))
      if (hiding && method === m) setMethod(null)
    },
    [data.settings.hiddenMethods, method, showToast],
  )

  /** The tour is done with, by Start or by Skip; it does not come back. */
  const finishTour = useCallback(() => {
    markIntroSeen()
    if (!userRef.current) {
      // The intro before any account: on to making one.
      setScreen('signup')
      return
    }
    setData((d) => ({ ...d, settings: { ...d.settings, seenTour: true } }))
    setScreen('home')
    setBack('home')
  }, [])

  /* ---------------- error screen ---------------- */

  const retry = useCallback(() => {
    // Nothing to retry while the Firebase keys are missing — the build
    // itself has to be fixed — so the screen stays put and says why.
    if (!isConfigured) return
    freeze('Trying again', FREEZE.retry, () => {
      setScreen(user ? 'home' : 'signin')
    })
  }, [freeze, user])

  /* ---------------- chip order ---------------- */

  const catFreq = useMemo(() => {
    const freq: Record<string, number> = {}
    for (const i of data.items) if (i.note) freq[i.note] = (freq[i.note] || 0) + 1
    return freq
  }, [data.items])

  // The one used most recently first, so this morning's coffee is one tap away.
  const orderedCats = useMemo(() => recentCats(data.cats, data.items), [data.cats, data.items])

  /** Days in a row with something recorded, and the best run. */
  const streak = useMemo(() => streaks(data.items), [data.items])

  // The card shows one ultimate total, not a slice per currency: every
  // currency's money, plans and income are converted at the current rates
  // and added up, then expressed in whichever currency is being viewed.
  // Three pots, each at today's rates in the currency being viewed:
  //   Total balance — every account counted in the total, savings too;
  //   Money in hand — the everyday ones only: what can be reached now;
  //   Savings — the difference: money put away.
  // Spendable starts from the total balance, savings included.
  const balanceAll = totalBalance(data.rates, data, selCurs, activeCur)
  const balance = totalBalance(
    data.rates,
    { ...data, accounts: data.accounts.map((a) => (a.savings ? { ...a, excluded: true } : a)) },
    selCurs,
    activeCur,
  )
  const savingsBal = balanceAll - balance
  /** The expenses that count: everything outside a phase kept off the books. */
  const counted = useMemo(() => countedItems(data.items, data.phases), [data.items, data.phases])
  /** Plans and incomes due today or within two days. */
  const due = useMemo(() => dueSoon(data.plans, data.incomes), [data.plans, data.incomes])

  /* ---------------- reminders, kept in step ---------------- */

  // Whatever is due goes to the worker as it changes, and is shown right
  // away when the app is open or comes back to the front.
  useEffect(() => {
    if (!ready || !user || !data.settings.remind || SAMPLE) return
    void handToWorker(due)
    const check = () => {
      if (document.visibilityState !== 'visible') return
      void remindNow(due)
      nudgeWorker()
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => document.removeEventListener('visibilitychange', check)
  }, [ready, user, data.settings.remind, due])

  const plansOff = plansTake(data.rates, data.plans, activeCur)
  const safetyOff = safetyTake(data.rates, data.safety, activeCur)
  const incomeIn = countedIncome(data.rates, data.incomes, activeCur)
  // What you owe is as certain as a P1: it comes off spendable in full.
  const debtsOff = debtsTake(data.rates, data.loans, activeCur)
  // Spendable counts savings too: they are yours to use, just not in hand.
  const spend = balanceAll - plansOff - safetyOff - debtsOff + incomeIn
  const shortfall = p1Shortfall(data.rates, balanceAll - debtsOff, data.plans, activeCur)

  return {
    // state
    ready,
    user,
    data,
    screen,
    back,
    selCurs,
    mainCur,
    activeCur,
    balance,
    balanceAll,
    savingsBal,
    plansOff,
    safetyOff,
    incomeIn,
    debtsOff,
    spend,
    shortfall,
    amt,
    num,
    method,
    note,
    fName,
    fEmail,
    fPass,
    fNew,
    fNew2,
    newCat,
    catEdit,
    newCur,
    formError,
    errField,
    toast,
    confirm,
    busy,
    fBal,
    planForm,
    incomeForm,
    fSafety,
    safetyForm,
    setSafetyForm,
    editId,
    eAmt,
    eNote,
    eDetail,
    eMethod,
    eDate,
    catFreq,
    orderedCats,
    canUsePhone,
    canUseCloud: isConfigured,
    sent,
    accounts,
    methods,
    counted,
    due,
    typing,
    incomeRec,
    streak,
    accForm,
    loanForm,
    repay,
    phaseForm,
    viewPhase,
    phaseRec,
    histPeriod,
    newPhase,

    // setters
    setAmt,
    setMethod,
    setNote,
    setTyping,
    setIncomeRec,
    setFName,
    setFEmail,
    setFPass,
    setFNew,
    setFNew2,
    setNewCat,
    setCatEdit,
    setNewCur,
    setFBal,
    setPlanForm,
    setIncomeForm,
    setAccForm,
    setLoanForm,
    setRepay,
    setPhaseForm,
    setPhaseRec,
    setHistPeriod,
    setNewPhase,
    setEAmt,
    setENote,
    setEDetail,
    setEMethod,
    setEDate,
    setBalCur,
    setConfirm,
    clearErr,

    // helpers
    fmt,
    fmtIn,
    accName,
    methodName,
    shownRate,
    editRate,
    canRemoveCur,

    // actions
    go,
    goBack,
    goBalance,
    openAccForm,
    saveAcc,
    openLoanForm,
    openAdd,
    saveLoan,
    openRepay,
    saveRepay,
    askDeleteLoan,
    askRemoveAcc,
    goPhases,
    openPhase,
    openPhaseForm,
    savePhase,
    endPhase,
    askRemovePhase,
    startPhase,
    togglePhaseBooks,
    openPhaseRec,
    savePhaseRec,
    toggleMethod,
    toggleRemind,
    receiveIncome,
    finishTour,
    openPlanForm,
    savePlan,
    askDeletePlan,
    payPlan,
    unpayPlan,
    undoToast,
    openIncomeForm,
    saveIncome,
    askDeleteIncome,
    toggleCounted,
    editSafety,
    saveSafety,
    resetSafety,
    openSafety,
    setSafetyCur,
    signUp,
    signIn,
    signInWithGoogle,
    askSignOut,
    unlockWithPhone,
    enablePhoneUnlock,
    disablePhoneUnlock,
    goForgot,
    sendReset,
    record,
    recordIncome,
    askDelete,
    openEditor,
    saveEdit,
    askClear,
    askDeleteAccount,
    saveBalance,
    addCur,
    toggleCur,
    removeCur,
    addCat,
    removeCat,
    openCatEdit,
    saveCatEdit,
    saveName,
    saveEmail,
    savePassword,
    setSetting,
    setMainCur,
    retry,
    showToast,
    sample: SAMPLE,
    openSample,
    // With sample data on screen, what would reach the account only says so.
    ...(SAMPLE
      ? {
          saveName: sampleOnly,
          saveEmail: sampleOnly,
          savePassword: sampleOnly,
          askDeleteAccount: sampleOnly,
          enablePhoneUnlock: sampleOnly,
          toggleRemind: sampleOnly,
          askSignOut: leaveSample,
        }
      : {}),
  }
}

export type App = ReturnType<typeof useApp>
