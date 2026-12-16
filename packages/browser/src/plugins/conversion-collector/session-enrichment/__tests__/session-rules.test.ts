import type { CpArrival } from '../../lib/cp-arrival'
import { SESSION_INACTIVITY_MS } from '../session-manager'
import { decideSession } from '../session-rules'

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

describe('decideSession (provisório até a AU-791)', () => {
  it('jornada 1: sem sessão guardada abre nova', () => {
    expect(
      decideSession({
        stored: { sessionId: null, lastActivity: 0 },
        cp: null,
        now: NOW,
      })
    ).toEqual({ action: 'new', guard: 'open' })
  })

  it('id guardado inválido abre nova', () => {
    expect(
      decideSession({
        stored: { sessionId: 'legado-123', lastActivity: NOW },
        cp: null,
        now: NOW,
      })
    ).toEqual({ action: 'new', guard: 'open' })
  })

  it('recarga dentro de 30 min continua', () => {
    expect(decideSession({ stored: alive, cp: null, now: NOW })).toEqual({
      action: 'continue',
      sessionId: STORED,
    })
  })

  it('jornada 3 (G1): mais de 30 min parado abre nova', () => {
    expect(
      decideSession({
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
      decideSession({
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
    expect(
      decideSession({ stored: expired, cp: arrival(true), now: NOW })
    ).toEqual({ action: 'adopt', sessionId: SID })
  })

  it('G3: _cp fora da janela abre nova mesmo com sessão viva', () => {
    expect(
      decideSession({ stored: alive, cp: arrival(false), now: NOW })
    ).toEqual({ action: 'new', guard: 'G3' })
  })

  it('sid do _cp fora de UUID v4 não é adotado', () => {
    expect(
      decideSession({ stored: alive, cp: arrival(true, 'nao-uuid'), now: NOW })
    ).toEqual({ action: 'new', guard: 'G3' })
  })
})
