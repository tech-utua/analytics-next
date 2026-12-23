import { OC_PARAM, OcMetadata, decodeOcToken } from './oc-token'
import {
  readParamFromLocation,
  removeParamFromLocation,
  stripParamFromUrl,
} from './url-param'

/** Metadados do último clique de e-mail desta sessão de aba. */
export const OC_SESSION_KEY = '__bg_analytics_oc'

/**
 * Onde o snippet inline (antes do GTM) guarda o `oc` cru que tirou da URL,
 * para o SDK ler quando carregar. Ver docs/conversion-sdk/onecontrol-oc.md.
 */
export const OC_RAW_SESSION_KEY = '__bg_analytics_oc_raw'

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function writeSession(key: string, value: string | null): void {
  try {
    if (value === null) {
      window.sessionStorage.removeItem(key)
    } else {
      window.sessionStorage.setItem(key, value)
    }
  } catch {
    // sessionStorage indisponível
  }
}

/**
 * Tira o `oc` de uma URL (absoluta ou relativa) ou de uma query string,
 * mantendo os outros params e o `#`. Devolve o mesmo texto quando não há `oc`.
 */
export function stripOcFromUrl(url: string): string {
  return stripParamFromUrl(url, OC_PARAM)
}

/** Metadados guardados nesta sessão, ou `null`. */
export function getStoredOcMetadata(): OcMetadata | null {
  if (typeof window === 'undefined') return null
  const stored = readSession(OC_SESSION_KEY)
  if (!stored) return null
  try {
    const parsed = JSON.parse(stored) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as OcMetadata
    }
  } catch {
    // valor corrompido: ignora
  }
  return null
}

/**
 * Último `oc` válido lido da URL ou do snippet nesta página e ainda não
 * consumido. Fica em memória: a primeira leitura (em `browser-entry`) tira o
 * `oc` da URL antes de o plugin existir, e a sessão não separa um clique novo
 * de metadados de uma página anterior.
 */
let freshOc: OcMetadata | null = null

/**
 * Devolve uma vez os metadados do `oc` lido nesta página (clique novo) e
 * esquece. `null` quando não houve `oc` novo desde a última chamada.
 */
export function takeFreshOcMetadata(): OcMetadata | null {
  const meta = freshOc
  freshOc = null
  return meta
}

/** Test-only. */
export function resetFreshOcMemory(): void {
  freshOc = null
}

/**
 * Lê o `oc` da URL (ou o que o snippet inline guardou), tira ele da barra de
 * endereço e guarda os metadados na sessão. Um `oc` novo e válido substitui o
 * anterior; um `oc` ilegível é removido da URL e ignorado. Idempotente: pode
 * ser chamada várias vezes. Devolve os metadados vigentes da sessão.
 */
export function captureOcFromLocation(): OcMetadata | null {
  if (typeof window === 'undefined') return null

  const fromUrl = readParamFromLocation(OC_PARAM)
  if (fromUrl !== null) removeParamFromLocation(OC_PARAM)

  const fromSnippet = readSession(OC_RAW_SESSION_KEY)
  if (fromSnippet !== null) writeSession(OC_RAW_SESSION_KEY, null)

  const raw = fromUrl ?? fromSnippet
  if (raw !== null) {
    const meta = decodeOcToken(raw)
    if (meta) {
      writeSession(OC_SESSION_KEY, JSON.stringify(meta))
      freshOc = meta
      return meta
    }
  }

  return getStoredOcMetadata()
}
