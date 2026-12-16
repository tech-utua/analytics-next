/**
 * Tira um parâmetro de uma URL (absoluta ou relativa) ou de uma query string,
 * mantendo os outros params e o `#`. Devolve o mesmo texto quando o parâmetro
 * não está lá. Não decodifica nem reescreve os outros params.
 */
export function stripParamFromUrl(url: string, param: string): string {
  if (!url.includes(`${param}=`)) return url
  const hashIndex = url.indexOf('#')
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const beforeHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url
  const queryIndex = beforeHash.indexOf('?')
  if (queryIndex < 0) return url

  const base = beforeHash.slice(0, queryIndex)
  const kept = beforeHash
    .slice(queryIndex + 1)
    .split('&')
    .filter((pair) => pair !== '' && pair.split('=')[0] !== param)
  return (kept.length ? `${base}?${kept.join('&')}` : base) + hash
}

/** Último valor do parâmetro na URL atual, ou `null`. */
export function readParamFromLocation(param: string): string | null {
  const search = window.location.search
  if (!search) return null
  const values = new URLSearchParams(search).getAll(param)
  return values.length ? values[values.length - 1]! : null
}

/** Tira o parâmetro da barra de endereço sem recarregar a página. */
export function removeParamFromLocation(param: string): void {
  const current = window.location.href
  const cleaned = stripParamFromUrl(current, param)
  if (cleaned === current) return
  try {
    // Mantém o state para não quebrar roteadores de SPA.
    window.history.replaceState(window.history.state, '', cleaned)
  } catch {
    // replaceState indisponível (ex.: sandbox); o enrichment limpa o payload.
  }
}

const URL_KEYS = ['url', 'search', 'referrer'] as const

function scrubUrlKeys(
  record: Record<string, unknown>,
  param: string
): Record<string, unknown> | undefined {
  let scrubbed: Record<string, unknown> | undefined
  for (const key of URL_KEYS) {
    const value = record[key]
    if (typeof value === 'string') {
      const cleaned = stripParamFromUrl(value, param)
      if (cleaned !== value) {
        scrubbed ??= { ...record }
        scrubbed[key] = cleaned
      }
    }
  }
  return scrubbed
}

/**
 * Remove o parâmetro das URLs de `context.page` que o evento já copiou
 * (eventos enfileirados no stub antes de o SDK carregar). Devolve o mesmo
 * objeto quando nada muda.
 */
export function scrubParamFromPage(
  page: Record<string, unknown> | undefined,
  param: string
): Record<string, unknown> | undefined {
  if (!page) return page
  return scrubUrlKeys(page, param) ?? page
}

/**
 * Remove o parâmetro das URLs e de `query_params` em `properties`. Devolve o
 * mesmo objeto quando nada muda.
 */
export function scrubParamFromProperties(
  properties: Record<string, unknown>,
  param: string
): Record<string, unknown> {
  let scrubbed = scrubUrlKeys(properties, param)
  const qp = properties.query_params
  if (qp && typeof qp === 'object' && param in qp) {
    scrubbed ??= { ...properties }
    const { [param]: _removed, ...rest } = qp as Record<string, unknown>
    scrubbed.query_params = rest
  }
  return scrubbed ?? properties
}
