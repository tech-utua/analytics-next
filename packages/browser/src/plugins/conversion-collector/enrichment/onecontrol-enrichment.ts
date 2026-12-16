import { PluginType } from '@segment/analytics-core'
import { Context } from '../../../core/context'
import { Plugin } from '../../../core/plugin'
import { captureOcFromLocation } from '../lib/oc-capture'
import { OC_PARAM } from '../lib/oc-token'
import { scrubParamFromPage, scrubParamFromProperties } from '../lib/url-param'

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
    const cleanPage = scrubParamFromPage(page, OC_PARAM)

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
      const cleanProps = scrubParamFromProperties(properties, OC_PARAM)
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
