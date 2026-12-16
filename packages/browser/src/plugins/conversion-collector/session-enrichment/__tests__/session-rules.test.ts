import type { CpArrival } from '../../lib/cp-arrival'
import { SESSION_INACTIVITY_MS } from '../session-manager'
import { decideSession, type SessionInput } from '../session-rules'

const STORED = '0b6f2d7e-1c3a-4b5d-8e9f-a1b2c3d4e5f6'
const SID = '9c1b7e42-5d3a-4f86-a2e1-6b8d4c0f7a19'
const NOW = 1_800_000_000_000

function arrival(continuesSession: boolean, sid = SID): CpArrival {
  return {
    token: {
      v: 1,
      t: 'r',
      aid: '3f8e2b1c-7a4d-4e9f-b6c2-1d5a8e7f9b30',
      sid,
      ts: Math.floor(NOW / 1000),
      o: 'quiz.utua.com.br',
    },
    handoff: { v: 1, type: 'redirect', from: 'quiz.utua.com.br', age_ms: 0 },
    continuesSession,
  }
}

const alive = { sessionId: STORED, lastActivity: NOW - 60_000 }

/** Sem origem gravada e chegada vazia, salvo quando o teste diz. */
function decide(
  input: Omit<SessionInput, 'origin' | 'arrival'> &
    Partial<Pick<SessionInput, 'origin' | 'arrival'>>
) {
  return decideSession({ origin: null, arrival: { internal: false }, ...input })
}

describe('decideSession', () => {
  it('jornada 1: sem sessão guardada abre nova', () => {
    expect(
      decide({
        stored: { sessionId: null, lastActivity: 0 },
        cp: null,
        now: NOW,
      })
    ).toEqual({ action: 'new', guard: 'open' })
  })

  it('id guardado inválido abre nova', () => {
    expect(
      decide({
        stored: { sessionId: 'legado-123', lastActivity: NOW },
        cp: null,
        now: NOW,
      })
    ).toEqual({ action: 'new', guard: 'open' })
  })

  it('recarga dentro de 30 min continua', () => {
    expect(decide({ stored: alive, cp: null, now: NOW })).toEqual({
      action: 'continue',
      sessionId: STORED,
    })
  })

  it('jornada 3 (G1): mais de 30 min parado abre nova', () => {
    expect(
      decide({
        stored: {
          sessionId: STORED,
          lastActivity: NOW - SESSION_INACTIVITY_MS - 1,
        },
        cp: null,
        now: NOW,
      })
    ).toEqual({ action: 'new', guard: 'G1' })
  })

  it('atividade ilegível conta como viva', () => {
    expect(
      decide({
        stored: { sessionId: STORED, lastActivity: 0 },
        cp: null,
        now: NOW,
      })
    ).toEqual({ action: 'continue', sessionId: STORED })
  })

  it('jornada 6: _cp dentro da janela adota o sid antes das guardas', () => {
    const expired = {
      sessionId: STORED,
      lastActivity: NOW - SESSION_INACTIVITY_MS - 1,
    }
    expect(decide({ stored: expired, cp: arrival(true), now: NOW })).toEqual({
      action: 'adopt',
      sessionId: SID,
    })
  })

  it('G3: _cp fora da janela abre nova mesmo com sessão viva', () => {
    expect(decide({ stored: alive, cp: arrival(false), now: NOW })).toEqual({
      action: 'new',
      guard: 'G3',
    })
  })

  it('sid do _cp fora de UUID v4 não é adotado', () => {
    expect(
      decide({ stored: alive, cp: arrival(true, 'nao-uuid'), now: NOW })
    ).toEqual({ action: 'new', guard: 'G3' })
  })

  describe('guardas de chegada (AU-791)', () => {
    const origin = { sid: STORED, utm: 'u1', clickId: 'c1', tId: 't1' }

    it('mesma origem continua', () => {
      expect(
        decide({
          stored: alive,
          cp: null,
          origin,
          arrival: { utm: 'u1', internal: false },
          now: NOW,
        })
      ).toEqual({ action: 'continue', sessionId: STORED })
    })

    it.each([
      ['G2', { tId: 't2', internal: true }],
      ['G4', { clickId: 'c2', internal: false }],
      ['G5', { utm: 'u2', internal: false }],
      ['G6', { referrer: 'facebook.com', internal: false }],
    ] as const)('%s gira a sessão viva', (guard, arrival) => {
      expect(
        decide({ stored: alive, cp: null, origin, arrival, now: NOW })
      ).toEqual({ action: 'new', guard })
    })

    it('sessão sem origem não gira pelas guardas', () => {
      expect(
        decide({
          stored: alive,
          cp: null,
          origin: null,
          arrival: { utm: 'u2', internal: false },
          now: NOW,
        })
      ).toEqual({ action: 'continue', sessionId: STORED })
    })

    it('G1 vem antes das guardas de chegada', () => {
      expect(
        decide({
          stored: {
            sessionId: STORED,
            lastActivity: NOW - SESSION_INACTIVITY_MS - 1,
          },
          cp: null,
          origin,
          arrival: { utm: 'u2', internal: false },
          now: NOW,
        })
      ).toEqual({ action: 'new', guard: 'G1' })
    })
  })
})
