import type { Analytics } from '../core/analytics'
import { getCurrentSessionId } from '../plugins/conversion-collector/lib/session'
import {
  decorateUrlWithCp,
  isNavigableUrl,
  stripCpFromUrl,
} from '../plugins/conversion-collector/lib/cp-decorate'
import { resolveSessionId } from '../plugins/conversion-collector/session-enrichment/resolve-session-id'
import {
  flushCollectorQueue,
  resolveCollectorBuffer,
  stopCollectorQueue,
} from './collector-runtime'
import { DEFAULT_INIT_CONFIG } from './config'
import { conversionGptSlotEventsPlugin } from './gpt-plugin'
import { lotameAnalytics } from '../plugins/lotame-analytics'
import { emitHandoffArrival } from '../plugins/conversion-collector/enrichment/handoff-enrichment'
import {
  bgidFromTraits,
  deriveUserIdFromTraits,
  withOriginMarkers,
} from './identity'
import { loadLeanConversionAnalytics } from './lean-load'
import { normalizeIdentifyCall, normalizeTrackCall } from './legacy-args'
import type {
  AnalyticsInitConfig,
  DebugInfo,
  DecorateResult,
  DecorateUrlOptions,
  NavigateOptions,
  IdentifyLegacyInput,
  IdentifyOptions,
  TrackLegacyInput,
  TrackOptions,
} from './types'
import { resolveInitConfig } from './write-key-config'
import type { BatchBuffer } from '../plugins/conversion-collector/batch-buffer'

const CONVERSION_COLLECTOR_PLUGIN = 'Conversion Collector'

/**
 * `user_id` que pode ir como `uid` no `_cp`: só BGID (D2). Gravado no
 * `identify` quando o id veio explícito ou do trait BGID; apagado quando o SDK
 * caiu no SHA-256 do e-mail. Os dois têm 64 hex, então o formato não separa.
 */
export const CP_UID_STORAGE_KEY = 'utua_cp_uid'

function readCpUid(): string | undefined {
  try {
    return window.localStorage?.getItem(CP_UID_STORAGE_KEY) ?? undefined
  } catch {
    return undefined
  }
}

function writeCpUid(uid: string | undefined): void {
  try {
    if (uid) {
      window.localStorage?.setItem(CP_UID_STORAGE_KEY, uid)
    } else {
      window.localStorage?.removeItem(CP_UID_STORAGE_KEY)
    }
  } catch {
    // storage indisponível: o _cp só sai sem uid
  }
}

function currentHref(): string | undefined {
  try {
    return window.location?.href
  } catch {
    return undefined
  }
}

export class ConversionClient {
  private config: AnalyticsInitConfig = { ...DEFAULT_INIT_CONFIG }
  private loadPromise: Promise<Analytics> | null = null
  private analytics: Analytics | null = null
  private lastError: string | undefined
  private collectorBuffer: BatchBuffer | undefined
  private bootstrapGeneration = 0

  init(
    writeKeyOrConfig: string | AnalyticsInitConfig,
    options?: Partial<AnalyticsInitConfig>
  ): void {
    this.config = resolveInitConfig(writeKeyOrConfig, options)
    this.lastError = undefined
    const previousAnalytics = this.analytics
    const previousLoadPromise = this.loadPromise
    this.analytics = null
    this.collectorBuffer = undefined
    const generation = ++this.bootstrapGeneration
    this.loadPromise = this.bootstrapWithTeardown(
      generation,
      previousAnalytics,
      previousLoadPromise
    )
  }

  private async stopAnalyticsInstance(analytics: Analytics): Promise<void> {
    await stopCollectorQueue(analytics)
    try {
      await analytics.deregister(CONVERSION_COLLECTOR_PLUGIN)
    } catch {
      // Plugin may not have finished loading.
    }
  }

  private async bootstrapWithTeardown(
    generation: number,
    previousAnalytics: Analytics | null,
    previousLoadPromise: Promise<Analytics> | null
  ): Promise<Analytics> {
    if (previousAnalytics) {
      await this.stopAnalyticsInstance(previousAnalytics)
    } else if (previousLoadPromise) {
      try {
        const previous = await previousLoadPromise
        if (previous !== this.analytics) {
          await this.stopAnalyticsInstance(previous)
        }
      } catch {
        // Previous bootstrap failed or was superseded.
      }
    }

    return this.bootstrap(generation)
  }

  private async bootstrap(generation: number): Promise<Analytics> {
    const extraPlugins = [
      ...(this.config.enableGptSlotEvents
        ? [conversionGptSlotEventsPlugin()]
        : []),
      ...(this.config.lotameClientId
        ? [
            lotameAnalytics({
              clientId: this.config.lotameClientId,
              ...this.config.lotameConfig,
            }),
          ]
        : []),
    ]

    const analytics = await loadLeanConversionAnalytics(
      this.config,
      extraPlugins
    )

    if (generation !== this.bootstrapGeneration) {
      await this.stopAnalyticsInstance(analytics)
      return analytics
    }

    analytics.on('error', (payload) => {
      const reason = payload?.reason ?? payload
      this.lastError = reason instanceof Error ? reason.message : String(reason)
      this.config.onError?.(reason)
    })

    if (this.config.debug) {
      const { mountDebugPanel } = await import('./debug')
      mountDebugPanel(() => this.getDebugInfo())
    }

    this.analytics = analytics
    this.collectorBuffer = resolveCollectorBuffer(analytics)
    // Depois dos plugins: o evento sai com a identidade adotada do `_cp`.
    void emitHandoffArrival(analytics).catch((error) =>
      this.config.onError?.(error)
    )
    return analytics
  }

