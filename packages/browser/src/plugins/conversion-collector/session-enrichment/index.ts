import { PluginType } from '@segment/analytics-core'
import { Context } from '../../../core/context'
import { Plugin } from '../../../core/plugin'
import type { ConversionCollectorSettings } from '../types'
import { bindRenderSession, getRenderState, rotateRenderId } from './render-id'
import { resolveSessionId } from './resolve-session-id'

export function sessionEnrichment(
  settings: ConversionCollectorSettings
): Plugin {
  const enrich = (ctx: Context): Context => {
    const currentSessionId = resolveSessionId(settings, (received) =>
      ctx.log('warn', 'getSessionId returned an invalid session id', {
        received,
      })
    )

    // `render_id` do documento (AU-792). Quando a sessão gira com a página
    // aberta (30 min parado), o `render_id` gira junto e o GPT recebe as duas
    // chaves novas: um `render_id` nunca cobre duas sessões (INV-11).
    let render = getRenderState()
    if (render.sessionId && render.sessionId !== currentSessionId) {
      render = rotateRenderId(currentSessionId)
    } else {
      bindRenderSession(currentSessionId)
    }

    const evtCtx = ctx.event.context ?? {}
    ctx.updateEvent('context', {
      ...evtCtx,
      sessionId: currentSessionId,
      renderId: render.renderId,
      renderSource: render.renderSource,
    })

    return ctx
  }

  return {
    name: 'session-enrichment',
    type: 'enrichment' as PluginType,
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

export { resolveSessionId } from './resolve-session-id'
export { getOrCreateSessionId } from './session-manager'
export { getRenderState, resetRenderState } from './render-id'
export { runSyncSession } from './sync-session'
export type { UtuaHandoffV1, RenderSource } from './sync-globals'
export {
  SESSION_COOKIE,
  ACTIVITY_COOKIE,
  SESSION_INACTIVITY_MS,
  resetSessionMemory,
} from './session-manager'
