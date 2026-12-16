import { generateUuidV4, isValidUuidV4 } from '../lib/uuid'
import {
  RenderSource,
  getSyncHandoff,
  pushAdTargeting,
  syncWindow,
} from './sync-globals'

/**
 * `render_id` do documento (A6 da AU-786): um por carregamento, um novo na
 * volta do bfcache e um novo quando a sessão gira com a página aberta (D-4 da
 * AU-792). A fonte da verdade é `window.UTUA_RENDER_ID`: quem publica é o
 * script síncrono (`sync`) ou, se ele não rodou, este módulo (`sdk`, A2).
 */
export interface RenderState {
  renderId: string
  renderSource: RenderSource
  /** Sessão em que este `render_id` foi gerado; `undefined` até o 1º evento. */
  sessionId?: string
}

let state: RenderState | null = null

export function getRenderState(): RenderState {
  const w = syncWindow()
  const published = w?.UTUA_RENDER_ID
  if (published && isValidUuidV4(published)) {
    // O script síncrono pode ter trocado o id (volta do bfcache).
    if (!state || state.renderId !== published) {
      state = {
        renderId: published,
        renderSource:
          state?.renderSource ?? getSyncHandoff()?.renderSource ?? 'sync',
        sessionId: w?.UTUA_SESSION_ID,
      }
    }
    return state
  }
  state = { renderId: generateUuidV4(), renderSource: 'sdk' }
  if (w) w.UTUA_RENDER_ID = state.renderId
  return state
}

/** Liga o `render_id` atual à sessão do primeiro evento que o leva. */
export function bindRenderSession(sessionId: string): void {
  const current = getRenderState()
  if (!current.sessionId) current.sessionId = sessionId
}

/**
 * Gera um `render_id` novo para `sessionId` e publica nas globais e no
 * targeting do GPT. Mantém o `renderSource` de quem gerou o primeiro.
 */
export function rotateRenderId(sessionId: string): RenderState {
  const source = getRenderState().renderSource
  state = { renderId: generateUuidV4(), renderSource: source, sessionId }
  const w = syncWindow()
  if (w) {
    w.UTUA_RENDER_ID = state.renderId
    w.UTUA_SESSION_ID = sessionId
  }
  pushAdTargeting(sessionId, state.renderId)
  return state
}

/** Test-only. */
export function resetRenderState(): void {
  state = null
}
