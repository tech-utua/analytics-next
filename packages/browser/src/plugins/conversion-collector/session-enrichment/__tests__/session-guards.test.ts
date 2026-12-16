import { utf8ToBase64Url } from '../../lib/base64url'
import { OC_RAW_SESSION_KEY, OC_SESSION_KEY } from '../../lib/oc-capture'
import {
  ACTIVITY_COOKIE,
  adoptSessionId,
  getOrCreateSessionId,
  resetSessionMemory,
  SESSION_COOKIE,
  startNewSession,
} from '../session-manager'
import {
  ORIGIN_COOKIE,
  ORIGIN_LS_KEY,
  evaluateArrivalGuards,
  isInternalReferrer,
  registrableDomain,
  shortHash,
} from '../session-origin'

const referrerDescriptor = Object.getOwnPropertyDescriptor(
  Document.prototype,
  'referrer'
)!

function clearStorage(): void {
  for (const name of [SESSION_COOKIE, ACTIVITY_COOKIE, ORIGIN_COOKIE]) {
    document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax`
  }
  window.localStorage.clear()
  window.sessionStorage.clear()
}

/** Simula um novo carregamento de documento com esta URL e este referrer. */
function arrive(search: string, referrer = ''): void {
  resetSessionMemory()
  window.history.replaceState(null, '', `/${search}`)
  Object.defineProperty(document, 'referrer', {
    configurable: true,
    get: () => referrer,
  })
}

function oc(tId: string): string {
  return utf8ToBase64Url(JSON.stringify({ v: 1, oId: '101', tId }))
}

const AD = '?utm_source=fb&utm_medium=cpc&utm_campaign=x&fbclid=AbC'
const EXTERNAL = 'https://l.facebook.com/'
const INTERNAL = 'http://localhost/outra-pagina'

describe('guardas de chegada (AU-791)', () => {
  beforeEach(() => {
    clearStorage()
    arrive('')
  })

  afterAll(() => {
    Object.defineProperty(document, 'referrer', referrerDescriptor)
    window.history.replaceState(null, '', '/')
  })

  it('mesmo anúncio de novo continua (jornada 2)', () => {
    arrive(AD, EXTERNAL)
    const first = getOrCreateSessionId()
    arrive(AD, EXTERNAL)
    expect(getOrCreateSessionId()).toBe(first)
  })

  it('G4: click id novo abre sessão nova (jornada 2)', () => {
    arrive(AD, EXTERNAL)
    const first = getOrCreateSessionId()
    arrive(AD.replace('AbC', 'XyZ'), EXTERNAL)
    expect(getOrCreateSessionId()).not.toBe(first)
  })

  it('G4: compara o click id em minúsculas (D23)', () => {
    arrive(AD, EXTERNAL)
    const first = getOrCreateSessionId()
    arrive(AD.replace('AbC', 'abc'), EXTERNAL)
    expect(getOrCreateSessionId()).toBe(first)
  })

  it('G5: outra campanha abre sessão nova (jornada 4)', () => {
    arrive('?utm_source=fb&utm_medium=cpc&utm_campaign=x', EXTERNAL)
    const first = getOrCreateSessionId()
    arrive('?utm_source=fb&utm_medium=cpc&utm_campaign=y', EXTERNAL)
    expect(getOrCreateSessionId()).not.toBe(first)
  })

  it('G5: ignora caixa, espaços, utm_content e utm_term', () => {
    arrive('?utm_source=fb&utm_medium=cpc&utm_campaign=x&utm_term=1', EXTERNAL)
    const first = getOrCreateSessionId()
    arrive(
      '?utm_source=FB&utm_medium=%20cpc%20&utm_campaign=X&utm_term=2&utm_content=b',
      EXTERNAL
    )
    expect(getOrCreateSessionId()).toBe(first)
  })

  it('G6: outro buscador abre sessão nova (jornada 5)', () => {
    arrive('', 'https://www.google.com/')
    const first = getOrCreateSessionId()
    arrive('', 'https://google.com/search')
    expect(getOrCreateSessionId()).toBe(first)
    arrive('', 'https://www.bing.com/')
    expect(getOrCreateSessionId()).not.toBe(first)
  })

  it('G6: compara o domínio registrável do referrer', () => {
    arrive('', 'https://l.facebook.com/')
    const first = getOrCreateSessionId()
    arrive('', 'https://m.facebook.com/')
    expect(getOrCreateSessionId()).toBe(first)
  })

  it('G6: referrer de anúncio da mesma visita não gira (A9)', () => {
    arrive('', 'https://www.google.com/')
    const first = getOrCreateSessionId()
    arrive('', 'https://tpc.googlesyndication.com/')
    expect(getOrCreateSessionId()).toBe(first)
    arrive('', 'https://ad.doubleclick.net/')
    expect(getOrCreateSessionId()).toBe(first)
  })

  it('domínio nosso é interno: o salto do quiz não gira (A9)', () => {
    arrive(AD, EXTERNAL)
    const first = getOrCreateSessionId()
    arrive('?utm_source=quiz&gclid=Z', 'https://quiz.ravenfind.com/')
    expect(getOrCreateSessionId()).toBe(first)
    arrive('?utm_source=quiz', 'https://utua.es/')
    expect(getOrCreateSessionId()).toBe(first)
  })

  it('navegação interna nunca gira, mesmo com UTM e click id novos (D17)', () => {
    arrive(AD, EXTERNAL)
    const first = getOrCreateSessionId()
    arrive('?utm_source=outro&gclid=Z', INTERNAL)
    expect(getOrCreateSessionId()).toBe(first)
  })

  it('chegada sem UTM, click id nem referrer continua', () => {
    arrive(AD, EXTERNAL)
    const first = getOrCreateSessionId()
    arrive('')
    expect(getOrCreateSessionId()).toBe(first)
  })

  it('G2: e-mail de outro disparo abre sessão nova (jornadas 7 e 8)', () => {
    arrive(`?oc=${oc('1001')}`, EXTERNAL)
    const first = getOrCreateSessionId()
    arrive(`?oc=${oc('1001')}`, INTERNAL)
    expect(getOrCreateSessionId()).toBe(first)
    arrive(`?oc=${oc('1002')}`, INTERNAL)
    expect(getOrCreateSessionId()).not.toBe(first)
  })

  it('G2: lê o oc guardado pelo snippet inline sem consumir', () => {
    arrive(`?oc=${oc('1001')}`, EXTERNAL)
    const first = getOrCreateSessionId()
    arrive('', EXTERNAL)
    window.sessionStorage.setItem(OC_RAW_SESSION_KEY, oc('1002'))
    expect(getOrCreateSessionId()).not.toBe(first)
    expect(window.sessionStorage.getItem(OC_RAW_SESSION_KEY)).toBe(oc('1002'))
  })

  it('G2: o mesmo oc guardado na aba não gira de novo', () => {
    arrive('', EXTERNAL)
    window.sessionStorage.setItem(OC_SESSION_KEY, JSON.stringify({ tId: 't1' }))
    const first = getOrCreateSessionId()
    arrive('', EXTERNAL)
    expect(getOrCreateSessionId()).toBe(first)
  })

  it('roda uma vez por carregamento, não a cada evento', () => {
    arrive(AD, EXTERNAL)
    const first = getOrCreateSessionId()
    window.history.replaceState(null, '', `/${AD.replace('AbC', 'XyZ')}`)
    expect(getOrCreateSessionId()).toBe(first)
  })

  it('sessão sem origem (anterior ao deploy) não gira e adota a chegada', () => {
    arrive('')
    const first = getOrCreateSessionId()
    window.localStorage.removeItem(ORIGIN_LS_KEY)
    document.cookie = `${ORIGIN_COOKIE}=; path=/; max-age=0`
    arrive(AD, EXTERNAL)
    expect(getOrCreateSessionId()).toBe(first)
    arrive(AD.replace('AbC', 'XyZ'), EXTERNAL)
    expect(getOrCreateSessionId()).not.toBe(first)
  })

  it('guarda a origem ligada ao sid', () => {
    arrive(AD, EXTERNAL)
    const sid = getOrCreateSessionId()
    expect(JSON.parse(window.localStorage.getItem(ORIGIN_LS_KEY)!)).toEqual({
      sid,
      utm: shortHash('fb|cpc|x'),
      clickId: shortHash('fbclid=abc'),
      referrer: 'facebook.com',
    })
  })

  it('sessão adotada pelo _cp (G3) não gira na mesma carga', () => {
    arrive(AD, EXTERNAL)
    const sid = getOrCreateSessionId()
    arrive('?utm_source=google', 'https://www.google.com/')
    expect(adoptSessionId(sid)).toBe(true)
    expect(getOrCreateSessionId()).toBe(sid)
  })

  it('sessão adotada pelo _cp leva a origem da URL de chegada', () => {
    const sid = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b'
    arrive(AD, 'https://quiz.ravenfind.com/')
    expect(adoptSessionId(sid)).toBe(true)
    expect(JSON.parse(window.localStorage.getItem(ORIGIN_LS_KEY)!)).toEqual({
      sid,
      utm: shortHash('fb|cpc|x'),
      clickId: shortHash('fbclid=abc'),
    })
  })

  it('sessão aberta pelo _cp fora da janela grava a origem da chegada', () => {
    arrive(AD, EXTERNAL)
    const sid = startNewSession()
    expect(
      JSON.parse(window.localStorage.getItem(ORIGIN_LS_KEY)!)
    ).toMatchObject({ sid, utm: shortHash('fb|cpc|x') })
    expect(getOrCreateSessionId()).toBe(sid)
  })
})

describe('evaluateArrivalGuards', () => {
  const origin = { sid: 's', utm: 'a|b|c', clickId: 'gclid=1', tId: 't1' }

  it('segue a ordem G2 → G4 → G5 → G6', () => {
    expect(
      evaluateArrivalGuards(origin, {
        tId: 't2',
        clickId: 'gclid=2',
        internal: false,
      })
    ).toBe('G2')
    expect(
      evaluateArrivalGuards(origin, {
        clickId: 'gclid=2',
        utm: 'x|y|z',
        internal: false,
      })
    ).toBe('G4')
    expect(
      evaluateArrivalGuards(origin, {
        utm: 'x|y|z',
        referrer: 'r',
        internal: false,
      })
    ).toBe('G5')
    expect(
      evaluateArrivalGuards(origin, { referrer: 'r', internal: false })
    ).toBe('G6')
  })

  it('G2 roda mesmo com referrer interno', () => {
    expect(evaluateArrivalGuards(origin, { tId: 't2', internal: true })).toBe(
      'G2'
    )
  })
})

describe('isInternalReferrer', () => {
  it('ignora www e aceita subdomínio do site', () => {
    expect(isInternalReferrer('www.site.es', 'site.es')).toBe(true)
    expect(isInternalReferrer('chat.site.es', 'site.es')).toBe(true)
  })

  it('usa o cookieDomain como site quando configurado', () => {
    expect(isInternalReferrer('site.com.br', 'chat.site.com.br')).toBe(false)
    expect(
      isInternalReferrer('site.com.br', 'chat.site.com.br', '.site.com.br')
    ).toBe(true)
    expect(
      isInternalReferrer('outro.com.br', 'site.com.br', '.site.com.br')
    ).toBe(false)
  })

  it('domínios nossos são internos (A9)', () => {
    expect(isInternalReferrer('utua.com.br', 'site.es')).toBe(true)
    expect(isInternalReferrer('chat.utua.africa', 'site.es')).toBe(true)
    expect(isInternalReferrer('quiz.emufind.com', 'site.es')).toBe(true)
    expect(isInternalReferrer('notutua.com', 'site.es')).toBe(false)
  })
})

describe('registrableDomain', () => {
  it('pega dois rótulos, ou três sob TLD de país com segundo nível comum', () => {
    expect(registrableDomain('l.facebook.com')).toBe('facebook.com')
    expect(registrableDomain('www.google.com.br')).toBe('google.com.br')
    expect(registrableDomain('a.b.co.uk')).toBe('b.co.uk')
    expect(registrableDomain('chat.utua.es')).toBe('utua.es')
  })
})
