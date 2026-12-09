import { Context } from '../../../../core/context'
import { QUERY_PARAMS_SESSION_KEY } from '../../lib/query-params'
import {
  attributionCaseRestore,
  restoreCampaignCase,
} from '../attribution-case-restore'

function enrichCampaign(
  campaign: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  const plugin = attributionCaseRestore()
  // Campaign is typed with the Segment UTM fields only; click ids are extra keys.
  const context = {
    page: { search: '' },
    ...(campaign ? { campaign } : {}),
  } as Context['event']['context']
  const ctx = new Context({ type: 'page', context })

  const enriched = plugin.page?.(ctx) as Context
  return enriched.event.context?.campaign as Record<string, unknown> | undefined
}

describe('restoreCampaignCase', () => {
  it('restores the landing case of click ids lowercased by the site', () => {
    expect(
      restoreCampaignCase(
        { fbclid: 'iwar0abc_def', gclid: 'cj0kcqia' },
        { fbclid: 'IwAR0AbC_dEf', gclid: 'Cj0KCQiA' }
      )
    ).toEqual({ fbclid: 'IwAR0AbC_dEf', gclid: 'Cj0KCQiA' })
  })

  it('restores the landing case of utm values', () => {
    expect(
      restoreCampaignCase(
        { source: 'facebook', medium: 'cpc', name: 'cartao-en', term: 'x' },
        {
          utm_source: 'Facebook',
          utm_medium: 'cpc',
          utm_campaign: 'Cartao-EN',
          utm_term: 'X',
        }
      )
    ).toEqual({
      source: 'Facebook',
      medium: 'cpc',
      name: 'Cartao-EN',
      term: 'X',
    })
  })

  it('keeps a new click whose value differs from the landing one', () => {
    expect(restoreCampaignCase({ gclid: 'bbb' }, { gclid: 'AAA' })).toEqual({
      gclid: 'bbb',
    })
  })

  it('restores ttclid from the tt_clid alias captured on landing', () => {
    expect(
      restoreCampaignCase({ ttclid: 'tt_abc' }, { tt_clid: 'TT_AbC' })
    ).toEqual({ ttclid: 'TT_AbC' })
  })

  it('returns the same object when nothing changes', () => {
    const campaign = { gclid: 'Cj0KCQiA', source: 'google' }
    expect(restoreCampaignCase(campaign, { gclid: 'Cj0KCQiA' })).toBe(campaign)
    expect(restoreCampaignCase(campaign, {})).toBe(campaign)
  })

  it('ignores non-string values', () => {
    const campaign = { gclid: 123 as unknown }
    expect(restoreCampaignCase(campaign, { gclid: '123' })).toBe(campaign)
  })
})

describe('attributionCaseRestore', () => {
  afterEach(() => {
    window.sessionStorage.clear()
  })

  it('restores context.campaign from the landing query kept in sessionStorage', () => {
    window.sessionStorage.setItem(
      QUERY_PARAMS_SESSION_KEY,
      JSON.stringify({ fbclid: 'IwAR0AbC', utm_source: 'Facebook' })
    )

    expect(
      enrichCampaign({ fbclid: 'iwar0abc', source: 'facebook' })
    ).toMatchObject({ fbclid: 'IwAR0AbC', source: 'Facebook' })
  })

  it('leaves events without campaign untouched', () => {
    window.sessionStorage.setItem(
      QUERY_PARAMS_SESSION_KEY,
      JSON.stringify({ fbclid: 'IwAR0AbC' })
    )

    expect(enrichCampaign(undefined)).toBeUndefined()
  })
})
