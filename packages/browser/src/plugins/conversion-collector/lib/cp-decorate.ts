import { CP_PARAM, CpMeta, encodeCpToken } from './cp-token'

/**
 * Monta a URL de saída do quiz para a P1 com o `_cp` de redirect (AU-794, D12).
 * Função pura: o estado (`aid`, `uid`, `sid`, `ts`, `o`) vem de quem chama.
 *
 * Spec: acquisition-context/conversion-pipeline/cp-token-spec.md
 */

/** Maior URL decorada aceita. Acima disso a URL sai sem `_cp`. */
export const CP_MAX_URL_LENGTH = 2048

/** Por que a URL saiu sem `_cp`. */
export type CpDecorateSkipReason =
  | 'sdk_not_ready'
  | 'invalid_url'
  | 'no_session'
  | 'encode_failed'
  | 'url_too_long'

export interface CpDecorateResult {
  /** URL final. Quando não decora, é a original sem `_cp` antigo. */
  url: string
  decorated: boolean
  /** Token colocado na URL, para o quiz pôr no Outbound Click. */
  cp?: string
  reason?: CpDecorateSkipReason
  /** Tamanho de `url`. */
  length: number
}

export interface CpDecorateState {
  /** `anonymous_id` da origem. */
  aid: string | undefined
  /** `user_id` (BGID), quando existe. Valor inválido sai do token. */
  uid?: string | null
  /** `session_id` da origem. */
  sid: string | undefined
  /** Hora da saída, epoch em segundos. */
  ts: number
  /** Hostname da origem. */
  o: string
  meta?: CpMeta
}

/**
 * Tira todo `_cp` de uma URL (absoluta ou relativa), mantendo os outros
 * params e o `#`. Devolve o mesmo texto quando não há `_cp`.
 */
export function stripCpFromUrl(url: string): string {
  if (!url.includes(`${CP_PARAM}=`)) return url
  const hashIndex = url.indexOf('#')
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const beforeHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url
  const queryIndex = beforeHash.indexOf('?')
  if (queryIndex < 0) return url

  const base = beforeHash.slice(0, queryIndex)
  const kept = beforeHash
    .slice(queryIndex + 1)
    .split('&')
    .filter((pair) => pair !== '' && pair.split('=')[0] !== CP_PARAM)
  return (kept.length ? `${base}?${kept.join('&')}` : base) + hash
}

function appendCp(url: string, token: string): string {
  const hashIndex = url.indexOf('#')
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const beforeHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url
  const separator = !beforeHash.includes('?')
    ? '?'
    : beforeHash.endsWith('?') || beforeHash.endsWith('&')
    ? ''
    : '&'
  return `${beforeHash}${separator}${CP_PARAM}=${token}${hash}`
}

/** Base para resolver URL relativa quando não há `location` (testes, SSR). */
const FALLBACK_BASE = 'https://cp-decorate.invalid/'

/**
 * Só http(s): absoluta, relativa ou `//host`. Usa o parser de URL do próprio
 * navegador, que remove espaço do início e quebra de linha do meio antes de
 * ler o esquema (`" javascript:"` e `"java\nscript:"` viram `javascript:`).
 * URL que o parser recusa (`https://[`) também é inválida.
 */
export function isNavigableUrl(url: unknown, base?: string): url is string {
  if (typeof url !== 'string' || url.trim() === '') return false
  try {
    const { protocol } = new URL(url, base ?? FALLBACK_BASE)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

function skipped(url: string, reason: CpDecorateSkipReason): CpDecorateResult {
  return { url, decorated: false, reason, length: url.length }
}

function encodeRedirect(state: CpDecorateState, uid?: string): string | null {
  return encodeCpToken({
    v: 1,
    t: 'r',
    aid: state.aid as string,
    uid,
    sid: state.sid as string,
    ts: state.ts,
    o: state.o,
    meta: state.meta,
  })
}

/**
 * Devolve a URL com um `_cp` novo no lugar de qualquer `_cp` antigo.
 * Não decora (e diz o motivo) quando falta sessão, o token não fecha ou a
 * URL passaria de {@link CP_MAX_URL_LENGTH}. Nunca lança.
 */
export function decorateUrlWithCp(
  url: string,
  state: CpDecorateState
): CpDecorateResult {
  if (!isNavigableUrl(url)) {
    const original = typeof url === 'string' ? url : ''
    return skipped(original, 'invalid_url')
  }

  const clean = stripCpFromUrl(url)
  if (!state.sid || !state.aid) return skipped(clean, 'no_session')

  const uid = state.uid ?? undefined
  // `uid` fora do formato não pode derrubar `aid` e `sid`: tenta sem ele.
  const token =
    encodeRedirect(state, uid) ??
    (uid !== undefined ? encodeRedirect(state) : null)
  if (token === null) return skipped(clean, 'encode_failed')

  const decorated = appendCp(clean, token)
  if (decorated.length > CP_MAX_URL_LENGTH) {
    return skipped(clean, 'url_too_long')
  }
  return {
    url: decorated,
    decorated: true,
    cp: token,
    length: decorated.length,
  }
}
