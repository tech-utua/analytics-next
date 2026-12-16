import {
  CP_AT_SESSION_KEY,
  CP_RAW_SESSION_KEY,
  CP_SESSION_WINDOW_MS,
  captureCpFromLocation,
  consumeCapturedCp,
  getSessionHandoff,
  resetCpArrivalMemory,
  resolveCpArrival,
  storeSessionHandoff,
} from '../cp-arrival'
import { encodeCpToken } from '../cp-token'
import { CP_INLINE_SNIPPET } from '../cp-inline-snippet'

const AID = '3f8e2b1c-7a4d-4e9f-b6c2-1d5a8e7f9b30'
const SID = '9c1b7e42-5d3a-4f86-a2e1-6b8d4c0f7a19'
const TS = 1765209600
const NOW = TS * 1000

function redirect(extra: Record<string, unknown> = {}): string {
  return encodeCpToken({
    v: 1,
    t: 'r',
    aid: AID,
    uid: 'BG0001234567',
    sid: SID,
    ts: TS,
    o: 'quiz.utua.com.br',
    ...extra,
  } as never)!
}

beforeEach(() => {
  window.sessionStorage.clear()
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
  resetCpArrivalMemory()
})

describe('resolveCpArrival', () => {
  it('G3: até 2 min continua a sessão da origem', () => {
    const arrival = resolveCpArrival(redirect(), NOW + CP_SESSION_WINDOW_MS)
    expect(arrival?.continuesSession).toBe(true)
    expect(arrival?.handoff).toEqual({
      v: 1,
      type: 'redirect',
      from: 'quiz.utua.com.br',
      age_ms: CP_SESSION_WINDOW_MS,
    })
  })

  it('G3: acima de 2 min abre sessão nova', () => {
    const arrival = resolveCpArrival(redirect(), NOW + CP_SESSION_WINDOW_MS + 1)
    expect(arrival?.continuesSession).toBe(false)
  })

  it('relógio da origem adiantado até 2 min ainda continua', () => {
    expect(resolveCpArrival(redirect(), NOW - 60_000)?.continuesSession).toBe(
      true
    )
  })

  it('leva o meta do token para o handoff', () => {
    const arrival = resolveCpArrival(redirect({ meta: { quiz: 'q1' } }), NOW)
    expect(arrival?.handoff.meta).toEqual({ quiz: 'q1' })
  })

  it('INV-5: token ilegível é ignorado', () => {
    expect(resolveCpArrival('nao-e-token', NOW)).toBeNull()
    expect(resolveCpArrival(null, NOW)).toBeNull()
  })

  it('D15: token de e-mail é ignorado (o e-mail usa o oc)', () => {
    const email = encodeCpToken({
      v: 1,
      t: 'e',
      uid: 'BG0001234567',
      ts: TS,
      o: 'onecontrol',
    })
    expect(resolveCpArrival(email, NOW)).toBeNull()
  })
})

describe('captura do _cp', () => {
  it('tira o _cp da URL e mantém os outros params', () => {
    const token = redirect()
    window.history.replaceState(
      { spa: 1 },
      '',
      `/p1?utm_source=quiz&_cp=${token}#topo`
    )
    captureCpFromLocation()
    expect(window.location.search).toBe('?utm_source=quiz')
    expect(window.location.hash).toBe('#topo')
    expect(window.history.state).toEqual({ spa: 1 })
    expect(consumeCapturedCp()).toEqual({
      raw: token,
      at: expect.any(Number),
    })
    expect(consumeCapturedCp()).toBeNull()
  })

  it('o SDK lê o que o snippet inline guardou', () => {
    const token = redirect()
    window.history.replaceState(null, '', `/p1?a=1&_cp=${token}`)
    // eslint-disable-next-line no-new-func
    new Function(CP_INLINE_SNIPPET)()
    expect(window.location.search).toBe('?a=1')
    expect(window.sessionStorage.getItem(CP_RAW_SESSION_KEY)).toBe(token)
    const before = Date.now()
    const captured = consumeCapturedCp()
    expect(captured?.raw).toBe(token)
    expect(captured!.at).toBeLessThanOrEqual(before)
  })

  it('a idade vem da hora da chegada, não da leitura', () => {
    const token = redirect()
    const arrivedAt = Date.now() - 5 * 60 * 1000
    window.sessionStorage.setItem(CP_RAW_SESSION_KEY, token)
    window.sessionStorage.setItem(CP_AT_SESSION_KEY, String(arrivedAt))
    expect(consumeCapturedCp()).toEqual({ raw: token, at: arrivedAt })
  })

  it('sem hora gravada (snippet antigo), usa agora', () => {
    const token = redirect()
    window.sessionStorage.setItem(CP_RAW_SESSION_KEY, token)
    const before = Date.now()
    expect(consumeCapturedCp()!.at).toBeGreaterThanOrEqual(before)
  })

  it('o snippet não faz nada sem _cp', () => {
    window.history.replaceState(null, '', '/p1?cp=1')
    // eslint-disable-next-line no-new-func
    new Function(CP_INLINE_SNIPPET)()
    expect(window.location.search).toBe('?cp=1')
  })
})

describe('handoff da sessão', () => {
  const handoff = {
    v: 1 as const,
    type: 'redirect' as const,
    from: 'quiz.utua.com.br',
    age_ms: 900,
  }

  it('vale só para a sessão que o token abriu', () => {
    storeSessionHandoff(SID, handoff)
    expect(getSessionHandoff(SID)).toEqual(handoff)
    expect(getSessionHandoff('outra')).toBeNull()
    expect(getSessionHandoff(undefined)).toBeNull()
  })
})
