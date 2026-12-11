import { PluginType } from '@segment/analytics-core'
import { Context } from '../../../core/context'
import { Plugin } from '../../../core/plugin'
import { captureOcFromLocation, stripOcFromUrl } from '../lib/oc-capture'
import { OC_PARAM } from '../lib/oc-token'

/**
 * Remove o `oc` de qualquer URL que o evento já tenha copiado (eventos
 * enfileirados no stub antes de o SDK carregar). Devolve o mesmo objeto
 * quando nada muda.
 */
function scrubPage(
  page: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!page) return page
  let scrubbed: Record<string, unknown> | undefined
  for (const key of ['url', 'search', 'referrer'] as const) {
    const value = page[key]
    if (typeof value === 'string') {
      const cleaned = stripOcFromUrl(value)
      if (cleaned !== value) {
        scrubbed ??= { ...page }
        scrubbed[key] = cleaned
      }
    }
  }
  return scrubbed ?? page
}

function scrubProperties(
  properties: Record<string, unknown>
): Record<string, unknown> {
  let scrubbed: Record<string, unknown> | undefined
  for (const key of ['url', 'search', 'referrer'] as const) {
    const value = properties[key]
    if (typeof value === 'string') {
      const cleaned = stripOcFromUrl(value)
      if (cleaned !== value) {
        scrubbed ??= { ...properties }
        scrubbed[key] = cleaned
      }
    }
  }
  const qp = properties.query_params
  if (qp && typeof qp === 'object' && OC_PARAM in qp) {
    scrubbed ??= { ...properties }
    const { [OC_PARAM]: _removed, ...rest } = qp as Record<string, unknown>
    scrubbed.query_params = rest
  }
  return scrubbed ?? properties
}

/**
 * Metadados do clique de e-mail do OneControl (`oc`).
 *
 * Na criação, tira o `oc` da URL e guarda os metadados na sessão da aba. Em
 * cada evento, põe os metadados em `context.onecontrol` (campo opcional, que
 * collectors antigos ignoram e que chega ao `context_json`) e limpa o `oc`
 * de URLs já copiadas para o evento.
 *
 * Os metadados não vão para `traits` nem viram `userId`: o `oc` não é
 * assinado, e o `uId` muda por projeto do OneControl.
 */
export function onecontrolEnrichment(): Plugin {
  // O mais cedo possível: o plugin é criado antes do primeiro evento.
  captureOcFromLocation()

  const enrich = (ctx: Context): Context => {
    const meta = captureOcFromLocation()
    const evtCtx = (ctx.event.context ?? {}) as Record<string, unknown>
    const page = evtCtx.page as Record<string, unknown> | undefined
    const cleanPage = scrubPage(page)

    if (meta || cleanPage !== page) {
      const next: Record<string, unknown> = { ...evtCtx }
      if (cleanPage !== page) next.page = cleanPage
      if (meta) next.onecontrol = { ...meta }
      ctx.updateEvent('context', next)
    }

    const properties = ctx.event.properties as
      | Record<string, unknown>
      | undefined
    if (properties) {
      const cleanProps = scrubProperties(properties)
      if (cleanProps !== properties) ctx.updateEvent('properties', cleanProps)
    }

    return ctx
  }

  return {
    name: 'onecontrol-enrichment',
    type: 'before' as PluginType,
    version: '0.1.0',
    isLoaded: () => true,
    load: () => Promise.resolve(),
    track: enrich,
    identify: enrich,
    page: enrich,
    screen: enrich,
    alias: enrich,
    group: enrich,
  }
}
