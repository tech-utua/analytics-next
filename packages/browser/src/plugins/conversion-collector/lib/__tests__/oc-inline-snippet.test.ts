import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OC_RAW_SESSION_KEY, captureOcFromLocation } from '../oc-capture'
import { OC_INLINE_SNIPPET } from '../oc-inline-snippet'

const vectors = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'oc-token-vectors.json'), 'utf8')
) as { valid: { token: string; expected: unknown }[] }

const campaign = vectors.valid[0]!

function runSnippet(): void {
  // eslint-disable-next-line no-new-func
  new Function(OC_INLINE_SNIPPET)()
}

beforeEach(() => {
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('snippet inline do oc', () => {
  it('tira o oc sem mexer na codificação dos outros params', () => {
    window.history.replaceState(
      { spa: 1 },
      '',
      `/lp?utm_campaign=Natal%20FR&oc=${campaign.token}&fbclid=IwAR0AbC#form`
    )
    runSnippet()
    expect(window.location.search).toBe(
      '?utm_campaign=Natal%20FR&fbclid=IwAR0AbC'
    )
    expect(window.location.hash).toBe('#form')
    expect(window.history.state).toEqual({ spa: 1 })
    expect(window.sessionStorage.getItem(OC_RAW_SESSION_KEY)).toBe(
      campaign.token
    )
  })

  it('o SDK lê o que o snippet guardou', () => {
    window.history.replaceState(null, '', `/lp?oc=${campaign.token}`)
    runSnippet()
    expect(window.location.search).toBe('')
    expect(captureOcFromLocation()).toEqual(campaign.expected)
  })

  it('não faz nada sem oc', () => {
    window.history.replaceState(null, '', '/lp?doc=1&x=2')
    runSnippet()
    expect(window.location.search).toBe('?doc=1&x=2')
    expect(window.sessionStorage.getItem(OC_RAW_SESSION_KEY)).toBeNull()
  })

  it('não lança se o sessionStorage falhar', () => {
    const spy = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('quota')
      })
    window.history.replaceState(null, '', `/lp?oc=${campaign.token}`)
    expect(runSnippet).not.toThrow()
    expect(window.location.search).toBe('')
    spy.mockRestore()
  })
})
