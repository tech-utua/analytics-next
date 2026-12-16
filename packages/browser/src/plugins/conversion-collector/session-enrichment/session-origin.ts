import { OC_PARAM, decodeOcToken } from '../lib/oc-token'
import { OC_RAW_SESSION_KEY, getStoredOcMetadata } from '../lib/oc-capture'

/**
 * Guardas de chegada da regra de sessão (AU-791, desenho em
 * acquisition-context `conversion-pipeline/session-manager-sincrono.md`).
 *
 * Rodam uma vez por carregamento de documento, depois da G1 (inatividade),
 * que continua no session manager. A primeira que disparar abre sessão nova:
 *
 * - G2: `oc` de e-mail com disparo (`tId`) diferente do que abriu a sessão
 * - G4: click id diferente do guardado (cru, sem mexer na caixa, D14)
 * - G5: `utm_source`/`utm_medium`/`utm_campaign` normalizados diferentes
 * - G6: host do referrer externo diferente do que abriu a sessão
 *
 * G4–G6 só rodam com referrer externo ou ausente (D17): navegação interna
 * nunca gira. Valor vazio na chegada nunca gira. A G3 (`_cp` do quiz) fica na
 * leitura do `_cp` (AU-793).
 */

export const ORIGIN_COOKIE = '_utua_session_origin'
export const ORIGIN_LS_KEY = 'utua_session_origin'

/** Ordem de leitura quando a URL traz mais de um click id. */
export const CLICK_ID_PARAMS = [
  'gclid',
  'gbraid',
  'wbraid',
  'fbclid',
  'ttclid',
] as const

export type ArrivalGuard = 'G2' | 'G4' | 'G5' | 'G6'

/** O que abriu a sessão. Fica ligado ao `sid` para nunca valer para outra. */
export interface SessionOrigin {
  sid: string
  /** `source|medium|campaign` em minúsculas e sem espaços nas pontas. */
  utm?: string
  /** `nome=valor` do click id, cru. */
  clickId?: string
  /** Host do referrer externo, sem `www.`. */
  referrer?: string
  /** `tId` do `oc` do e-mail. */
  tId?: string
}

export interface Arrival {
  utm?: string
  clickId?: string
  referrer?: string
  tId?: string
  /** Referrer do mesmo site: G4–G6 não rodam. */
  internal: boolean
}

function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, '')
}

/**
 * Mesmo site: mesmo host (sem `www.`) ou, com `cookieDomain`, os dois hosts
 * dentro dele. Sem `cookieDomain` não dá para saber o domínio registrável sem
 * a lista de sufixos públicos, então `chat.utua.com.br` → `utua.com.br` só
 * conta como interno quando o site configura `sessionCookieDomain`.
 */
export function isSameSite(
  hostA: string,
  hostB: string,
  cookieDomain?: string
): boolean {
  const a = stripWww(hostA)
  const b = stripWww(hostB)
  if (a === b) return true
  if (!cookieDomain) return false
  const base = stripWww(cookieDomain.replace(/^\./, ''))
  const inBase = (host: string) => host === base || host.endsWith(`.${base}`)
  return inBase(a) && inBase(b)
}

function readUtm(params: URLSearchParams): string | undefined {
  const parts = ['utm_source', 'utm_medium', 'utm_campaign'].map((key) =>
    (params.get(key) ?? '').trim().toLowerCase()
  )
  return parts.some(Boolean) ? parts.join('|') : undefined
}

function readClickId(params: URLSearchParams): string | undefined {
  for (const name of CLICK_ID_PARAMS) {
    const value = params.get(name)
    if (value) return `${name}=${value}`
  }
  return undefined
}

function readSessionStorage(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

/**
 * `tId` do `oc` desta chegada, sem consumir nada: a captura (AU-813) pode
 * rodar depois deste enrichment no mesmo evento. Ordem: URL → snippet inline →
 * último `oc` guardado na aba.
 */
function readOcTId(params: URLSearchParams): string | undefined {
  const fromUrl = params.getAll(OC_PARAM).pop()
  const raw = fromUrl ?? readSessionStorage(OC_RAW_SESSION_KEY)
  if (raw) {
    const meta = decodeOcToken(raw)
    if (meta?.tId) return meta.tId
  }
  return getStoredOcMetadata()?.tId || undefined
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname || undefined
  } catch {
    return undefined
  }
}

export function readArrival(cookieDomain?: string): Arrival {
  const params = new URLSearchParams(window.location.search)
  const referrerHost = document.referrer ? hostOf(document.referrer) : undefined
  const internal =
    referrerHost !== undefined &&
    isSameSite(referrerHost, window.location.hostname, cookieDomain)

  return {
    utm: readUtm(params),
    clickId: readClickId(params),
    referrer: referrerHost && !internal ? stripWww(referrerHost) : undefined,
    tId: readOcTId(params),
    internal,
  }
}

/** A primeira guarda que dispara, ou `null` para continuar a sessão. */
export function evaluateArrivalGuards(
  origin: SessionOrigin,
  arrival: Arrival
): ArrivalGuard | null {
  const differs = (incoming?: string, stored?: string) =>
    incoming !== undefined && incoming !== stored

  if (differs(arrival.tId, origin.tId)) return 'G2'
  if (arrival.internal) return null
  if (differs(arrival.clickId, origin.clickId)) return 'G4'
  if (differs(arrival.utm, origin.utm)) return 'G5'
  if (differs(arrival.referrer, origin.referrer)) return 'G6'
  return null
}

export function originFromArrival(
  sid: string,
  arrival: Arrival
): SessionOrigin {
  const origin: SessionOrigin = { sid }
  if (arrival.utm) origin.utm = arrival.utm
  if (arrival.clickId) origin.clickId = arrival.clickId
  if (arrival.referrer) origin.referrer = arrival.referrer
  if (arrival.tId) origin.tId = arrival.tId
  return origin
}

function parseOrigin(raw: string | null): SessionOrigin | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as SessionOrigin).sid === 'string'
    ) {
      return parsed as SessionOrigin
    }
  } catch {
    // valor corrompido: ignora
  }
  return null
}

/** Origem guardada para este `sid`, ou `null` (ausente ou de outra sessão). */
export function readOrigin(
  sid: string,
  getCookie: (name: string) => string | null
): SessionOrigin | null {
  let fromLs: string | null = null
  try {
    fromLs = window.localStorage?.getItem(ORIGIN_LS_KEY) ?? null
  } catch {
    // storage bloqueado
  }
  for (const raw of [getCookie(ORIGIN_COOKIE), fromLs]) {
    const origin = parseOrigin(raw)
    if (origin?.sid === sid) return origin
  }
  return null
}

export function serializeOrigin(origin: SessionOrigin): string {
  return JSON.stringify(origin)
}
