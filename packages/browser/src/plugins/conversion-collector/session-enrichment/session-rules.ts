import type { CpArrival } from '../lib/cp-arrival'
import { isValidUuidV4 } from '../lib/uuid'
import { SESSION_INACTIVITY_MS } from './session-manager'

/**
 * Regra de sessão na chegada do documento, sem tocar DOM nem storage: recebe
 * o que foi lido e devolve a decisão (D-1 da AU-792). Quem lê e grava é o
 * casco (`sync-session.ts`), no script síncrono e no fallback do SDK.
 *
 * ⚠️ Provisório: só o passo 1 (`_cp` dentro da janela), a abertura, a G1
 * (inatividade) e a G3 (`_cp` fora da janela). As guardas G2, G4, G5 e G6 e a
 * origem da sessão são da AU-791, que troca esta função mantendo a interface.
 */
export type SessionGuard = 'open' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6'

export interface SessionInput {
  /** Sessão guardada (cookie → localStorage → memória). */
  stored: { sessionId: string | null; lastActivity: number }
  /** `_cp` desta chegada, já decodificado, ou `null`. */
  cp: CpArrival | null
  now: number
}

export type SessionDecision =
  | { action: 'continue'; sessionId: string }
  | { action: 'adopt'; sessionId: string }
  | { action: 'new'; guard: SessionGuard }

export function decideSession(input: SessionInput): SessionDecision {
  const { stored, cp, now } = input

  // Passo 1: o `_cp` válido é adotado antes de qualquer guarda (D24).
  if (cp && cp.continuesSession && isValidUuidV4(cp.token.sid)) {
    return { action: 'adopt', sessionId: cp.token.sid }
  }

  const id = stored.sessionId
  if (!id || !isValidUuidV4(id)) return { action: 'new', guard: 'open' }
  // Atividade ilegível (0) conta como viva, como no `getOrCreateSessionId`.
  if (
    stored.lastActivity > 0 &&
    now - stored.lastActivity > SESSION_INACTIVITY_MS
  ) {
    return { action: 'new', guard: 'G1' }
  }
  if (cp) return { action: 'new', guard: 'G3' }
  return { action: 'continue', sessionId: id }
}
