import { PluginType } from '@segment/analytics-core'
import type { Analytics } from '../../../core/analytics'
import { Context } from '../../../core/context'
import { Plugin } from '../../../core/plugin'
import { captureOcFromLocation, takeFreshOcMetadata } from '../lib/oc-capture'
import { OC_PARAM } from '../lib/oc-token'
import { scrubParamFromPage, scrubParamFromProperties } from '../lib/url-param'

/**
 * Adota o `uId` do `oc` como `user_id`, como o `handoff-enrichment` faz com o
 * `uid` do `_cp`. Com outra pessoa no navegador, os traits guardados saem e o
 * upstream troca o `anonymous_id` (`core/user/index.ts`), para os dados de uma
 * pessoa não irem nos eventos da outra.
 */
function adoptOcUserId(analytics: Analytics, uid: string): void {
  const user = analytics.user()
  const current = user.id()
  if (current === uid) return
  if (current) user.traits(null)
  user.id(uid)
}

/**
 * Metadados do clique de e-mail do OneControl (`oc`).
 *
 * Na criação, tira o `oc` da URL e guarda os metadados na sessão da aba. Em
 * cada evento, põe os metadados em `context.onecontrol` (campo opcional, que
 * collectors antigos ignoram e que chega ao `context_json`) e limpa o `oc`
 * de URLs já copiadas para o evento.
 *
 * Num clique novo (`oc` na URL ou no snippet inline), o `uId` vira o
 * `user_id`: quem abre o e-mail em outro navegador não passa pelo `identify`
 * do quiz, e sem isso os eventos saem sem `user_id`. Decisão de 23/12/2026: o
 * `uId` é o mesmo valor do `project.uid` que o quiz manda no `identify`. Um
 * `identify` posterior da página vence. Os metadados não vão para `traits`.
 */
export function onecontrolEnrichment(): Plugin {
  // O mais cedo possível: o plugin é criado antes do primeiro evento.
  captureOcFromLocation()
  let adoptedUid = takeFreshOcMetadata()?.uId
  let analyticsRef: Analytics | undefined

  const enrich = (ctx: Context): Context => {
    const meta = captureOcFromLocation()
    // `oc` que entrou na URL depois da carga (navegação SPA).
    const fresh = takeFreshOcMetadata()
    if (fresh?.uId) {
      adoptedUid = fresh.uId
      if (analyticsRef) adoptOcUserId(analyticsRef, fresh.uId)
    }

    // Evento montado antes da adoção sai sem `userId`: completa, enquanto a
    // identidade do navegador ainda é a adotada.
    if (
      adoptedUid &&
      !ctx.event.userId &&
      analyticsRef?.user().id() === adoptedUid
    ) {
      ctx.updateEvent('userId', adoptedUid)
    }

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
    version: '0.2.0',
    isLoaded: () => true,
    load: (_ctx: Context, analytics: Analytics) => {
      analyticsRef = analytics
      if (adoptedUid) adoptOcUserId(analytics, adoptedUid)
      return Promise.resolve()
    },
    track: enrich,
    identify: enrich,
    page: enrich,
    screen: enrich,
    alias: enrich,
    group: enrich,
  }
}
