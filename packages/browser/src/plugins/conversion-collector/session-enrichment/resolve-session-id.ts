import { generateUuidV4, isValidUuidV4 } from '../lib/uuid'
import type { ConversionCollectorSettings } from '../types'
import { getOrCreateSessionId, seedSessionMemory } from './session-manager'
import { getSyncHandoff, syncWindow } from './sync-globals'

/**
 * Resolves the session id for an event, preferring the host-supplied
 * `getSessionId` override.
 *
 * The override is validated because the collector rejects anything that is not a
 * UUID v4 (`invalid_session_id`) — an empty string or a legacy id would fail the
 * whole batch, so falling back to the cookie-backed session is strictly better.
 *
 * It is also called inside a try/catch, and that matters more than it looks:
 * `sessionEnrichment` runs as an `enrichment` plugin, and the core executes
 * those through `attempt()`, which logs a thrown error and lets the event
 * continue. A host override that throws would therefore ship every event to the
 * collector with no `context.sessionId` at all — silently, and for that whole
 * site. This function must never throw.
 */
export function resolveSessionId(
  settings: Pick<
    ConversionCollectorSettings,
    'getSessionId' | 'sessionCookieDomain'
  >,
  onInvalidOverride?: (received: string) => void
): string {
  try {
    const custom = settings.getSessionId?.()
    if (custom) {
      if (isValidUuidV4(custom)) {
        return custom
      }
      onInvalidOverride?.(custom)
    }
  } catch (error) {
    onInvalidOverride?.(`threw: ${String(error)}`)
  }

  try {
    // Precedência A5 (AU-786/AU-792): o override acima; depois o session
    // manager, que lê o storage gravado pelo script síncrono; e só com storage
    // bloqueado o `window.UTUA_SESSION_ID`, que semeia a memória para o evento
    // levar o mesmo id que foi ao GAM. O `domain` do cookie é o do site ou, sem
    // ele, o que o script síncrono usou: os dois precisam gravar igual, senão
    // ficam dois cookies com o mesmo nome.
    seedSessionMemory(syncWindow()?.UTUA_SESSION_ID)
    return getOrCreateSessionId({
      cookieDomain:
        settings.sessionCookieDomain ?? getSyncHandoff()?.cookieDomain,
    })
  } catch (error) {
    // Last resort: a session-less event is invisible downstream (the
    // session_profiles materialized views filter `session_id != ''`), so an
    // ephemeral id is strictly better than none.
    onInvalidOverride?.(`session manager threw: ${String(error)}`)
    return generateUuidV4()
  }
}
