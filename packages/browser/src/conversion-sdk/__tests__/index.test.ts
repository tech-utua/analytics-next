import {
  describe,
  expect,
  it,
  jest,
  beforeEach,
  afterEach,
} from '@jest/globals'
import { getOrCreateAnonymousId } from '../../plugins/conversion-collector/lib/session'
import { isValidUuidV4 } from '../../plugins/conversion-collector/lib/uuid'
import { sha256Hex } from '../../plugins/conversion-collector/identify/sha256'
import { decodeCpToken } from '../../plugins/conversion-collector/lib/cp-token'
import {
  attachToWindow,
  bootstrapConversionAnalyticsFromWindow,
  decorateUrl,
  flush,
  getDebugInfo,
  getQueueSize,
  identify,
  init,
  navigate,
  stop,
  track,
} from '../index'
import { resetAnalyticsSingleton } from '../singleton'
import { installBrowserGlobals } from './browser-globals'

let fetchCalls: Array<[RequestInfo | URL, RequestInit | undefined]> = []

type CollectPayload = Array<{
  type: string
  event?: string
  anonymousId: string
  userId?: string
  traits?: Record<string, unknown>
  messageId: string
  timestamp?: string
  originalTimestamp?: string
  original_timestamp?: string
  sentAt?: string
  properties?: Record<string, unknown>
  context: Record<string, unknown>
  _metadata?: { retryCount?: number }
}>

