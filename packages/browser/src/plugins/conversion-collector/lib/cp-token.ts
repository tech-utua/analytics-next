import { base64UrlToUtf8, utf8ToBase64Url } from './base64url'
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

/**
 * Teto do `ts` em segundos (10^10 ≈ ano 2286). `Date.now()` em milissegundos
 * passa disso e é recusado.
 */
export const CP_MAX_EPOCH_SECONDS = 1e10

/** Maior `aid` e `uid` aceitos. */
export const CP_MAX_ID_LENGTH = 128

/**
 * Metadados livres da origem: qualquer objeto JSON. As chaves ainda não estão
 * definidas (08/12); o limite de tamanho é o do token inteiro.
 *
 * Sem PII (INV-8): nada de e-mail, telefone, nome, documento ou endereço,
 * nem em hash. O token viaja em URL e fica em logs, histórico e Referer.
 */
export type CpMeta = Record<string, unknown>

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
  /** Dados do disparo, livres. */
  meta?: CpMeta
}

export type CpToken = CpRedirectToken | CpEmailToken

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isEpochSeconds(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value > 0 &&
    value < CP_MAX_EPOCH_SECONDS
  )
}

/** Começa por letra ou dígito; só letras, dígitos, `.`, `_`, `:` e `-`. */
const ID_REGEX = new RegExp(
  `^[A-Za-z0-9][A-Za-z0-9._:-]{0,${CP_MAX_ID_LENGTH - 1}}$`
)

/** Valores que aparecem quando quem monta serializa um vazio. */
const PLACEHOLDER_IDS = new Set(['null', 'undefined', 'nan', 'none'])

/**
 * `aid`/`uid` plausível: recusa vazio, `"null"`, `"-1"` e afins, e põe teto
 * de tamanho. O formato exato do `uid` depende de qual id viaja (ver spec).
 */
function isId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ID_REGEX.test(value) &&
    !PLACEHOLDER_IDS.has(value.toLowerCase())
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Monta o `_cp` na ordem canônica `v,t,aid,uid,sid,ts,o,meta`.
 * Campos opcionais ausentes ficam de fora.
 *
 * Devolve `null` quando o próprio `decodeCpToken` recusaria o resultado
 * (`uid` vazio, `ts` em milissegundos, token acima de `CP_MAX_LENGTH`...):
 * quem chama decide o que fazer, em vez de mandar um token que o destino
 * descarta inteiro e perder `aid` e `sid` sem aviso.
 */
export function encodeCpToken(token: CpToken): string | null {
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
  const encoded = utf8ToBase64Url(JSON.stringify(ordered))
  return decodeCpToken(encoded) === null ? null : encoded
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

  if (p.meta !== undefined && !isPlainObject(p.meta)) return null
  const meta = p.meta as CpMeta | undefined

  if (p.t === 'r') {
    if (!isId(p.aid)) return null
    if (!isNonEmptyString(p.sid) || !isValidUuidV4(p.sid)) return null
    if (p.uid !== undefined && !isId(p.uid)) return null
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
    if (!isId(p.uid)) return null
    const token: CpEmailToken = { v: 1, t: 'e', uid: p.uid, ts: p.ts, o: p.o }
    if (meta !== undefined) token.meta = meta
    return token
  }

  return null
}
