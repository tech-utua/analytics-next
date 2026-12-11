import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CP_MAX_LENGTH,
  CP_PARAM,
  CpToken,
  decodeCpToken,
  encodeCpToken,
} from '../cp-token'

interface Vectors {
  valid: { name: string; payload: CpToken; token: string }[]
  decodeOnly: { name: string; token: string; expected: CpToken }[]
  invalid: { name: string; token: string }[]
}

const vectors = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'cp-token-vectors.json'), 'utf8')
) as Vectors

describe('encodeCpToken', () => {
  it.each(vectors.valid.map((v) => [v.name, v] as const))(
    'bate com o vetor: %s',
    (_name, v) => {
      expect(encodeCpToken(v.payload)).toBe(v.token)
    }
  )

  it('não usa caracteres que precisam de escape na URL', () => {
    for (const v of vectors.valid) {
      expect(encodeCpToken(v.payload)).toMatch(/^[A-Za-z0-9_-]+$/)
    }
  })

  it('escreve na ordem canônica mesmo com o objeto em outra ordem', () => {
    const token = encodeCpToken({
      o: 'utua.com.br',
      ts: 1765209600,
      sid: '9c1b7e42-5d3a-4f86-a2e1-6b8d4c0f7a19',
      aid: '3f8e2b1c-7a4d-4e9f-b6c2-1d5a8e7f9b30',
      t: 'r',
      v: 1,
    })
    expect(token).toBe(vectors.valid[0]!.token)
  })
})

describe('encodeCpToken recusa o que o decode descartaria', () => {
  const redirect: CpToken = {
    v: 1,
    t: 'r',
    aid: '3f8e2b1c-7a4d-4e9f-b6c2-1d5a8e7f9b30',
    sid: '9c1b7e42-5d3a-4f86-a2e1-6b8d4c0f7a19',
    ts: 1765209600,
    o: 'utua.com.br',
  }

  it.each([
    ['uid vazio', { ...redirect, uid: '' }],
    ['uid "null"', { ...redirect, uid: 'null' }],
    ['ts em milissegundos', { ...redirect, ts: 1765209600000 }],
    ['aid acima do teto', { ...redirect, aid: 'a'.repeat(129) }],
    ['sid que não é UUID v4', { ...redirect, sid: 'abc' }],
    ['meta que estoura o teto', { ...redirect, meta: { x: 'a'.repeat(1024) } }],
  ] as const)('%s → null', (_name, token) => {
    expect(encodeCpToken(token as CpToken)).toBeNull()
  })

  it('todo token que sai do encode é lido pelo decode', () => {
    for (const v of vectors.valid) {
      const token = encodeCpToken(v.payload)
      expect(token).not.toBeNull()
      expect(decodeCpToken(token)).toEqual(v.payload)
    }
  })
})

describe('decodeCpToken', () => {
  it.each(vectors.valid.map((v) => [v.name, v] as const))(
    'lê o vetor: %s',
    (_name, v) => {
      expect(decodeCpToken(v.token)).toEqual(v.payload)
    }
  )

  it.each(vectors.decodeOnly.map((v) => [v.name, v] as const))(
    'aceita: %s',
    (_name, v) => {
      expect(decodeCpToken(v.token)).toEqual(v.expected)
    }
  )

  it.each(vectors.invalid.map((v) => [v.name, v] as const))(
    'ignora token ilegível: %s',
    (_name, v) => {
      expect(decodeCpToken(v.token)).toBeNull()
    }
  )

  it('ignora ausência de token sem lançar', () => {
    expect(decodeCpToken(null)).toBeNull()
    expect(decodeCpToken(undefined)).toBeNull()
  })

  it('lê o valor depois de passar por URLSearchParams', () => {
    const v = vectors.valid[2]!
    const url = new URL('https://utua.com.br/artigo')
    url.searchParams.set(CP_PARAM, v.token)
    const read = new URL(url.href).searchParams.get(CP_PARAM)
    expect(decodeCpToken(read)).toEqual(v.payload)
  })
})

