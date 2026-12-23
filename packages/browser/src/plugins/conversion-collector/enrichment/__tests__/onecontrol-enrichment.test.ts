import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '../../../../core/context'
import type { Analytics } from '../../../../core/analytics'
import { onecontrolEnrichment } from '../onecontrol-enrichment'
import {
  OC_SESSION_KEY,
  captureOcFromLocation,
  resetFreshOcMemory,
} from '../../lib/oc-capture'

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
) as {
  valid: { name: string; token: string; expected: Record<string, unknown> }[]
}

const campaign = vectors.valid[0]!
const UID = campaign.expected.uId as string
const withoutUid = vectors.valid.find((v) => v.expected.uId === undefined)!

beforeEach(() => {
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/')
  resetFreshOcMemory()
})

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
    anonymousId: jest.fn(() => stored.anon),
    traits: jest.fn(() => ({})),
  }
  return { analytics: { user: () => user } as unknown as Analytics, user }
}

async function loaded(
  stored: { id: string | null; anon: string | null } = { id: null, anon: 'a1' }
) {
  const plugin = onecontrolEnrichment()
  const fake = fakeAnalytics(stored)
  await plugin.load(new Context({ type: 'page' }), fake.analytics)
  return { plugin, stored, ...fake }
}

function pageEvent(plugin: ReturnType<typeof onecontrolEnrichment>) {
  return (plugin.page?.(new Context({ type: 'page', context: {} })) as Context)
    .event
}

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

  it('não põe nada em traits e não troca o userId explícito do evento', () => {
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

  describe('uId como user_id', () => {
    it('adota o uId de um clique novo na carga, sem trocar o anônimo', async () => {
      window.history.replaceState(null, '', `/lp?oc=${campaign.token}`)
      const { stored, user } = await loaded()
      expect(stored).toEqual({ id: UID, anon: 'a1' })
      expect(user.traits).not.toHaveBeenCalled()
    })

    it('adota mesmo quando o browser-entry já tirou o oc da URL', async () => {
      window.history.replaceState(null, '', `/lp?oc=${campaign.token}`)
      captureOcFromLocation()
      expect(window.location.search).toBe('')
      const { stored } = await loaded()
      expect(stored.id).toBe(UID)
    })

    it('completa o userId de evento montado antes da adoção', async () => {
      window.history.replaceState(null, '', `/lp?oc=${campaign.token}`)
      const { plugin } = await loaded()
      expect(pageEvent(plugin).userId).toBe(UID)
    })

    it('com outra pessoa no navegador, tira os traits e troca o id', async () => {
      window.history.replaceState(null, '', `/lp?oc=${campaign.token}`)
      const { stored, user } = await loaded({ id: 'outra', anon: 'a1' })
      expect(user.traits).toHaveBeenCalledWith(null)
      expect(stored).toEqual({ id: UID, anon: null })
    })

    it('com o mesmo id já gravado, não mexe em nada', async () => {
      window.history.replaceState(null, '', `/lp?oc=${campaign.token}`)
      const { stored, user } = await loaded({ id: UID, anon: 'a1' })
      expect(stored).toEqual({ id: UID, anon: 'a1' })
      expect(user.traits).not.toHaveBeenCalled()
      expect(user.id).not.toHaveBeenCalledWith(UID)
    })

    it('metadados só da sessão (página seguinte) não mudam a identidade', async () => {
      window.sessionStorage.setItem(
        OC_SESSION_KEY,
        JSON.stringify(campaign.expected)
      )
      const { plugin, stored } = await loaded({ id: 'bg-1', anon: 'a1' })
      expect(stored.id).toBe('bg-1')
      const event = pageEvent(plugin)
      expect(event.userId).toBeUndefined()
      expect(event.context?.onecontrol).toEqual(campaign.expected)
    })

    it('identify da página depois da adoção vence', async () => {
      window.history.replaceState(null, '', `/lp?oc=${campaign.token}`)
      const { plugin, stored } = await loaded()
      stored.id = 'bg-2'
      expect(pageEvent(plugin).userId).toBeUndefined()
    })

    it('oc sem uId válido não mexe na identidade', async () => {
      window.history.replaceState(null, '', `/lp?oc=${withoutUid.token}`)
      const { stored, user } = await loaded()
      expect(stored.id).toBeNull()
      expect(user.id).not.toHaveBeenCalledWith(expect.any(String))
    })

    it('oc que chega depois da carga (SPA) é adotado no evento', async () => {
      const { plugin, stored } = await loaded()
      expect(stored.id).toBeNull()
      window.history.replaceState(null, '', `/p2?oc=${campaign.token}`)
      expect(pageEvent(plugin).userId).toBe(UID)
      expect(stored.id).toBe(UID)
    })
  })
})
