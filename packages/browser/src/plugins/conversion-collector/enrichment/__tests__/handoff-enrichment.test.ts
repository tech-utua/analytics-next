import { Context } from '../../../../core/context'
import type { Analytics } from '../../../../core/analytics'
import { User } from '../../../../core/user'
import {
  emitHandoffArrival,
  handoffEnrichment,
  resetHandoffArrival,
} from '../handoff-enrichment'
import { encodeCpToken } from '../../lib/cp-token'
import {
  CP_AT_SESSION_KEY,
  CP_RAW_SESSION_KEY,
  HANDOFF_EVENT,
  resetCpArrivalMemory,
} from '../../lib/cp-arrival'
import { conversionContextEnrichment } from '../context-enrichment'
import { runSyncSession } from '../../session-enrichment/sync-session'
import type { SyncWindow } from '../../session-enrichment/sync-globals'
import {
  getCurrentSessionId,
  getOrCreateSessionId,
  resetSessionMemory,
} from '../../session-enrichment/session-manager'

const AID = '3f8e2b1c-7a4d-4e9f-b6c2-1d5a8e7f9b30'
const SID = '9c1b7e42-5d3a-4f86-a2e1-6b8d4c0f7a19'

function token(tsSeconds: number, uid?: string): string {
  return encodeCpToken({
    v: 1,
    t: 'r',
    aid: AID,
    ...(uid ? { uid } : {}),
    sid: SID,
    ts: tsSeconds,
    o: 'quiz.utua.com.br',
  } as never)!
}

const nowSeconds = () => Math.floor(Date.now() / 1000)

/** Usuário fake com a mesma regra do upstream: id novo zera o anonymousId. */
function fakeAnalytics(stored: { id: string | null; anon: string | null }) {
  const user = {
    id: jest.fn((id?: string | null) => {
      if (id !== undefined) {
        if (id !== stored.id && stored.id !== null && id !== null) {
          stored.anon = null
        }
        stored.id = id
      }
      return stored.id
    }),
    anonymousId: jest.fn((id?: string | null) => {
      if (id !== undefined) stored.anon = id
      return stored.anon
    }),
    traits: jest.fn(() => ({})),
  }
  const track = jest.fn(() => Promise.resolve())
  return {
    analytics: { user: () => user, track } as unknown as Analytics,
    user,
    track,
  }
}

