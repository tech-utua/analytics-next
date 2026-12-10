import { PluginType } from '@segment/analytics-core'
import { Context } from '../../../core/context'
import { Plugin } from '../../../core/plugin'
import { getOrCaptureSessionQueryParams } from '../lib/query-params'

/**
 * `context.campaign` key → query keys captured on landing (first match wins).
 * UTM keys follow the env-enrichment `utm()` naming (`utm_campaign` → `name`).
 */
const CASE_RESTORE_KEYS: ReadonlyArray<
  readonly [campaignKey: string, landingKeys: readonly string[]]
> = [
  ['source', ['utm_source']],
  ['medium', ['utm_medium']],
  ['name', ['utm_campaign']],
  ['content', ['utm_content']],
  ['term', ['utm_term']],
  ['gclid', ['gclid']],
  ['fbclid', ['fbclid']],
  ['ttclid', ['ttclid', 'tt_clid']],
  ['msclkid', ['msclkid']],
  ['twclid', ['twclid']],
]

/**
 * Some sites (utua.com.br theme) lowercase the query params they forward on
 * internal links, so the current URL carries `fbclid=iwar…` while the landing
 * page had `fbclid=IwAR…`. When the current value equals the landing one
 * ignoring case, put back the landing value. A different value is a new click
 * and is kept. Returns the same object when nothing changes.
 */
export function restoreCampaignCase(
  campaign: Record<string, unknown>,
  landingQuery: Record<string, string>
): Record<string, unknown> {
  let restored: Record<string, unknown> | undefined

  for (const [campaignKey, landingKeys] of CASE_RESTORE_KEYS) {
    const current = campaign[campaignKey]
    if (typeof current !== 'string' || current === '') {
      continue
    }
    const landing = landingKeys
      .map((key) => landingQuery[key])
      .find((value) => typeof value === 'string' && value !== '')
    if (
      landing !== undefined &&
      landing !== current &&
      landing.toLowerCase() === current.toLowerCase()
    ) {
      restored ??= { ...campaign }
      restored[campaignKey] = landing
    }
  }

  return restored ?? campaign
}

export function attributionCaseRestore(): Plugin {
  const enrich = (ctx: Context): Context => {
    const evtCtx = ctx.event.context ?? {}
    const campaign = evtCtx.campaign as Record<string, unknown> | undefined
    if (!campaign || typeof campaign !== 'object') {
      return ctx
    }
    const restored = restoreCampaignCase(
      campaign,
      getOrCaptureSessionQueryParams()
    )
    if (restored !== campaign) {
      ctx.updateEvent('context', { ...evtCtx, campaign: restored })
    }
    return ctx
  }

  return {
    name: 'attribution-case-restore',
    type: 'before' as PluginType,
    version: '0.1.0',
    isLoaded: () => true,
    load: () => Promise.resolve(),
    track: enrich,
    identify: enrich,
    page: enrich,
    screen: enrich,
    alias: enrich,
    group: enrich,
  }
}
