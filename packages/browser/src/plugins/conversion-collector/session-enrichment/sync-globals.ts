import type { HandoffContext } from '../lib/cp-arrival'
import type { SessionGuard } from './session-rules'

/**
 * Globais que o script síncrono do `<head>` (`cp-session.min.js`, AU-792)
 * publica antes do GTM e do GPT, e que o SDK lê quando carrega.
 * Desenho: acquisition-context `conversion-pipeline/session-manager-sincrono.md`.
 */

/** De onde veio o `render_id` do documento. */
export type RenderSource = 'sync' | 'sdk'

/**
 * Só o que o script decidiu; nunca o token cru. `guard`, `isNewSession` e
 * `sidAdopted` são diagnóstico no navegador e não vão no evento.
 */
export interface UtuaHandoffV1 {
  v: 1
  /** Guarda que abriu a sessão; `null` = continuou a guardada. */
  guard: SessionGuard | null
  isNewSession: boolean
  renderSource: RenderSource
  /** Igual ao `context.handoff` do evento; `null` sem `_cp` nesta carga. */
  handoff: HandoffContext | null
  /** `true` quando o `sid` do `_cp` foi adotado (`|age_ms|` ≤ 120 s). */
  sidAdopted: boolean
  identitySource: 'new' | 'storage' | 'handoff'
  /** `domain` que o script usou no cookie de sessão; o SDK usa o mesmo. */
  cookieDomain?: string
}

export interface GoogletagLike {
  cmd?: Array<() => void> | { push: (fn: () => void) => unknown }
  setConfig?: (config: { targeting: Record<string, string> }) => void
  pubads?: () => { setTargeting?: (key: string, value: string) => unknown }
}

export type SyncWindow = Window & {
  UTUA_SESSION_ID?: string
  UTUA_RENDER_ID?: string
  UTUA_HANDOFF?: UtuaHandoffV1
  googletag?: GoogletagLike
}

export function syncWindow(): SyncWindow | undefined {
  return typeof window === 'undefined' ? undefined : (window as SyncWindow)
}

/** Estado publicado pelo script síncrono nesta carga, ou `undefined`. */
export function getSyncHandoff(): UtuaHandoffV1 | undefined {
  const handoff = syncWindow()?.UTUA_HANDOFF
  return handoff && handoff.v === 1 ? handoff : undefined
}

/**
 * Põe `session_id` e `render_id` no targeting do GPT, pela fila `cmd` (roda
 * agora se o GPT já carregou, ou quando carregar). Nunca lança.
 */
export function pushAdTargeting(sessionId: string, renderId: string): void {
  const w = syncWindow()
  if (!w) return
  try {
    const g = (w.googletag = w.googletag || {})
    g.cmd = g.cmd || []
    g.cmd.push(() => {
      const targeting = { session_id: sessionId, render_id: renderId }
      if (g.setConfig) {
        g.setConfig({ targeting })
        return
      }
      const pubads = g.pubads?.()
      pubads?.setTargeting?.('session_id', sessionId)
      pubads?.setTargeting?.('render_id', renderId)
    })
  } catch {
    // GPT ausente ou bloqueado: o anúncio sai sem as chaves
  }
}
