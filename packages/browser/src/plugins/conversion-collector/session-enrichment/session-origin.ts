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
 * - G4: click id diferente do guardado, comparado em minúsculas (D23)
 * - G5: `utm_source`/`utm_medium`/`utm_campaign` normalizados diferentes
 * - G6: domínio registrável do referrer externo diferente do que abriu a
 *   sessão; referrers de anúncio da mesma visita não contam (A9/D23)
 *
 * G4–G6 só rodam com referrer externo ou ausente (D17). Interno = mesmo site
 * ou domínio nosso (A9/D23): navegação interna nunca gira. Valor vazio na
 * chegada nunca gira. A G3 (`_cp` do quiz) fica na leitura do `_cp` (AU-793).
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

/** Domínios nossos além do próprio site (A9). `utua.*` vale para todo TLD. */
const LINKED_DOMAINS = ['ravenfind.com', 'emufind.com']
const LINKED_PREFIX = 'utua.'

/** Anúncio e interstitial da mesma visita: a G6 não gira por eles (A9). */
const AD_REFERRER_DOMAINS = ['googlesyndication.com', 'doubleclick.net']

/** Segundos níveis comuns sob TLD de país (`com.br`, `co.uk`, `com.mx`). */
const SECOND_LEVELS = ['com', 'net', 'org', 'gov', 'edu', 'co', 'ac']

/**
 * O que abriu a sessão. Fica ligado ao `sid` para nunca valer para outra.
 * UTM e click id vão como hash curto: o cookie fica pequeno e não expõe o
 * click id.
 */
export interface SessionOrigin {
  sid: string
  /** Hash de `source|medium|campaign` em minúsculas e sem espaços. */
  utm?: string
  /** Hash de `nome=valor` do click id em minúsculas. */
  clickId?: string
  /** Domínio registrável do referrer externo. */
  referrer?: string
  /** `tId` do `oc` do e-mail. */
  tId?: string
}

/** Valores da chegada já no formato da origem (hash e domínio registrável). */
export interface Arrival {
  utm?: string
  clickId?: string
  referrer?: string
  tId?: string
  /** Referrer do mesmo site ou de domínio nosso: G4–G6 não rodam. */
  internal: boolean
}

/** FNV-1a 32 bits em base 36: curto e estável, só para comparar. */
export function shortHash(value: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, '')
}

/**
 * Domínio registrável aproximado, sem a lista de sufixos públicos: os dois
 * últimos rótulos, ou três sob TLD de país com segundo nível comum
 * (`l.facebook.com` → `facebook.com`, `chat.utua.com.br` → `utua.com.br`).
 */
export function registrableDomain(host: string): string {
  const labels = stripWww(host).split('.')
  if (labels.length <= 2) return labels.join('.')
  const tld = labels[labels.length - 1]
  const sld = labels[labels.length - 2]
  const take = tld.length === 2 && SECOND_LEVELS.includes(sld) ? 3 : 2
  return labels.slice(-take).join('.')
}

function isLinkedDomain(host: string): boolean {
  const domain = registrableDomain(host)
  return domain.startsWith(LINKED_PREFIX) || LINKED_DOMAINS.includes(domain)
}

/**
 * Referrer interno (A9/D23): do mesmo site ou de um domínio nosso. O site é o
 * `cookieDomain` configurado ou, sem ele, o host da página sem `www.`; os
 * subdomínios dele são internos.
 */
export function isInternalReferrer(
  referrerHost: string,
  pageHost: string,
  cookieDomain?: string
): boolean {
  const ref = stripWww(referrerHost)
  const base = stripWww((cookieDomain ?? pageHost).replace(/^\./, ''))
  if (ref === base || ref.endsWith(`.${base}`)) return true
  return isLinkedDomain(ref)
}

function readUtm(params: URLSearchParams): string | undefined {
  const parts = ['utm_source', 'utm_medium', 'utm_campaign'].map((key) =>
    (params.get(key) ?? '').trim().toLowerCase()
  )
  return parts.some(Boolean) ? shortHash(parts.join('|')) : undefined
}

function readClickId(params: URLSearchParams): string | undefined {
  for (const name of CLICK_ID_PARAMS) {
    const value = params.get(name)
    if (value) return shortHash(`${name}=${value}`.toLowerCase())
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
    isInternalReferrer(referrerHost, window.location.hostname, cookieDomain)
  const referrerDomain =
    referrerHost && !internal ? registrableDomain(referrerHost) : undefined

  return {
    utm: readUtm(params),
    clickId: readClickId(params),
    referrer:
      referrerDomain && !AD_REFERRER_DOMAINS.includes(referrerDomain)
        ? referrerDomain
        : undefined,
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