describe('Conversion SDK public API', () => {
  beforeEach(() => {
    resetAnalyticsSingleton()
    fetchCalls = []
    global.fetch = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push([input, init])
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
        } as Response
      }
    )
    installBrowserGlobals()
    init('conversion-pipeline', {
      appName: 'test-app',
      flushIntervalMs: 10000,
      batchSize: 10,
      retryAttempts: 0,
      enableGptSlotEvents: false,
    })
  })

  afterEach(async () => {
    try {
      await stop()
    } catch {
      // init may not have completed
    }
  })

  it('flushes identify immediately with native analytics-next payload', async () => {
    await track('quiz_started', { step: 1 })
    await identify('user-1', { email: 'a@test.com', email_domain: 'test.com' })

    expect(getQueueSize()).toBe(0)
    expect(fetchCalls.length).toBe(1)

    const [url, options] = fetchCalls[0] as [
      RequestInfo | URL,
      RequestInit | undefined
    ]
    expect(url).toBe('/collector')
    expect(options?.method).toBe('POST')
    const body = JSON.parse(String(options?.body)) as CollectPayload

    expect(Array.isArray(body)).toBe(true)
    expect(body.length).toBe(2)
    expect(body[0]?.type).toBe('track')
    expect(body[1]?.type).toBe('identify')
    expect(body[0]?.event).toBe('quiz_started')
    expect(typeof body[0]?.anonymousId).toBe('string')
    expect(typeof body[1]?.anonymousId).toBe('string')
    expect(body[1]?.userId).toBe('user-1')
    const identifyTraits = body[1]?.traits
    expect(identifyTraits?.email).toBe('a@test.com')
    expect(identifyTraits?.email_domain).toBe('test.com')
    expect(typeof body[0]?.messageId).toBe('string')
    expect(typeof body[0]?.timestamp).toBe('string')
    expect(typeof body[0]?.sentAt).toBe('string')
    expect(body[0]?._metadata?.retryCount).toBe(0)
    expect(body[0]?.properties?.eventName).toBeUndefined()
    expect(typeof body[0]?.context.sessionId).toBe('string')
    expect(body[0]?.context.session_id).toBeUndefined()

    const page0 = body[0]?.context.page as {
      path?: string
      search?: string
      url?: string
      title?: string
      referrer?: string
    }
    expect(page0?.path).toBe('/path')
    expect(page0?.search).toBe('?utm_source=test')
    expect(page0?.url).toBe('https://example.com/path?utm_source=test')
    expect(page0?.title).toBe('Test page')
    expect(page0?.referrer).toBe('https://ref.example.com')
    expect(body[0]?.context.locale).toBe('en-US')
    expect(body[0]?.context.userAgent).toBe('node-test-agent')
    expect((body[0]?.context.campaign as { source?: string })?.source).toBe(
      'test'
    )
  })

  it('includes userId on track events after identify', async () => {
    await identify('known-user', {
      email: 'known@test.com',
      email_domain: 'test.com',
    })
    await track('after_identify', {})
    await flush()
    expect(fetchCalls.length).toBe(2)
    const [, options] = fetchCalls[1] as [
      RequestInfo | URL,
      RequestInit | undefined
    ]
    const body = JSON.parse(String(options?.body)) as CollectPayload
    expect(body[0]?.type).toBe('track')
    expect(body[0]?.userId).toBe('known-user')
  })

  it('derives user_id from SHA-256(email) and tags traits.navec when identify is called without a userId', async () => {
    const expectedUserId = await sha256Hex('quiz@example.com')

    await identify({ email: 'Quiz@Example.com' })
    await flush()

    expect(fetchCalls.length).toBe(1)
    const [, options] = fetchCalls[0] as [
      RequestInfo | URL,
      RequestInit | undefined
    ]
    const body = JSON.parse(String(options?.body)) as CollectPayload
    expect(body[0]?.type).toBe('identify')
    expect(body[0]?.userId).toBe(expectedUserId)
    expect(body[0]?.userId).not.toBe('')
    expect(body[0]?.traits?.navec).toEqual({
      source: 'conversion-pipeline-sdk',
    })
  })

  it('normalizes whitespace-only userId by falling back to trait derivation', async () => {
    const expectedUserId = await sha256Hex('user@example.com')

    await identify('   ', { email: 'user@example.com' })
    await flush()

    expect(fetchCalls.length).toBe(1)
    const [, options] = fetchCalls[0] as [
      RequestInfo | URL,
      RequestInit | undefined
    ]
    const body = JSON.parse(String(options?.body)) as CollectPayload
    expect(body[0]?.type).toBe('identify')
    expect(body[0]?.userId).toBe(expectedUserId)
    expect(body[0]?.userId).not.toBe('   ')
  })

  it('uses the real event name and strips aliases from properties', async () => {
    await track({
      eventName: 'impression_viewable',
      eventData: {
        answer: 'A',
        event_name: 'ads',
        eventName: 'slot_request_received',
      },
    })
    await flush()
    const [, options] = fetchCalls[0] as [
      RequestInfo | URL,
      RequestInit | undefined
    ]
    const body = JSON.parse(String(options?.body)) as CollectPayload
    expect(body[0]?.event).toBe('impression_viewable')
    expect(body[0]?.properties?.answer).toBe('A')
    expect(body[0]?.properties?.event_name).toBeUndefined()
    expect(body[0]?.properties?.eventName).toBeUndefined()
  })

  it('attaches MVP sdk to window', () => {
    attachToWindow('ConversionAnalytics')
    const analytics = (window as unknown as Record<string, unknown>)
      .ConversionAnalytics as Record<string, unknown> | undefined
    expect(analytics).toBeTruthy()
    expect(typeof analytics?.track).toBe('function')
    expect(typeof analytics?.page).toBe('function')
    expect(typeof analytics?.init).toBe('function')
    expect(analytics?.flush).toBeUndefined()
  })

  it('bootstraps the full global contract on window.analytics and aliases', async () => {
    resetAnalyticsSingleton()
    ;(window as unknown as Record<string, unknown>).analytics = {
      writeKey: 'conversion-pipeline',
      config: {
        appName: 'test-app',
        flushIntervalMs: 10000,
        batchSize: 10,
        retryAttempts: 0,
        enableGptSlotEvents: false,
      },
      queue: [],
    }

    await bootstrapConversionAnalyticsFromWindow()

    const w = window as unknown as Record<string, Record<string, unknown>>
    const analytics = w.analytics
    expect(analytics).toBe(w._analytics)
    expect(analytics).toBe(w.ConversionAnalytics)
    expect(analytics).toBe(w._ConversionAnalytics)
    expect(typeof analytics?.init).toBe('function')
    expect(typeof analytics?.track).toBe('function')
    expect(typeof analytics?.identify).toBe('function')
    expect(typeof analytics?.page).toBe('function')
    expect(analytics?.loaded).toBe(true)
    expect(analytics?.writeKey).toBe('conversion-pipeline')
    expect(typeof analytics?._sessionId).toBe('string')
    // AU-794: o quiz confere estas duas antes do redirect.
    expect(typeof analytics?.decorateUrl).toBe('function')
    expect(typeof analytics?.navigate).toBe('function')
  })

  it('prefers configured ConversionAnalytics stub over existing analytics global', async () => {
    resetAnalyticsSingleton()
    ;(window as unknown as Record<string, unknown>).analytics = {
      existing: true,
    }
    ;(window as unknown as Record<string, unknown>).ConversionAnalytics = {
      config: {
        endpoint: 'https://pipeline.utua.africa',
        appName: 'strapi-quiz',
        flushIntervalMs: 10000,
        batchSize: 1,
        retryAttempts: 0,
      },
      queue: [
        { type: 'track', arguments: ['quiz_started', { quizId: 'quiz' }] },
      ],
    }

    await bootstrapConversionAnalyticsFromWindow()

    expect(fetchCalls.length).toBeGreaterThan(0)
    expect(fetchCalls.map(([url]) => url)).toEqual(
      expect.arrayContaining(['https://pipeline.utua.africa'])
    )
    expect(
      fetchCalls.every(([url]) => url === 'https://pipeline.utua.africa')
    ).toBe(true)
    const analytics = (
      window as unknown as Record<string, Record<string, unknown>>
    ).ConversionAnalytics
    expect(analytics?.config).toMatchObject({
      endpoint: 'https://pipeline.utua.africa',
      appName: 'strapi-quiz',
    })
    // hydrateStub também precisa levar as funções novas.
    expect(typeof analytics?.decorateUrl).toBe('function')
    expect(typeof analytics?.navigate).toBe('function')
  })

  it('hydrates legacy function stubs with configured endpoint', async () => {
    resetAnalyticsSingleton()
    ;(window as unknown as Record<string, unknown>).analytics = {
      existing: true,
    }

    const stub = function () {
      // Legacy snippet command function; calls are queued through explicit methods.
    } as unknown as Record<string, unknown>
    stub.config = {
      endpoint: 'https://pipeline.utua.africa/collector',
      appName: 'wordpress-africa',
      flushIntervalMs: 10000,
      batchSize: 1,
      retryAttempts: 0,
    }
    stub.queue = [
      { type: 'page', arguments: [] },
      { type: 'track', arguments: ['ad_rendered', { slot: 'top' }] },
    ]
    ;(window as unknown as Record<string, unknown>).ConversionAnalytics = stub

    await bootstrapConversionAnalyticsFromWindow()

    expect(fetchCalls.length).toBeGreaterThan(0)
    expect(
      fetchCalls.every(
        ([url]) => url === 'https://pipeline.utua.africa/collector'
      )
    ).toBe(true)
    const analytics = (
      window as unknown as Record<string, Record<string, unknown>>
    ).ConversionAnalytics
    expect(typeof analytics).toBe('function')
    expect(analytics?.config).toMatchObject({
      endpoint: 'https://pipeline.utua.africa/collector',
      appName: 'wordpress-africa',
    })
  })

  it('returns debug info for copy workflows', async () => {
    await track('debug_event', {})
    const info = getDebugInfo()
    expect(info.endpoint).toBe('/collector')
    expect(typeof info.sessionId).toBe('string')
    expect(info.queueSize).toBe(1)
  })

  it('uses UUID v4 for anonymousId and messageId', async () => {
    await track('uuid_check', {})
    await flush()

    const [, options] = fetchCalls[0] as [
      RequestInfo | URL,
      RequestInit | undefined
    ]
    const body = JSON.parse(String(options?.body)) as CollectPayload
    expect(isValidUuidV4(body[0]?.anonymousId ?? '')).toBe(true)
    expect((body[0]?.messageId ?? '').length).toBeGreaterThan(0)
    expect(isValidUuidV4(getOrCreateAnonymousId())).toBe(true)
  })

  it('enriches page with taxonomy when enablePageTaxonomy is on', async () => {
    installBrowserGlobals({
      location: {
        href: 'https://example.com/usa-cc-mastercardbuilt-p1?utm_source=google&gclid=abc&fbclid=fb&ttclid=tt&msclkid=ms&twclid=tw',
        pathname: '/usa-cc-mastercardbuilt-p1',
        search:
          '?utm_source=google&gclid=abc&fbclid=fb&ttclid=tt&msclkid=ms&twclid=tw',
      },
    })

    resetAnalyticsSingleton('conversion-pipeline', {
      flushIntervalMs: 10000,
      batchSize: 10,
      retryAttempts: 0,
      enableGptSlotEvents: false,
      enablePageTaxonomy: true,
      getVisitorCountry: () => 'BR',
    })

    await track('page', { custom: true })
    await track('after_page', {})
    await flush()

    const [, options] = fetchCalls[0] as [
      RequestInfo | URL,
      RequestInit | undefined
    ]
    const body = JSON.parse(String(options?.body)) as CollectPayload
    const pageProps = body[0]?.properties
    expect(body[0]?.type).toBe('track')
    expect(body[0]?.event).toBe('page')
    expect(pageProps?.utm_source).toBe('google')
    expect(pageProps?.gclid).toBe('abc')
    expect(pageProps?.page_path).toBe('/usa-cc-mastercardbuilt-p1')
    expect(pageProps?.visitor_country).toBe('BR')
    expect(pageProps?.country).toBe('usa')
    expect(pageProps?.vertical).toBe('cc')
    expect(pageProps?.product).toBe('mastercardbuilt')
    expect(pageProps?.funnel).toBe('p1')
    expect(pageProps?.custom).toBe(true)

    const pageContext = body[0]?.context as {
      campaign?: {
        source?: string
        gclid?: string
        fbclid?: string
        ttclid?: string
        msclkid?: string
        twclid?: string
      }
    }
    expect(pageContext.campaign?.source).toBe('google')
    expect(pageContext.campaign?.gclid).toBe('abc')
    expect(pageContext.campaign?.fbclid).toBe('fb')
    expect(pageContext.campaign?.ttclid).toBe('tt')
    expect(pageContext.campaign?.msclkid).toBe('ms')
    expect(pageContext.campaign?.twclid).toBe('tw')
  })

  it('requeues batch when request fails', async () => {
    global.fetch = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push([input, init])
        return {
          ok: false,
          status: 500,
          headers: new Headers(),
        } as Response
      }
    )
    resetAnalyticsSingleton('conversion-pipeline', {
      flushIntervalMs: 10000,
      batchSize: 10,
      retryAttempts: 0,
      enableGptSlotEvents: false,
    })

    await track('failed_event', {})
    await flush().catch(() => undefined)
    expect(getQueueSize()).toBe(1)
  })

  it.each([
    ['gclid', 'gclid'],
    ['fbclid', 'fbclid'],
    ['ttclid', 'ttclid'],
    ['tt_clid', 'ttclid'],
    ['msclkid', 'msclkid'],
    ['twclid', 'twclid'],
  ])(
    'enriches context.campaign with %s click-id',
    async (paramKey, campaignKey) => {
      resetAnalyticsSingleton('conversion-pipeline', {
        flushIntervalMs: 10000,
        batchSize: 10,
        retryAttempts: 0,
        enableGptSlotEvents: false,
      })
      installBrowserGlobals({
        location: {
          href: `https://example.com/?${paramKey}=test-val`,
          pathname: '/',
          search: `?${paramKey}=test-val`,
        },
      })

      await track('click_test', {})
      await flush()

      const [, options] = fetchCalls[0] as [
        RequestInfo | URL,
        RequestInit | undefined
      ]
      const body = JSON.parse(String(options?.body)) as CollectPayload
      const campaign = body[0]?.context?.campaign as Record<string, string>
      expect(campaign[campaignKey]).toBe('test-val')
    }
  )

  it('enriches events with lotame traits when lotameClientId is configured', async () => {
    const profile = {
      audiences: ['aud-wiring-1'],
      panoramaId: 'pan-wiring-1',
      capturedAt: new Date().toISOString(),
    }
    localStorage.setItem('lotame_profile', JSON.stringify(profile))

    resetAnalyticsSingleton('conversion-pipeline', {
      flushIntervalMs: 10000,
      batchSize: 10,
      retryAttempts: 0,
      enableGptSlotEvents: false,
      lotameClientId: 'test-lotame',
    })

    await track('lotame_wiring_test', {})
    await flush()

    expect(fetchCalls.length).toBeGreaterThanOrEqual(1)
    const [, options] = fetchCalls[0] as [
      RequestInfo | URL,
      RequestInit | undefined
    ]
    const body = JSON.parse(String(options?.body)) as CollectPayload
    const lotameTraits = body[0]?.context?.traits as
      | { lotame?: { audiences?: unknown[]; panoramaId?: string } }
      | undefined
    expect(lotameTraits?.lotame?.audiences).toEqual(['aud-wiring-1'])
    expect(lotameTraits?.lotame?.panoramaId).toBe('pan-wiring-1')

    localStorage.removeItem('lotame_profile')
  })

  describe('decorateUrl / navigate (AU-794)', () => {
    let assign: jest.Mock

    beforeEach(() => {
      assign = jest.fn()
      const location = window.location as unknown as Record<string, unknown>
      location.hostname = 'quiz.utua.biz'
      location.assign = assign
    })

    function lastBody(): CollectPayload {
      const last = fetchCalls[fetchCalls.length - 1]
      return JSON.parse(String(last?.[1]?.body)) as CollectPayload
    }

    it('decorateUrl monta o _cp com aid, uid, sid e hostname', async () => {
      await identify('b'.repeat(64))
      const result = decorateUrl('https://utua.fr/p1?x=1')

      expect(result.decorated).toBe(true)
      const token = decodeCpToken(result.cp)
      expect(token).toMatchObject({
        v: 1,
        t: 'r',
        uid: 'b'.repeat(64),
        o: 'quiz.utua.biz',
      })
      expect(token && 'sid' in token && isValidUuidV4(token.sid)).toBe(true)
      expect(result.url).toBe(`https://utua.fr/p1?x=1&_cp=${result.cp}`)
    })

    it('aid e sid do _cp são os mesmos dos eventos (sem enrichment)', async () => {
      // Config do quiz: enableContextEnrichment desligado, então o
      // utua_anonymous_id não é o anônimo dos eventos.
      const storageAid = getOrCreateAnonymousId()
      await track('quiz_finished')
      const token = decodeCpToken(decorateUrl('https://utua.fr/p1').cp)
      await flush()

      const event = lastBody().find((e) => e.event === 'quiz_finished')
      expect(event).toBeDefined()
      const aid = token && 'aid' in token ? token.aid : undefined
      expect(aid).toBe(event?.anonymousId)
      expect(aid).not.toBe(storageAid)
      expect(token && 'sid' in token ? token.sid : undefined).toBe(
        event?.context.sessionId
      )
    })

    it('sessão parada há mais de 30 min: o _cp leva a mesma sessão nova do evento seguinte', async () => {
      await track('quiz_started')
      await flush()
      const oldSid = lastBody()[0]?.context.sessionId

      const realNow = Date.now()
      const nowSpy = jest
        .spyOn(Date, 'now')
        .mockReturnValue(realNow + 31 * 60 * 1000)
      try {
        const token = decodeCpToken(decorateUrl('https://utua.fr/p1').cp)
        await track('Outbound Click')
        await flush()
        const click = lastBody().find((e) => e.event === 'Outbound Click')

        const sid = token && 'sid' in token ? token.sid : undefined
        expect(sid).not.toBe(oldSid)
        expect(sid).toBe(click?.context.sessionId)
      } finally {
        nowSpy.mockRestore()
      }
    })

    it('uid só vai quando é BGID: fica de fora se veio do SHA-256 do e-mail', async () => {
      await identify({ email: 'pessoa@test.com' })
      const fromEmail = decodeCpToken(decorateUrl('https://utua.fr/p1').cp)
      expect(fromEmail?.uid).toBeUndefined()

      await identify({ email: 'pessoa@test.com', bgid: 'c'.repeat(64) })
      const fromTrait = decodeCpToken(decorateUrl('https://utua.fr/p1').cp)
      expect(fromTrait?.uid).toBe('c'.repeat(64))
    })

    it('decorateUrl antes do SDK carregar devolve sdk_not_ready sem _cp', () => {
      resetAnalyticsSingleton()
      expect(decorateUrl('https://utua.fr/p1?_cp=velho')).toEqual({
        url: 'https://utua.fr/p1',
        decorated: false,
        reason: 'sdk_not_ready',
        length: 'https://utua.fr/p1'.length,
      })
    })

    it('navigate entrega a fila com keepalive antes de navegar', async () => {
      await track('quiz_finished', { quizId: 'q1' })
      expect(getQueueSize()).toBe(1)

      const result = navigate('https://utua.fr/p1')

      expect(result.decorated).toBe(true)
      expect(assign).toHaveBeenCalledWith(result.url)
      // Sem sendBeacon no ambiente: cai no fetch keepalive, sem esperar a trava.
      const exitCall = fetchCalls.find(([, init]) => init?.keepalive === true)
      expect(exitCall).toBeDefined()
      expect(String(exitCall?.[1]?.body)).toContain('quiz_finished')
    })

    it('navigate com decorate:false usa a URL do quiz como veio', async () => {
      await track('quiz_finished')
      const decorated = decorateUrl('https://utua.fr/p1')

      const result = navigate(decorated.url, { decorate: false })

      expect(assign).toHaveBeenCalledWith(decorated.url)
      expect(result.url).toBe(decorated.url)
    })

    it('navigate não navega para URL não navegável', async () => {
      await track('quiz_finished')
      const result = navigate('javascript:alert(1)')

      expect(result.reason).toBe('invalid_url')
      expect(assign).not.toHaveBeenCalled()
    })

    it.each([
      ['javascript:alert(1)', { decorate: false }],
      [' javascript:alert(1)', undefined],
      ['java\nscript:alert(1)', { decorate: false }],
      ['https://[', undefined],
      [undefined, { decorate: false }],
    ])(
      'navigate valida %p sempre, inclusive com decorate:false',
      async (url, options) => {
        await track('quiz_finished')
        const result = navigate(url as unknown as string, options)

        expect(result.reason).toBe('invalid_url')
        expect(assign).not.toHaveBeenCalled()
      }
    )

    it('navigate antes do SDK carregar também recusa javascript:', () => {
      resetAnalyticsSingleton()
      const result = navigate('javascript:alert(1)')

      expect(result.reason).toBe('invalid_url')
      expect(assign).not.toHaveBeenCalled()
    })

    it('navigate não lança quando location.assign lança', async () => {
      assign.mockImplementation(() => {
        throw new TypeError('Invalid URL')
      })
      await track('quiz_finished')

      expect(() => navigate('https://utua.fr/p1')).not.toThrow()
    })
  })
})
