import { generateUuidV4, isValidUuidV4 } from '../lib/uuid'
import {
  ORIGIN_COOKIE,
  ORIGIN_LS_KEY,
  evaluateArrivalGuards,
  originFromArrival,
  readArrival,
  readOrigin,
  serializeOrigin,
  type SessionOrigin,
} from './session-origin'

export const SESSION_COOKIE = '_utua_session'
export const ACTIVITY_COOKIE = '_utua_last_activity'
export const SESSION_LS_KEY = 'utua_session'
export const ACTIVITY_LS_KEY = 'utua_last_activity'

/**
 * Inactivity window — must match the worker's `SESSION_INACTIVITY_TTL`
 * (30 minutes), which governs the Redis `session:` keys the finalizer reads.
 *
 * It used to be 5 minutes here against 30 in the worker. The browser rotated
 * the id four times inside one window the backend still considered a single
 * live session, so an ordinary 20-minute visit with reading pauses landed in
 * ClickHouse as several sessions — inflating session counts and splitting the
 * attribution across them.
 */
export const SESSION_INACTIVITY_MS = 30 * 60 * 1000

/**
 * Cookie max-age safety net. Deliberately longer than the inactivity window:
 * at equal values a user idling just under the window would find the cookie
 * already expired and start a new session anyway. The cookie is rewritten on
 * every event (see touchSessionStorage), so the extra margin never extends a
 * session on its own — expiry is decided by the inactivity logic.
 */
export const SESSION_COOKIE_MAX_AGE_SEC = 45 * 60

/**
 * The origin only matters while its session lives, and it is bound to the
 * `sid`, so a stale one is ignored. A day covers any session the inactivity
 * window lets live without rewriting the cookie on every event.
 */
const ORIGIN_COOKIE_MAX_AGE_SEC = 24 * 60 * 60

export interface SessionIdOptions {
  /** Host-supplied session id. Callers are expected to validate it beforehand. */
  custom?: () => string
  /** Emits the session cookies on this domain (e.g. `.utua.work`) so the session survives subdomain hops. */
  cookieDomain?: string
}

/**
 * Last-resort tier: keeps the session stable within a page load when cookies and
 * localStorage are both unavailable (Safari private mode/ITP, third-party iframe,
 * CMP blocking storage before consent). Without it every event mints a new id.
 */
let memorySessionId: string | null = null
let memoryLastActivity = 0

let hostOnlyCookiesCleared = false

/** The arrival guards (G2, G4–G6) run once per document load. */
let arrivalEvaluated = false

export function getCookie(name: string): string | null {
  if (typeof document === 'undefined') {
    return null
  }
  try {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const match = document.cookie.match(
      new RegExp(`(?:^|; )${escaped}=([^;]*)`)
    )
    return match?.[1] != null ? decodeURIComponent(match[1]) : null
  } catch {
    return null
  }
}

function setCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  domain?: string
): void {
  if (typeof document === 'undefined') {
    return
  }
  const maxAge = Math.max(1, Math.ceil(maxAgeSeconds))
  const secure =
    typeof window !== 'undefined' && window.location?.protocol === 'https:'
      ? '; Secure'
      : ''
  const domainAttr = domain ? `; domain=${domain}` : ''
  try {
    document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(
      value
    )}; path=/${domainAttr}; max-age=${maxAge}; SameSite=Lax${secure}`
  } catch {
    // cookies blocked
  }
}

/**
 * A host-only cookie and a `domain=` cookie coexist under the same name, and the
 * order `document.cookie` returns them in is unspecified — so a leftover host-only
 * cookie would make reads flip between two sessions. Drop it once per page load,
 * after the current session has already been read.
 */
function clearHostOnlyCookies(): void {
  if (hostOnlyCookiesCleared || typeof document === 'undefined') {
    return
  }
  hostOnlyCookiesCleared = true
  try {
    for (const name of [SESSION_COOKIE, ACTIVITY_COOKIE, ORIGIN_COOKIE]) {
      document.cookie = `${encodeURIComponent(
        name
      )}=; path=/; max-age=0; SameSite=Lax`
    }
  } catch {
    // cookies blocked
  }
}

function readLs(key: string): string | null {
  try {
    return window.localStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

function writeLs(key: string, value: string): void {
  try {
    window.localStorage?.setItem(key, value)
  } catch {
    // storage blocked
  }
}

function toTimestamp(raw: string | null): number {
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function touchSessionStorage(
  sessionId: string,
  activityMs: number,
  cookieDomain?: string
): void {
  memorySessionId = sessionId
  memoryLastActivity = activityMs

  if (cookieDomain) {
    clearHostOnlyCookies()
  }

  setCookie(SESSION_COOKIE, sessionId, SESSION_COOKIE_MAX_AGE_SEC, cookieDomain)
  setCookie(
    ACTIVITY_COOKIE,
    String(activityMs),
    SESSION_COOKIE_MAX_AGE_SEC,
    cookieDomain
  )
  writeLs(SESSION_LS_KEY, sessionId)
  writeLs(ACTIVITY_LS_KEY, String(activityMs))
}

function writeOrigin(origin: SessionOrigin, cookieDomain?: string): void {
  const value = serializeOrigin(origin)
  setCookie(ORIGIN_COOKIE, value, ORIGIN_COOKIE_MAX_AGE_SEC, cookieDomain)
  writeLs(ORIGIN_LS_KEY, value)
}

/**
 * Runs the arrival guards against the live session, once per document load.
 * Returns `true` when one fired and the session must rotate. A session with no
 * origin (opened before AU-791, or rotated by G1 mid-page) never rotates here:
 * it adopts this arrival as its origin when the arrival came from outside.
 */
function arrivalRotates(sessionId: string, cookieDomain?: string): boolean {
  const arrival = readArrival(cookieDomain)
  const origin = readOrigin(sessionId, getCookie)
  if (!origin) {
    if (!arrival.internal) {
      writeOrigin(originFromArrival(sessionId, arrival), cookieDomain)
    }
    return false
  }
  return evaluateArrivalGuards(origin, arrival) !== null
}

/**
 * Picks the first tier that holds a session id: cookie → localStorage → memory.
 * A missing/unparseable activity stamp yields `0`, which callers treat as "alive"
 * rather than expired — losing the stamp alone must not rotate a valid session.
 */
export function readSessionPair(): {
  sessionId: string | null
  lastActivity: number
} {
  const cookieId = getCookie(SESSION_COOKIE)
  if (cookieId) {
    return {
      sessionId: cookieId,
      lastActivity: toTimestamp(getCookie(ACTIVITY_COOKIE)),
    }
  }

  const lsId = readLs(SESSION_LS_KEY)
  if (lsId) {
    return {
      sessionId: lsId,
      lastActivity: toTimestamp(readLs(ACTIVITY_LS_KEY)),
    }
  }

  if (memorySessionId) {
    return { sessionId: memorySessionId, lastActivity: memoryLastActivity }
  }

  return { sessionId: null, lastActivity: 0 }
}

export function getCurrentSessionId(): string | undefined {
  if (typeof window === 'undefined') {
    return undefined
  }

  try {
    const existingId =
      getCookie(SESSION_COOKIE) ?? readLs(SESSION_LS_KEY) ?? memorySessionId
    if (existingId && isValidUuidV4(existingId)) {
      return existingId
    }
  } catch {
    // ignore
  }
  return undefined
}

export function getOrCreateSessionId(
  optionsOrCustom?: SessionIdOptions | (() => string)
): string {
  const options: SessionIdOptions =
    typeof optionsOrCustom === 'function'
      ? { custom: optionsOrCustom }
      : optionsOrCustom ?? {}

  if (options.custom) {
    return options.custom()
  }

  if (typeof window === 'undefined') {
    return generateUuidV4()
  }

  const now = Date.now()
  const firstInLoad = !arrivalEvaluated
  arrivalEvaluated = true

  try {
    const { sessionId: existingId, lastActivity } = readSessionPair()

    if (
      existingId &&
      isValidUuidV4(existingId) &&
      (lastActivity === 0 || now - lastActivity <= SESSION_INACTIVITY_MS) &&
      !(firstInLoad && arrivalRotates(existingId, options.cookieDomain))
    ) {
      touchSessionStorage(existingId, now, options.cookieDomain)
      return existingId
    }
  } catch {
    // fall through
  }

  const nextId = generateUuidV4()
  try {
    touchSessionStorage(nextId, now, options.cookieDomain)
    if (firstInLoad) {
      writeOrigin(
        originFromArrival(nextId, readArrival(options.cookieDomain)),
        options.cookieDomain
      )
    }
  } catch {
    // storage unavailable
  }
  return nextId
}

/**
 * Makes `sessionId` the current session, as if it had just had activity.
 * Used by the `_cp` handoff (AU-793) to continue the origin's session on the
 * destination. Returns `false`, and changes nothing, when the id is not a
 * UUID v4: the collector would reject every event of that session.
 */
export function adoptSessionId(
  sessionId: string,
  cookieDomain?: string
): boolean {
  if (!isValidUuidV4(sessionId)) return false
  // The `_cp` arrival was already decided by G3: the arrival guards (AU-791)
  // must not rotate the session it just adopted.
  arrivalEvaluated = true
  try {
    touchSessionStorage(sessionId, Date.now(), cookieDomain)
    // The adopted session takes its origin from this arrival's URL, unless
    // this browser already holds the origin of that same session.
    if (!readOrigin(sessionId, getCookie)) {
      writeOrigin(
        originFromArrival(sessionId, readArrival(cookieDomain)),
        cookieDomain
      )
    }
  } catch {
    memorySessionId = sessionId
    memoryLastActivity = Date.now()
  }
  return true
}

/**
 * Opens a new session regardless of the current one and returns its id. Used
 * when an arrival rule says the visit starts a new session (AU-793: `_cp`
 * outside the continuation window).
 */
export function startNewSession(cookieDomain?: string): string {
  const nextId = generateUuidV4()
  adoptSessionId(nextId, cookieDomain)
  return nextId
}

/**
 * Seeds the memory tier with the session the synchronous `<head>` script
 * decided (`window.UTUA_SESSION_ID`, AU-792). The memory tier is only read
 * when neither cookie nor localStorage holds a session, so this only matters
 * with storage blocked: events then keep the id that went to the GAM instead
 * of minting another one. Never replaces an id already in memory.
 */
export function seedSessionMemory(sessionId: string | undefined): void {
  if (memorySessionId || !sessionId || !isValidUuidV4(sessionId)) return
  memorySessionId = sessionId
  memoryLastActivity = Date.now()
}

/** Test-only: drops the in-memory tier so specs start from a clean slate. */
export function resetSessionMemory(): void {
  memorySessionId = null
  memoryLastActivity = 0
  hostOnlyCookiesCleared = false
  arrivalEvaluated = false
}
