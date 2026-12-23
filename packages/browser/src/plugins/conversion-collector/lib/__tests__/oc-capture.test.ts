import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  OC_RAW_SESSION_KEY,
  OC_SESSION_KEY,
  captureOcFromLocation,
  getStoredOcMetadata,
  resetFreshOcMemory,
  stripOcFromUrl,
  takeFreshOcMetadata,
} from '../oc-capture'
import {
  QUERY_PARAMS_SESSION_KEY,
  getOrCaptureSessionQueryParams,
} from '../query-params'

const vectors = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'oc-token-vectors.json'), 'utf8')
) as { valid: { token: string; expected: unknown }[] }

const campaign = vectors.valid[0]!
const journey = vectors.valid[1]!

function goTo(pathAndQuery: string, state: unknown = null): void {
  window.history.replaceState(state, '', pathAndQuery)
}

beforeEach(() => {
  window.sessionStorage.clear()
  goTo('/')
  resetFreshOcMemory()
})

describe('stripOcFromUrl', () => {
  it.each([
    [
      'https://utua.fr/p?utm_source=onecontrol&oc=abc#topo',
      'https://utua.fr/p?utm_source=onecontrol#topo',
    ],
    ['https://utua.fr/p?oc=abc&x=1', 'https://utua.fr/p?x=1'],
    ['https://utua.fr/p?oc=abc', 'https://utua.fr/p'],
    ['?oc=abc', ''],
    ['?doc=1&oc=abc&foc=2', '?doc=1&foc=2'],
    ['https://utua.fr/p?x=1', 'https://utua.fr/p?x=1'],
    ['https://utua.fr/p#oc=abc', 'https://utua.fr/p#oc=abc'],
  ])('%s → %s', (input, expected) => {
    expect(stripOcFromUrl(input)).toBe(expected)
  })
})

describe('captureOcFromLocation', () => {
  it('tira o oc da URL, mantém o resto e guarda os metadados', () => {
    goTo(`/pagina?utm_source=onecontrol&oc=${campaign.token}#form`, { spa: 1 })

    expect(captureOcFromLocation()).toEqual(campaign.expected)
    expect(window.location.search).toBe('?utm_source=onecontrol')
    expect(window.location.hash).toBe('#form')
    expect(window.history.state).toEqual({ spa: 1 })
    expect(getStoredOcMetadata()).toEqual(campaign.expected)
  })

  it('continua devolvendo os metadados nas páginas seguintes da sessão', () => {
    goTo(`/a?oc=${campaign.token}`)
    captureOcFromLocation()
    goTo('/b')
    expect(captureOcFromLocation()).toEqual(campaign.expected)
  })

  it('um oc novo substitui o anterior', () => {
    goTo(`/a?oc=${campaign.token}`)
    captureOcFromLocation()
    goTo(`/b?oc=${journey.token}`)
    expect(captureOcFromLocation()).toEqual(journey.expected)
  })

  it('oc ilegível sai da URL e não apaga o que já estava guardado', () => {
    goTo(`/a?oc=${campaign.token}`)
    captureOcFromLocation()
    goTo('/b?oc=lixo&x=1')
    expect(captureOcFromLocation()).toEqual(campaign.expected)
    expect(window.location.search).toBe('?x=1')
  })

  it('lê o oc que o snippet inline guardou e apaga o valor cru', () => {
    window.sessionStorage.setItem(OC_RAW_SESSION_KEY, campaign.token)
    expect(captureOcFromLocation()).toEqual(campaign.expected)
    expect(window.sessionStorage.getItem(OC_RAW_SESSION_KEY)).toBeNull()
    expect(window.sessionStorage.getItem(OC_SESSION_KEY)).not.toBeNull()
  })

  it('sem oc em lugar nenhum devolve null', () => {
    goTo('/a?x=1')
    expect(captureOcFromLocation()).toBeNull()
    expect(window.location.search).toBe('?x=1')
  })
})

describe('query_params da sessão', () => {
  it('não guarda o oc em query_params', () => {
    goTo(`/a?utm_source=onecontrol&oc=${campaign.token}`)
    window.sessionStorage.removeItem(QUERY_PARAMS_SESSION_KEY)
    expect(getOrCaptureSessionQueryParams()).toEqual({
      utm_source: 'onecontrol',
    })
  })
})

describe('takeFreshOcMetadata', () => {
  it('devolve uma vez o oc lido da URL nesta página', () => {
    goTo(`/lp?oc=${campaign.token}`)
    captureOcFromLocation()
    captureOcFromLocation()
    expect(takeFreshOcMetadata()).toEqual(campaign.expected)
    expect(takeFreshOcMetadata()).toBeNull()
  })

  it('vale para o oc guardado pelo snippet inline', () => {
    window.sessionStorage.setItem(OC_RAW_SESSION_KEY, campaign.token)
    captureOcFromLocation()
    expect(takeFreshOcMetadata()).toEqual(campaign.expected)
  })

  it('metadados só da sessão não contam como clique novo', () => {
    window.sessionStorage.setItem(
      OC_SESSION_KEY,
      JSON.stringify(campaign.expected)
    )
    expect(captureOcFromLocation()).toEqual(campaign.expected)
    expect(takeFreshOcMetadata()).toBeNull()
  })

  it('oc ilegível não conta como clique novo', () => {
    goTo('/lp?oc=lixo')
    captureOcFromLocation()
    expect(takeFreshOcMetadata()).toBeNull()
  })
})
