import type { CpArrival } from '../lib/cp-arrival'
import { isValidUuidV4 } from '../lib/uuid'
import { SESSION_INACTIVITY_MS } from './session-manager'
import {
  type Arrival,
  type SessionOrigin,
  evaluateArrivalGuards,
} from './session-origin'

/**
 * Regra de sessão na chegada do documento, sem tocar DOM nem storage: recebe
 * o que foi lido e devolve a decisão (D-1 da AU-792). Quem lê e grava é o
 * casco (`sync-session.ts`), no script síncrono e no fallback do SDK.
 *
 * Ordem: passo 1 (`_cp` dentro da janela), abertura, G1 (inatividade), G3
 * (`_cp` fora da janela) e as guardas de chegada G2 e G4–G6 contra a origem da
 * sessão (`evaluateArrivalGuards`, AU-791). Sessão sem origem não gira pelas
 * guardas, igual ao `getOrCreateSessionId`.
 */
export type SessionGuard = 'open' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6'

export interface SessionInput {
  /** Sessão guardada (cookie → localStorage → memória). */
  stored: { sessionId: string | null; lastActivity: number }
  /** `_cp` desta chegada, já decodificado, ou `null`. */
  cp: CpArrival | null
  /** Origem gravada para a sessão guardada, ou `null`. */
  origin: SessionOrigin | null
  /** O que esta chegada traz (UTM, click id, referrer, `tId` do `oc`). */
  arrival: Arrival
  now: number
}

export type SessionDecision =
  | { action: 'continue'; sessionId: string }
  | { action: 'adopt'; sessionId: string }
  | { action: 'new'; guard: SessionGuard }

export function decideSession(input: SessionInput): SessionDecision {
  const { stored, cp, origin, arrival, now } = input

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
  const guard = origin && evaluateArrivalGuards(origin, arrival)
  if (guard) return { action: 'new', guard }
  return { action: 'continue', sessionId: id }
}
