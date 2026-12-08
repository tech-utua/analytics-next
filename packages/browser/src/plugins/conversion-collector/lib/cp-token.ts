import { isValidUuidV4 } from './uuid'

/**
 * Token `_cp` v1 (AU-785): JSON compactado em base64url sem padding, sem
 * assinatura. Leva identidade e sessão de uma página para outra (`redirect`)
 * ou do e-mail para o site (`email`). Não é segredo nem prova de identidade.
 *
 * Spec: acquisition-context/conversion-pipeline/cp-token-spec.md
 * Vetores: ./__tests__/fixtures/cp-token-vectors.json
 */

/** Nome do parâmetro de URL. */
export const CP_PARAM = '_cp'

/** Versão da carga. Só muda em mudança quebradora. */
export const CP_VERSION = 1

/** Maior `_cp` aceito na leitura. Um token realista fica abaixo de 400. */
export const CP_MAX_LENGTH = 1024

const META_MAX_KEYS = 10
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/

/** Metadados livres da origem: só valores string. */
export type CpMeta = Record<string, string>

/** Clique de uma página para outra, montado pelo SDK no clique. */
export interface CpRedirectToken {
  v: 1
  t: 'r'
  /** `anonymous_id` de origem. */
  aid: string
  /** `user_id` (BGID), quando existe. */
  uid?: string
  /** `session_id` de origem (UUID v4). */
  sid: string
  /** Hora do clique, epoch em segundos. */
  ts: number
  /** Hostname de origem. */
  o: string
  meta?: CpMeta
}

/** Link de e-mail, montado pelo OneControl no envio. Sem `aid`/`sid` (INV-9). */
export interface CpEmailToken {
  v: 1
  t: 'e'
  /** `user_id` (BGID). */
  uid: string
  /** Hora do envio, epoch em segundos. */
  ts: number
  /** Remetente: `"onecontrol"`. */
  o: string
  /** Ids do disparo; `mid` obrigatório. */
  meta: CpMeta & { mid: string }
}

export type CpToken = CpRedirectToken | CpEmailToken

function utf8ToBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToUtf8(raw: string): string | null {
  // Resto 1 nunca sai de base64 válido.
  if (!BASE64URL_REGEX.test(raw) || raw.length % 4 === 1) return null
  const padded =
    raw.replace(/-/g, '+').replace(/_/g, '/') +
    '==='.slice((raw.length + 3) % 4)
  try {
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isEpochSeconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function readMeta(value: unknown): CpMeta | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null
  }
  const keys = Object.keys(value)
  if (keys.length > META_MAX_KEYS) return null
  const meta: CpMeta = {}
  for (const key of keys) {
    const item = (value as Record<string, unknown>)[key]
    if (typeof item !== 'string') return null
    meta[key] = item
  }
  return meta
}

/**
 * Monta o `_cp` na ordem canônica `v,t,aid,uid,sid,ts,o,meta`.
 * Campos opcionais ausentes ficam de fora.
 */
export function encodeCpToken(token: CpToken): string {
  const ordered =
    token.t === 'r'
      ? {
          v: token.v,
          t: token.t,
          aid: token.aid,
          uid: token.uid,
          sid: token.sid,
          ts: token.ts,
          o: token.o,
          meta: token.meta,
        }
      : {
          v: token.v,
          t: token.t,
          uid: token.uid,
          ts: token.ts,
          o: token.o,
          meta: token.meta,
        }
  // JSON.stringify descarta chaves com valor undefined.
  return utf8ToBase64Url(JSON.stringify(ordered))
}

/**
 * Lê o `_cp`. Qualquer problema (codificação, JSON, versão, tipo, campo
 * faltando ou proibido) devolve `null`: token ilegível é ignorado. Chaves
 * desconhecidas são descartadas. Nunca lança.
 */
export function decodeCpToken(raw: string | null | undefined): CpToken | null {
  if (!isNonEmptyString(raw) || raw.length > CP_MAX_LENGTH) return null

  const json = base64UrlToUtf8(raw)
  if (json === null) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null
  }
  const p = parsed as Record<string, unknown>

  if (p.v !== CP_VERSION) return null
  if (!isEpochSeconds(p.ts) || !isNonEmptyString(p.o)) return null

  const meta = p.meta === undefined ? undefined : readMeta(p.meta)
  if (meta === null) return null

  if (p.t === 'r') {
    if (!isNonEmptyString(p.aid)) return null
    if (!isNonEmptyString(p.sid) || !isValidUuidV4(p.sid)) return null
    if (p.uid !== undefined && !isNonEmptyString(p.uid)) return null
    const token: CpRedirectToken = {
      v: 1,
      t: 'r',
      aid: p.aid,
      sid: p.sid,
      ts: p.ts,
      o: p.o,
    }
    if (p.uid !== undefined) token.uid = p.uid
    if (meta !== undefined) token.meta = meta
    return token
  }

  if (p.t === 'e') {
    // INV-9: e-mail não carrega navegador.
    if (p.aid !== undefined || p.sid !== undefined) return null
    if (!isNonEmptyString(p.uid)) return null
    if (meta === undefined || !isNonEmptyString(meta.mid)) return null
    return {
      v: 1,
      t: 'e',
      uid: p.uid,
      ts: p.ts,
      o: p.o,
      meta: meta as CpMeta & { mid: string },
    }
  }

  return null
}