  private async ready(): Promise<Analytics> {
    if (!this.loadPromise) {
      throw new Error(
        'Conversion analytics SDK is not initialized. Call init() first.'
      )
    }
    return this.loadPromise
  }

  start(): void {
    void this.ready()
  }

  async stop(): Promise<void> {
    const analytics = await this.ready()
    await this.stopAnalyticsInstance(analytics)
    this.analytics = null
    this.collectorBuffer = undefined
    this.loadPromise = null
  }

  async track(
    event: TrackLegacyInput,
    payload?: Record<string, unknown>,
    options?: TrackOptions
  ): Promise<void> {
    const analytics = await this.ready()
    const { eventName, properties } = normalizeTrackCall(event, payload)
    await analytics.track(eventName, properties, options)
  }

  async page(
    properties?: Record<string, unknown>,
    options?: TrackOptions
  ): Promise<void> {
    const analytics = await this.ready()
    await analytics.page(properties ?? {}, options)
  }

  async identify(
    userOrEvent: IdentifyLegacyInput,
    traits?: Record<string, unknown>,
    options?: IdentifyOptions
  ): Promise<void> {
    const analytics = await this.ready()
    const { userId, traits: normalizedTraits } = normalizeIdentifyCall(
      userOrEvent,
      traits
    )
    const taggedTraits = withOriginMarkers(normalizedTraits, this.config)
    // Fix for the "identify with empty user_id" bug: when the caller omits userId
    // (or passes whitespace-only), derive it from BGID (if present in traits) or
    // SHA-256(email) instead of sending the event unidentified.
    const trimmedUserId = userId?.trim()
    const resolvedUserId =
      trimmedUserId || (await deriveUserIdFromTraits(taggedTraits))
    if (typeof window !== 'undefined') {
      // Só BGID vai como uid no _cp (D2): o id explícito do quiz é o BGID;
      // o derivado do e-mail não.
      writeCpUid(trimmedUserId || bgidFromTraits(taggedTraits))
    }
    if (resolvedUserId) {
      await analytics.identify(resolvedUserId, taggedTraits, options)
      return
    }
    await analytics.identify(taggedTraits, options)
  }

  async flush(): Promise<void> {
    const analytics = await this.ready()
    await flushCollectorQueue(analytics)
    this.collectorBuffer = resolveCollectorBuffer(analytics)
  }

  getQueueSize(): number {
    return this.collectorBuffer?.getSize() ?? 0
  }

  /**
   * URL de saída com o `_cp` de redirect montado agora (AU-794, D12).
   * Síncrona: o redirect não pode esperar. Antes do SDK carregar devolve a
   * URL sem `_cp` e `reason: 'sdk_not_ready'`. Nunca lança.
   */
  decorateUrl(url: string, options?: DecorateUrlOptions): DecorateResult {
    try {
      if (!this.analytics || typeof window === 'undefined') {
        const clean = typeof url === 'string' ? stripCpFromUrl(url) : ''
        return {
          url: clean,
          decorated: false,
          reason: 'sdk_not_ready',
          length: clean.length,
        }
      }

      // Mesmo anônimo e mesma sessão que os eventos levam: a P1 adota os
      // dois, e um valor que não está em evento nenhum quebra a ligação.
      const user = this.analytics.user()
      const userId = user.id()
      const aid = user.anonymousId()
      const result = decorateUrlWithCp(url, {
        aid: typeof aid === 'string' ? aid : '',
        uid: userId && userId === readCpUid() ? userId : undefined,
        sid: resolveSessionId({
          getSessionId: this.config.getSessionId,
          sessionCookieDomain: this.config.sessionCookieDomain,
        }),
        ts: Math.floor(Date.now() / 1000),
        o: window.location?.hostname ?? '',
        meta: options?.meta,
      })
      if (result.reason === 'url_too_long') {
        console.warn('[utua] _cp skipped: url_too_long', {
          length: result.length,
        })
      }
      return result
    } catch (error) {
      this.config.onError?.(error)
      const clean = typeof url === 'string' ? url : ''
      return {
        url: clean,
        decorated: false,
        reason: 'encode_failed',
        length: clean.length,
      }
    }
  }

  /**
   * Saída por código (fim do quiz → P1): decora, entrega a fila por
   * beacon/keepalive e navega. Nunca lança e nunca segura a navegação; URL
   * não navegável (`javascript:`, vazia) não navega.
   */
  navigate(url: string, options?: NavigateOptions): DecorateResult {
    // Valida sempre, inclusive com `decorate: false` e antes do SDK carregar:
    // nada que não seja http(s) chega ao `location.assign`.
    if (!isNavigableUrl(url, currentHref())) {
      const clean = typeof url === 'string' ? url : ''
      return {
        url: clean,
        decorated: false,
        reason: 'invalid_url',
        length: clean.length,
      }
    }

    const result: DecorateResult =
      options?.decorate === false
        ? { url, decorated: false, length: url.length }
        : this.decorateUrl(url, options)

    try {
      this.collectorBuffer?.flushForExit()
    } catch (error) {
      this.config.onError?.(error)
    }

    try {
      window.location.assign(result.url)
    } catch (error) {
      this.config.onError?.(error)
      return {
        url: result.url,
        decorated: false,
        reason: 'invalid_url',
        length: result.length,
      }
    }
    return result
  }

  getDebugInfo(): DebugInfo {
    return {
      endpoint: this.config.endpoint ?? DEFAULT_INIT_CONFIG.endpoint,
      sessionId: this.config.getSessionId?.() ?? getCurrentSessionId(),
      queueSize: this.getQueueSize(),
      lastError: this.lastError,
    }
  }

  async getAnalyticsInstance(): Promise<Analytics> {
    return this.ready()
  }
}
