import { OC_PARAM, OcMetadata, decodeOcToken } from './oc-token'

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
  if (!url.includes(`${OC_PARAM}=`)) return url
  const hashIndex = url.indexOf('#')
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const beforeHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url
  const queryIndex = beforeHash.indexOf('?')
  if (queryIndex < 0) return url

  const base = beforeHash.slice(0, queryIndex)
  const kept = beforeHash
    .slice(queryIndex + 1)
    .split('&')
    .filter((pair) => pair !== '' && pair.split('=')[0] !== OC_PARAM)
  return (kept.length ? `${base}?${kept.join('&')}` : base) + hash
}

function readOcFromLocation(): string | null {
  const search = window.location.search
  if (!search) return null
  const values = new URLSearchParams(search).getAll(OC_PARAM)
  return values.length ? values[values.length - 1]! : null
}

function removeOcFromLocation(): void {
  const current = window.location.href
  const cleaned = stripOcFromUrl(current)
  if (cleaned === current) return
  try {
    // Mantém o state para não quebrar roteadores de SPA.
    window.history.replaceState(window.history.state, '', cleaned)
  } catch {
    // replaceState indisponível (ex.: sandbox); o enrichment limpa o payload.
  }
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
 * Lê o `oc` da URL (ou o que o snippet inline guardou), tira ele da barra de
 * endereço e guarda os metadados na sessão. Um `oc` novo e válido substitui o
 * anterior; um `oc` ilegível é removido da URL e ignorado. Idempotente: pode
 * ser chamada várias vezes. Devolve os metadados vigentes da sessão.
 */
export function captureOcFromLocation(): OcMetadata | null {
  if (typeof window === 'undefined') return null

  const fromUrl = readOcFromLocation()
  if (fromUrl !== null) removeOcFromLocation()

  const fromSnippet = readSession(OC_RAW_SESSION_KEY)
  if (fromSnippet !== null) writeSession(OC_RAW_SESSION_KEY, null)

  const raw = fromUrl ?? fromSnippet
  if (raw !== null) {
    const meta = decodeOcToken(raw)
    if (meta) {
      writeSession(OC_SESSION_KEY, JSON.stringify(meta))
      return meta
    }
  }

  return getStoredOcMetadata()
}