function clearCookies(): void {
  for (const name of ['_utua_session', '_utua_last_activity']) {
    document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax`
  }
}

function runPage(
  plugin: ReturnType<typeof handoffEnrichment>,
  context: Record<string, unknown>,
  properties?: Record<string, unknown>
) {
  const ctx = new Context({
    type: 'page',
    context: context as Context['event']['context'],
    ...(properties ? { properties } : {}),
  })
  return (plugin.page?.(ctx) as Context).event
}

beforeEach(() => {
  clearCookies()
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/')
  resetSessionMemory()
  resetCpArrivalMemory()
  resetHandoffArrival()
})

describe('handoffEnrichment', () => {
  it('redirect em até 2 min continua a sessão da origem', () => {
    getOrCreateSessionId()
    window.history.replaceState(null, '', `/p1?_cp=${token(nowSeconds())}`)
    handoffEnrichment()
    expect(window.location.search).toBe('')
    expect(getCurrentSessionId()).toBe(SID)
  })

  it('token lido páginas depois mede a idade pela chegada e continua a sessão', () => {
    // Chegou 10 s depois do redirect, mas o SDK só leu 5 min depois.
    const redirectAt = Date.now() - 5 * 60 * 1000
    window.sessionStorage.setItem(
      CP_RAW_SESSION_KEY,
      token(Math.floor(redirectAt / 1000))
    )
    window.sessionStorage.setItem(
      CP_AT_SESSION_KEY,
      String(redirectAt + 10_000)
    )
    handoffEnrichment()
    expect(getCurrentSessionId()).toBe(SID)
  })

  it('redirect acima de 2 min abre sessão nova e mantém aid e uid', async () => {
    window.history.replaceState(
      null,
      '',
      `/p1?_cp=${token(nowSeconds() - 600, 'BG1')}`
    )
    const plugin = handoffEnrichment()
    const sid = getCurrentSessionId()
    expect(sid).toBeDefined()
    expect(sid).not.toBe(SID)

    const stored = { id: null, anon: 'local-anon' }
    const { analytics } = fakeAnalytics(stored)
    await plugin.load(new Context({ type: 'track' }), analytics)
    expect(stored).toEqual({ id: 'BG1', anon: AID })
  })

  it('INV-13: uid diferente do guardado não deixa o anonymous_id local ligado', async () => {
    window.history.replaceState(
      null,
      '',
      `/p1?_cp=${token(nowSeconds(), 'BG2')}`
    )
    const plugin = handoffEnrichment()
    const stored = { id: 'BG1', anon: 'anon-do-BG1' }
    const { analytics, user } = fakeAnalytics(stored)
    await plugin.load(new Context({ type: 'track' }), analytics)
    expect(user.id).toHaveBeenCalledWith('BG2')
    expect(stored).toEqual({ id: 'BG2', anon: AID })
  })

  it('o aid adotado sobrevive ao contextEnrichment do primeiro evento', async () => {
    // AU-792 (D-6): o contextEnrichment não troca mais o anonymousId pela
    // chave paralela `utua_anonymous_id`, que nem existe mais.
    window.localStorage.setItem(
      'utua_anonymous_id',
      '0b6f2d7e-1c3a-4b5d-8e9f-a1b2c3d4e5f6'
    )
    window.history.replaceState(null, '', `/p1?_cp=${token(nowSeconds())}`)
    const plugin = handoffEnrichment()
    const stored = { id: null, anon: 'local-anon' }
    const { analytics } = fakeAnalytics(stored)
    await plugin.load(new Context({ type: 'track' }), analytics)
    expect(stored.anon).toBe(AID)

    const context = conversionContextEnrichment({ endpoint: '/collector' })
    await context.load(new Context({ type: 'track' }), analytics)
    const event = new Context({ type: 'track', anonymousId: AID })
    const ctx = context.track?.(event) as Context
    expect(ctx.event.anonymousId).toBe(AID)
    expect(stored.anon).toBe(AID)
  })

  it('aid fora de UUID v4 não é adotado', async () => {
    const local = '0b6f2d7e-1c3a-4b5d-8e9f-a1b2c3d4e5f6'
    const bad = encodeCpToken({
      v: 1,
      t: 'r',
      aid: 'anon-legado-123',
      sid: SID,
      ts: nowSeconds(),
      o: 'quiz.utua.com.br',
    } as never)!
    window.history.replaceState(null, '', `/p1?_cp=${bad}`)
    const plugin = handoffEnrichment()
    const stored = { id: null, anon: local }
    const { analytics } = fakeAnalytics(stored)
    await plugin.load(new Context({ type: 'track' }), analytics)
    expect(stored.anon).toBe(local)
  })

  it('INV-13: troca de pessoa não leva os traits da anterior (User real)', async () => {
    const user = new User({ persist: false })
    user.identify('BG1', { email: 'a@exemplo.com', firstName: 'Ana' })
    window.history.replaceState(
      null,
      '',
      `/p1?_cp=${token(nowSeconds(), 'BG2')}`
    )
    const plugin = handoffEnrichment()
    await plugin.load(new Context({ type: 'track' }), {
      user: () => user,
    } as unknown as Analytics)
    user.identify('BG2', { plan: 'b' })
    expect(user.id()).toBe('BG2')
    expect(user.traits()).toEqual({ plan: 'b' })
  })

  it('mesma pessoa (mesmo uid e aid) mantém os traits', async () => {
    const user = new User({ persist: false })
    user.identify('BG1', { email: 'a@exemplo.com' })
    user.anonymousId(AID)
    window.history.replaceState(
      null,
      '',
      `/p1?_cp=${token(nowSeconds(), 'BG1')}`
    )
    const plugin = handoffEnrichment()
    await plugin.load(new Context({ type: 'track' }), {
      user: () => user,
    } as unknown as Analytics)
    user.identify('BG1', { plan: 'b' })
    expect(user.traits()).toEqual({ email: 'a@exemplo.com', plan: 'b' })
  })

  it('põe context.handoff e identity.source nos eventos da sessão', () => {
    window.history.replaceState(null, '', `/p1?_cp=${token(nowSeconds())}`)
    const plugin = handoffEnrichment()
    const event = runPage(plugin, { sessionId: SID, page: { path: '/p1' } })
    expect(event.context?.identity).toEqual({ source: 'handoff' })
    expect(event.context?.handoff).toMatchObject({
      v: 1,
      type: 'redirect',
      from: 'quiz.utua.com.br',
    })
  })

  it('depois de um identify, identity.source vira identify na sessão', () => {
    window.history.replaceState(null, '', `/p1?_cp=${token(nowSeconds())}`)
    const plugin = handoffEnrichment()
    expect(runPage(plugin, { sessionId: SID }).context?.identity).toEqual({
      source: 'handoff',
    })

    const identify = new Context({
      type: 'identify',
      userId: 'BG1',
      context: { sessionId: SID } as Context['event']['context'],
    })
    const identified = (plugin.identify?.(identify) as Context).event
    expect(identified.context?.identity).toEqual({ source: 'identify' })
    expect(identified.context?.handoff).toBeDefined()

    expect(runPage(plugin, { sessionId: SID }).context?.identity).toEqual({
      source: 'identify',
    })
  })

  it('identify sem userId não muda o source', () => {
    window.history.replaceState(null, '', `/p1?_cp=${token(nowSeconds())}`)
    const plugin = handoffEnrichment()
    const identify = new Context({
      type: 'identify',
      traits: { plan: 'b' },
      context: { sessionId: SID } as Context['event']['context'],
    })
    void plugin.identify?.(identify)
    expect(runPage(plugin, { sessionId: SID }).context?.identity).toEqual({
      source: 'handoff',
    })
  })

  it('identify em sessão sem _cp também marca identify', () => {
    const OTHER = '7d4e1a2b-9c3f-4e8d-a6b5-2f1e0c9d8b7a'
    const plugin = handoffEnrichment()
    void plugin.identify?.(
      new Context({
        type: 'identify',
        userId: 'BG1',
        context: { sessionId: OTHER } as Context['event']['context'],
      })
    )
    const event = runPage(plugin, { sessionId: OTHER })
    expect(event.context?.identity).toEqual({ source: 'identify' })
    expect(event.context?.handoff).toBeUndefined()
  })

  it('não marca eventos de outra sessão', () => {
    window.history.replaceState(null, '', `/p1?_cp=${token(nowSeconds())}`)
    const plugin = handoffEnrichment()
    const event = runPage(plugin, {
      sessionId: '1b4e28ba-2fa1-41d2-883f-0016d3cca427',
    })
    expect(event.context?.handoff).toBeUndefined()
    expect(event.context?.identity).toBeUndefined()
  })

  it('o token bruto não vai no evento', () => {
    const raw = token(nowSeconds())
    window.history.replaceState(null, '', `/p1?_cp=${raw}`)
    const plugin = handoffEnrichment()
    const event = runPage(
      plugin,
      {
        sessionId: SID,
        page: {
          url: `https://utua.com.br/p1?a=1&_cp=${raw}`,
          search: `?_cp=${raw}`,
        },
      },
      { query_params: { a: '1', _cp: raw } }
    )
    expect(JSON.stringify(event)).not.toContain(raw)
    expect(event.properties).toEqual({ query_params: { a: '1' } })
  })

  it('INV-5: _cp ilegível não muda sessão nem identidade', async () => {
    const current = getOrCreateSessionId()
    window.history.replaceState(null, '', '/p1?_cp=lixo')
    const plugin = handoffEnrichment()
    expect(window.location.search).toBe('')
    expect(getCurrentSessionId()).toBe(current)
    const stored = { id: 'BG1', anon: 'a1' }
    const { analytics, track } = fakeAnalytics(stored)
    await plugin.load(new Context({ type: 'track' }), analytics)
    await emitHandoffArrival(analytics)
    expect(stored).toEqual({ id: 'BG1', anon: 'a1' })
    expect(track).not.toHaveBeenCalled()
  })

  it('manda o evento de chegada uma vez', async () => {
    window.history.replaceState(null, '', `/p1?_cp=${token(nowSeconds())}`)
    handoffEnrichment()
    const { analytics, track } = fakeAnalytics({ id: null, anon: null })
    await emitHandoffArrival(analytics)
    await emitHandoffArrival(analytics)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(
      HANDOFF_EVENT,
      expect.objectContaining({
        handoff_from: 'quiz.utua.com.br',
        continued_session: true,
      })
    )
  })

  it('com getSessionId do host: não adota o sid, marca a sessão do host e não diz que continuou', async () => {
    const HOST_SID = '5a2c8e1f-3b7d-4c9a-8e6f-0d1b2c3a4e5f'
    window.history.replaceState(null, '', `/p1?_cp=${token(nowSeconds())}`)
    const plugin = handoffEnrichment({ getSessionId: () => HOST_SID })
    expect(getCurrentSessionId()).not.toBe(SID)

    const event = runPage(plugin, { sessionId: HOST_SID })
    expect(event.context?.handoff).toEqual(
      expect.objectContaining({ from: 'quiz.utua.com.br' })
    )

    const { analytics, track } = fakeAnalytics({ id: null, anon: null })
    await emitHandoffArrival(analytics)
    expect(track).toHaveBeenCalledWith(
      HANDOFF_EVENT,
      expect.objectContaining({ continued_session: false })
    )
  })

  describe('com o script síncrono do <head> (AU-792)', () => {
    const w = window as SyncWindow
    afterEach(() => {
      delete w.UTUA_HANDOFF
      delete w.UTUA_SESSION_ID
      delete w.UTUA_RENDER_ID
      delete w.googletag
    })

    it('G3: o SDK fica com a sessão que o script abriu, não abre outra', async () => {
      window.history.replaceState(
        null,
        '',
        `/p1?_cp=${token(nowSeconds() - 600, 'BG1')}`
      )
      runSyncSession()
      const decided = w.UTUA_SESSION_ID

      const plugin = handoffEnrichment()
      expect(getCurrentSessionId()).toBe(decided)

      // A identidade continua com o SDK: aid e uid do token adotados.
      const stored = { id: null, anon: 'local-anon' }
      const { analytics, track } = fakeAnalytics(stored)
      await plugin.load(new Context({ type: 'track' }), analytics)
      expect(stored).toEqual({ id: 'BG1', anon: AID })

      // `handoff_in` diz o que o script decidiu.
      await emitHandoffArrival(analytics)
      expect(track).toHaveBeenCalledWith(
        HANDOFF_EVENT,
        expect.objectContaining({ continued_session: false })
      )
      const event = runPage(plugin, { sessionId: decided })
      expect(event.context?.handoff).toMatchObject({ from: 'quiz.utua.com.br' })
    })

    it('dentro da janela: script adota o sid e o SDK reporta continuação', async () => {
      window.history.replaceState(null, '', `/p1?_cp=${token(nowSeconds())}`)
      runSyncSession()
      handoffEnrichment()
      expect(getCurrentSessionId()).toBe(SID)

      const { analytics, track } = fakeAnalytics({ id: null, anon: null })
      await emitHandoffArrival(analytics)
      expect(track).toHaveBeenCalledWith(
        HANDOFF_EVENT,
        expect.objectContaining({ continued_session: true })
      )
    })
  })
})
