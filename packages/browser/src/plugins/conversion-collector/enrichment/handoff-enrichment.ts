import { PluginType } from '@segment/analytics-core'
import type { Analytics } from '../../../core/analytics'
import { Context } from '../../../core/context'
import { Plugin } from '../../../core/plugin'
import {
  CpArrival,
  HANDOFF_EVENT,
  consumeCapturedCp,
  getSessionHandoff,
  isSessionIdentified,
  markSessionIdentified,
  resolveCpArrival,
  storeSessionHandoff,
} from '../lib/cp-arrival'
import { CP_PARAM } from '../lib/cp-token'
import { isValidUuidV4 } from '../lib/uuid'
import { scrubParamFromPage, scrubParamFromProperties } from '../lib/url-param'
import {
  adoptSessionId,
  startNewSession,
} from '../session-enrichment/session-manager'
import { resolveSessionId } from '../session-enrichment/resolve-session-id'
import { getSyncHandoff } from '../session-enrichment/sync-globals'
import type { ConversionCollectorSettings } from '../types'

type ArrivalSettings = Pick<
  ConversionCollectorSettings,
  'sessionCookieDomain' | 'getSessionId'
>

/** Chegada ainda não anunciada pelo evento `handoff_in`. */
let pendingArrival: { arrival: CpArrival; continued: boolean } | null = null

/**
 * Decide a sessão da chegada antes do primeiro evento: dentro da janela (G3)
 * adota o `sid` da origem; fora dela, ou com `sid` recusado, abre uma nova.
 * Com `getSessionId`, a sessão é do host: o `sid` do token não é adotado e o
 * handoff fica na sessão que o host devolve. `continued` diz o que de fato
 * aconteceu, para o `handoff_in` não afirmar uma continuação que não houve.
 */
function openArrivalSession(
  arrival: CpArrival,
  settings: ArrivalSettings
): { sid: string; continued: boolean } {
  if (settings.getSessionId) {
    return { sid: resolveSessionId(settings), continued: false }
  }
  // O script síncrono do `<head>` (AU-792) já decidiu esta chegada antes do
  // GPT: decidir de novo aqui abriria outra sessão e o evento divergiria do
  // `session_id` que foi ao GAM.
  const sync = getSyncHandoff()
  if (sync) {
    return { sid: resolveSessionId(settings), continued: sync.sidAdopted }
  }
  const cookieDomain = settings.sessionCookieDomain
  if (
    arrival.continuesSession &&
    adoptSessionId(arrival.token.sid, cookieDomain)
  ) {
    return { sid: arrival.token.sid, continued: true }
  }
  return { sid: startNewSession(cookieDomain), continued: false }
}

/**
 * Adota a identidade do token. `user.id()` do upstream zera o
 * `anonymous_id` quando o `uid` muda (`core/user/index.ts`), e em seguida o
 * `aid` da origem entra no lugar: o `anonymous_id` guardado neste navegador
 * nunca fica ligado a outro `uid` (INV-13). `aid` fora de UUID v4 não é
 * adotado (regra do collector).
 */
function adoptIdentity(analytics: Analytics, arrival: CpArrival): void {
  const user = analytics.user()
  const { uid, aid } = arrival.token
  // `user.id()` não limpa os traits, e o `identify` seguinte junta os traits
  // guardados quando o id já é o mesmo: os dados da pessoa anterior iriam no
  // `identify` da nova (INV-13). Com outra pessoa, os traits saem.
  const changesPerson =
    (uid !== undefined && uid !== user.id()) || aid !== user.anonymousId()
  if (changesPerson) user.traits(null)
  if (uid !== undefined) user.id(uid)
  if (isValidUuidV4(aid)) user.anonymousId(aid)
}

/**
 * Chegada pelo `_cp` (AU-793).
 *
 * Na criação: lê o `_cp` capturado, tira da URL e decide a sessão (G3). Na
 * carga: adota `aid` e `uid`. Em cada evento da sessão aberta pelo token: põe
 * `context.handoff` e `context.identity.source = "handoff"` (campos opcionais
 * lidos pelo worker). Depois de um `identify` com `userId` na sessão, o
 * `source` passa a `"identify"`. Também limpa o `_cp` de URLs já copiadas. O
 * token bruto nunca vai no evento. Token ilegível é ignorado (INV-5).
 *
 * Registrar depois de `sessionEnrichment`: lê o `context.sessionId` do evento.
 */
export function handoffEnrichment(settings: ArrivalSettings = {}): Plugin {
  const captured = consumeCapturedCp()
  const arrival = captured ? resolveCpArrival(captured.raw, captured.at) : null
  if (arrival) {
    const { sid, continued } = openArrivalSession(arrival, settings)
    storeSessionHandoff(sid, arrival.handoff)
    pendingArrival = { arrival, continued }
  }

  const enrich = (ctx: Context): Context => {
    const evtCtx = (ctx.event.context ?? {}) as Record<string, unknown>
    const page = evtCtx.page as Record<string, unknown> | undefined
    const cleanPage = scrubParamFromPage(page, CP_PARAM)
    const sid = evtCtx.sessionId as string | undefined
    const handoff = getSessionHandoff(sid)
    if (sid && ctx.event.type === 'identify' && ctx.event.userId) {
      markSessionIdentified(sid)
    }
    // `identify` vence o `handoff`: depois dele, a identidade da sessão vem
    // da própria página, não do token.
    const source = isSessionIdentified(sid)
      ? 'identify'
      : handoff
      ? 'handoff'
      : undefined

    if (handoff || source || cleanPage !== page) {
      const next: Record<string, unknown> = { ...evtCtx }
      if (cleanPage !== page) next.page = cleanPage
      if (handoff) next.handoff = { ...handoff }
      if (source) {
        next.identity = {
          ...(evtCtx.identity as Record<string, unknown> | undefined),
          source,
        }
      }
      ctx.updateEvent('context', next)
    }

    const properties = ctx.event.properties as
      | Record<string, unknown>
      | undefined
    if (properties) {
      const cleanProps = scrubParamFromProperties(properties, CP_PARAM)
      if (cleanProps !== properties) ctx.updateEvent('properties', cleanProps)
    }

    return ctx
  }

  return {
    name: 'handoff-enrichment',
    type: 'enrichment' as PluginType,
    version: '0.1.0',
    isLoaded: () => true,
    load: (_ctx: Context, analytics: Analytics) => {
      if (arrival) adoptIdentity(analytics, arrival)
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

/**
 * Manda o evento `handoff_in` uma vez por chegada. Chamar depois que todos
 * os plugins carregaram, para o evento sair com a identidade adotada.
 */
export async function emitHandoffArrival(analytics: Analytics): Promise<void> {
  const pending = pendingArrival
  if (!pending) return
  pendingArrival = null
  await analytics.track(HANDOFF_EVENT, {
    handoff_from: pending.arrival.handoff.from,
    handoff_age_ms: pending.arrival.handoff.age_ms,
    continued_session: pending.continued,
  })
}

/** Test-only. */
export function resetHandoffArrival(): void {
  pendingArrival = null
}
