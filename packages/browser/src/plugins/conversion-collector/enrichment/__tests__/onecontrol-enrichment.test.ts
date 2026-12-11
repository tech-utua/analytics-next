import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '../../../../core/context'
import { onecontrolEnrichment } from '../onecontrol-enrichment'

const vectors = JSON.parse(
  readFileSync(
    join(
      __dirname,
      '..',
      '..',
      'lib',
      '__tests__',
      'fixtures',
      'oc-token-vectors.json'
    ),
    'utf8'
  )
) as { valid: { token: string; expected: unknown }[] }

const campaign = vectors.valid[0]!

beforeEach(() => {
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

function run(
  context: Record<string, unknown>,
  properties?: Record<string, unknown>
) {
  const plugin = onecontrolEnrichment()
  const ctx = new Context({
    type: 'page',
    context: context as Context['event']['context'],
    ...(properties ? { properties } : {}),
  })
  return (plugin.page?.(ctx) as Context).event
}

describe('onecontrolEnrichment', () => {
  it('tira o oc da URL quando é criado, antes do primeiro evento', () => {
    window.history.replaceState(
      null,
      '',
      `/lp?utm_source=onecontrol&oc=${campaign.token}`
    )
    onecontrolEnrichment()
    expect(window.location.search).toBe('?utm_source=onecontrol')
  })

  it('põe os metadados em context.onecontrol', () => {
    window.history.replaceState(null, '', `/lp?oc=${campaign.token}`)
    const event = run({ page: { path: '/lp', search: '' } })
    expect(event.context?.onecontrol).toEqual(campaign.expected)
  })

  it('não mexe em nada quando não há oc', () => {
    const context = {
      page: { path: '/lp', search: '?x=1', url: 'https://utua.fr/lp?x=1' },
    }
    const event = run(context, { a: 1 })
    expect(event.context).toEqual(context)
    expect(event.context?.onecontrol).toBeUndefined()
    expect(event.properties).toEqual({ a: 1 })
  })

  it('limpa o oc de URLs que o evento já tinha copiado', () => {
    const event = run(
      {
        page: {
          url: `https://utua.fr/lp?x=1&oc=${campaign.token}`,
          search: `?x=1&oc=${campaign.token}`,
          referrer: 'https://track.onecontrol.io/c/abc',
        },
      },
      {
        url: `https://utua.fr/lp?oc=${campaign.token}`,
        query_params: { x: '1', oc: campaign.token },
      }
    )
    expect(event.context?.page).toEqual({
      url: 'https://utua.fr/lp?x=1',
      search: '?x=1',
      referrer: 'https://track.onecontrol.io/c/abc',
    })
    expect(event.properties).toEqual({
      url: 'https://utua.fr/lp',
      query_params: { x: '1' },
    })
    expect(JSON.stringify(event)).not.toContain(campaign.token)
  })

  it('não põe nada em traits nem em userId', () => {
    window.history.replaceState(null, '', `/lp?oc=${campaign.token}`)
    const plugin = onecontrolEnrichment()
    const ctx = new Context({
      type: 'identify',
      userId: 'bg-1',
      traits: { email: 'a@b.c' },
    })
    const event = (plugin.identify?.(ctx) as Context).event
    expect(event.userId).toBe('bg-1')
    expect(event.traits).toEqual({ email: 'a@b.c' })
  })
})
