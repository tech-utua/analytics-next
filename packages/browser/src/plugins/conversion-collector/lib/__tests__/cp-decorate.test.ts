import {
  CP_MAX_URL_LENGTH,
  CpDecorateState,
  decorateUrlWithCp,
  stripCpFromUrl,
} from '../cp-decorate'
import { CP_MAX_LENGTH, decodeCpToken } from '../cp-token'

const SID = '3f1c2a4e-9b7d-4c1e-8a2b-5d6e7f8a9b0c'
const AID = '7a0e5f1b-2c3d-4e5f-9a6b-1c2d3e4f5a6b'
const UID = 'a'.repeat(64)

const state: CpDecorateState = {
  aid: AID,
  uid: UID,
  sid: SID,
  ts: 1765900000,
  o: 'quiz.utua.biz',
}

function cpOf(url: string): string | null {
  const query = url.split('#')[0]!.split('?')[1] ?? ''
  return new URLSearchParams(query).get('_cp')
}

describe('stripCpFromUrl', () => {
  it.each([
    ['https://utua.fr/p?_cp=abc&x=1', 'https://utua.fr/p?x=1'],
    ['https://utua.fr/p?x=1&_cp=abc#topo', 'https://utua.fr/p?x=1#topo'],
    ['https://utua.fr/p?_cp=a&_cp=b', 'https://utua.fr/p'],
    ['/p?a_cp=1&_cp=x', '/p?a_cp=1'],
    ['https://utua.fr/p#_cp=abc', 'https://utua.fr/p#_cp=abc'],
    ['https://utua.fr/p', 'https://utua.fr/p'],
  ])('%s → %s', (input, expected) => {
    expect(stripCpFromUrl(input)).toBe(expected)
  })
})

describe('decorateUrlWithCp', () => {
  it('põe um _cp redirect com o estado atual', () => {
    const result = decorateUrlWithCp(
      'https://utua.fr/p1?utm_source=quiz',
      state
    )

    expect(result.decorated).toBe(true)
    expect(result.reason).toBeUndefined()
    expect(result.url).toBe(
      `https://utua.fr/p1?utm_source=quiz&_cp=${result.cp}`
    )
    expect(result.length).toBe(result.url.length)
    expect(decodeCpToken(result.cp)).toEqual({
      v: 1,
      t: 'r',
      aid: AID,
      uid: UID,
      sid: SID,
      ts: state.ts,
      o: 'quiz.utua.biz',
    })
  })

  it('mantém o # no fim e aceita URL sem query', () => {
    const result = decorateUrlWithCp('https://utua.fr/p1#form', state)
    expect(result.url).toBe(`https://utua.fr/p1?_cp=${result.cp}#form`)
  })

  it('aceita URL relativa e //host', () => {
    expect(decorateUrlWithCp('/p1?x=1', state).url).toMatch(/^\/p1\?x=1&_cp=/)
    expect(decorateUrlWithCp('//utua.fr/p1', state).url).toMatch(
      /^\/\/utua\.fr\/p1\?_cp=/
    )
  })

  it('não duplica separador quando a query termina em ? ou &', () => {
    expect(decorateUrlWithCp('/p1?', state).url).toMatch(/^\/p1\?_cp=/)
    expect(decorateUrlWithCp('/p1?x=1&', state).url).toMatch(/^\/p1\?x=1&_cp=/)
  })

  it('troca o _cp antigo pelo novo (um só _cp na URL)', () => {
    const old = decorateUrlWithCp('https://utua.fr/p1', { ...state, ts: 1 })
    const result = decorateUrlWithCp(`${old.url}&x=1&_cp=outro`, state)

    expect(result.decorated).toBe(true)
    expect(result.url.match(/_cp=/g)).toHaveLength(1)
    expect(decodeCpToken(cpOf(result.url))?.ts).toBe(state.ts)
    expect(result.url).toContain('x=1')
  })

  it('sem uid, o token sai sem uid', () => {
    const result = decorateUrlWithCp('https://utua.fr/p1', {
      ...state,
      uid: null,
    })
    expect(decodeCpToken(result.cp)).not.toHaveProperty('uid')
  })

  it('uid fora do formato não derruba aid e sid', () => {
    const result = decorateUrlWithCp('https://utua.fr/p1', {
      ...state,
      uid: 'null',
    })
    expect(result.decorated).toBe(true)
    const token = decodeCpToken(result.cp)
    expect(token).toMatchObject({ aid: AID, sid: SID })
    expect(token).not.toHaveProperty('uid')
  })

  it('leva o meta quando informado', () => {
    const result = decorateUrlWithCp('https://utua.fr/p1', {
      ...state,
      meta: { quiz: 'q1' },
    })
    expect(decodeCpToken(result.cp)).toMatchObject({ meta: { quiz: 'q1' } })
  })

  it.each([
    ['sem sessão', { sid: undefined }],
    ['sid fora de UUID v4', { sid: 'abc' }],
    ['sem aid', { aid: undefined }],
  ])('%s: não decora e tira o _cp antigo', (_name, patch) => {
    const result = decorateUrlWithCp('https://utua.fr/p1?_cp=velho&x=1', {
      ...state,
      ...patch,
    } as CpDecorateState)

    expect(result.decorated).toBe(false)
    expect(result.url).toBe('https://utua.fr/p1?x=1')
    expect(result.cp).toBeUndefined()
    // sid inválido só aparece no encode
    expect(['no_session', 'encode_failed']).toContain(result.reason)
  })

  it('sem sid devolve no_session', () => {
    expect(
      decorateUrlWithCp('https://utua.fr/p1', { ...state, sid: undefined })
        .reason
    ).toBe('no_session')
  })

  it('meta que estoura o teto do token devolve encode_failed', () => {
    const result = decorateUrlWithCp('https://utua.fr/p1', {
      ...state,
      meta: { big: 'x'.repeat(CP_MAX_LENGTH) },
    })
    expect(result).toMatchObject({ decorated: false, reason: 'encode_failed' })
  })

  it.each([
    'javascript:alert(1)',
    ' javascript:alert(1)',
    'java\nscript:alert(1)',
    'JAVA\tSCRIPT:alert(1)',
    'mailto:a@b.c',
    'https://[',
    '',
    '   ',
  ])('URL não navegável (%s) devolve invalid_url', (url) => {
    expect(decorateUrlWithCp(url, state)).toMatchObject({
      decorated: false,
      reason: 'invalid_url',
      url,
    })
  })

  describe('regra dos 2048', () => {
    const tokenLength = decorateUrlWithCp('https://u.fr/', state).cp!.length
    const suffix = '&_cp='.length + tokenLength

    function urlOfDecoratedLength(total: number): string {
      const base = 'https://utua.fr/p?x='
      return base + 'a'.repeat(total - suffix - base.length)
    }

    it('decora em exatamente 2048', () => {
      const result = decorateUrlWithCp(
        urlOfDecoratedLength(CP_MAX_URL_LENGTH),
        state
      )
      expect(result.decorated).toBe(true)
      expect(result.length).toBe(CP_MAX_URL_LENGTH)
    })

    it('não decora em 2049 e devolve a URL sem _cp', () => {
      const url = urlOfDecoratedLength(CP_MAX_URL_LENGTH + 1)
      const result = decorateUrlWithCp(url, state)
      expect(result).toEqual({
        url,
        decorated: false,
        reason: 'url_too_long',
        length: url.length,
      })
    })
  })
})