describe('tamanho do link com _cp', () => {
  // URLs de página em prd (conversion.session_events, medido em 08/12/2026):
  // p99,9 = 584; sem o parâmetro `bg`, p99,999 = 1106. A maior (1763, em
  // utua.com) é landing de Google Ads com `bg` de 1311 caracteres, que aparece
  // em ~689 de 38 milhões de eventos por dia. Mesma forma da maior, com os
  // valores trocados por preenchimento (sem PII).
  const fill = (n: number) => 'a'.repeat(n)
  const LONGEST_PARAMS: [string, number][] = [
    ['utm_source', 6],
    ['utm_medium', 3],
    ['utm_campaign', 11],
    ['utm_content', 12],
    ['utm_term', 12],
    ['placement', 18],
    ['adposition', 0],
    ['kw', 84],
    ['tid', 15],
    ['nw', 1],
    ['li', 0],
    ['lng', 25],
    ['lg', 7],
    ['gbraid', 34],
    ['gad_source', 1],
    ['gad_campaignid', 11],
    ['nx', 3],
    ['ny', 3],
    ['bg', 1311],
  ]
  const longestUrl =
    'https://utua.com/' +
    fill(31) +
    '?' +
    LONGEST_PARAMS.map(([k, n]) => `${k}=${fill(n)}`).join('&')
  const p999Url = 'https://utua.com.br/' + fill(564)
  const p99999Url = 'https://utua.com.br/' + fill(1086)

  // Maiores valores vistos em prd: user_id 73, hostname 48. O meta do e-mail
  // é livre; aqui vai um exemplo com ids do disparo.
  const worstRedirect: CpToken = {
    v: 1,
    t: 'r',
    aid: '3f8e2b1c-7a4d-4e9f-b6c2-1d5a8e7f9b30',
    uid: fill(73),
    sid: '9c1b7e42-5d3a-4f86-a2e1-6b8d4c0f7a19',
    ts: 1765209600,
    o: fill(48),
  }
  const worstEmail: CpToken = {
    v: 1,
    t: 'e',
    uid: fill(73),
    ts: 1765180800,
    o: 'onecontrol',
    meta: {
      mid: fill(36),
      send_id: fill(36),
      campaign_id: fill(12),
      schedule_id: fill(12),
      link: '99',
    },
  }

  const withCp = (base: string, token: CpToken) => {
    const url = new URL(base)
    url.searchParams.set(CP_PARAM, encodeCpToken(token)!)
    return url.href
  }

  it('reconstrói a maior URL de prd com 1763 caracteres', () => {
    expect(longestUrl).toHaveLength(1763)
  })

  it('pior _cp de cada tipo cabe no teto de leitura', () => {
    expect(encodeCpToken(worstRedirect)!.length).toBeLessThan(CP_MAX_LENGTH)
    expect(encodeCpToken(worstEmail)!.length).toBeLessThan(CP_MAX_LENGTH)
  })

  it('reconstrói as URLs de referência no tamanho medido', () => {
    expect(p999Url).toHaveLength(584)
    expect(p99999Url).toHaveLength(1106)
  })

  it.each([
    ['p99,9', 'redirect', worstRedirect],
    ['p99,9', 'email', worstEmail],
    ['p99,999 sem bg', 'redirect', worstRedirect],
    ['p99,999 sem bg', 'email', worstEmail],
  ] as const)(
    'URL %s de prd + pior _cp %s fica abaixo de 2048',
    (ref, _t, tk) => {
      const base = ref === 'p99,9' ? p999Url : p99999Url
      expect(withCp(base, tk).length).toBeLessThan(2048)
    }
  )

  // Estouro conhecido e aceito (08/12): a maior URL, com `bg`, não comporta o
  // _cp. Quem decora o link (AU-794) não decora quando passaria de 2048.
  it.each([
    ['redirect', worstRedirect],
    ['email', worstEmail],
  ] as const)(
    'maior URL de prd (com bg) + pior _cp %s passa de 2048',
    (_t, tk) => {
      expect(withCp(longestUrl, tk).length).toBeGreaterThan(2048)
    }
  )
})
