import { cookieDomainForHost, registrableDomain } from '../registrable-domain'

describe('registrableDomain', () => {
  it.each([
    ['utua.com.br', 'utua.com.br'],
    ['chat.utua.com.br', 'utua.com.br'],
    ['www.utua.com.ph', 'utua.com.ph'],
    ['quiz.utua.com.uy', 'utua.com.uy'],
    ['utua.co', 'utua.co'],
    ['www.utua.co', 'utua.co'],
    ['assets.utua.fr', 'utua.fr'],
    ['shop.example.co.uk', 'example.co.uk'],
    ['ravenfind.com', 'ravenfind.com'],
    ['tpc.googlesyndication.com', 'googlesyndication.com'],
    ['UTUA.COM.BR.', 'utua.com.br'],
  ])('%s → %s', (host, expected) => {
    expect(registrableDomain(host)).toBe(expected)
  })

  it.each(['localhost', '127.0.0.1', '[::1]', '', '   '])(
    'sem domínio para %p',
    (host) => {
      expect(registrableDomain(host)).toBeUndefined()
    }
  )
})

describe('cookieDomainForHost', () => {
  it('prefixa com ponto para valer nos subdomínios', () => {
    expect(cookieDomainForHost('chat.utua.com.br')).toBe('.utua.com.br')
  })

  it('não define domain em localhost', () => {
    expect(cookieDomainForHost('localhost')).toBeUndefined()
  })
})
