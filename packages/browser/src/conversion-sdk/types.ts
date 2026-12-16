import type {
  CollectEvent,
  CollectDropReason,
  ConversionCollectorSettings,
} from '../plugins/conversion-collector/types'

export type { CollectDropReason, CollectEvent, ConversionCollectorSettings }

export type {
  CpDecorateResult as DecorateResult,
  CpDecorateSkipReason as DecorateSkipReason,
} from '../plugins/conversion-collector/lib/cp-decorate'
export type { CpMeta } from '../plugins/conversion-collector/lib/cp-token'

/** Opções de `decorateUrl()` (AU-794). */
export interface DecorateUrlOptions {
  /** Metadados livres no `_cp`. Sem PII (INV-8). */
  meta?: Record<string, unknown>
}

/** Opções de `navigate()` (AU-794). */
export interface NavigateOptions extends DecorateUrlOptions {
  /**
   * `false` quando a URL já foi decorada por `decorateUrl()` (para o quiz pôr
   * o mesmo `cp` no Outbound Click). Padrão: `true`.
   */
  decorate?: boolean
}

/** POST body: native analytics-next event array. */
export type CollectRequestBody = CollectEvent[]

export type AnalyticsMethod = 'track' | 'page' | 'identify'

export interface TrackOptions {
  context?: Record<string, unknown>
  timestamp?: string
  integrations?: Record<string, boolean>
}

export interface IdentifyOptions {
  context?: Record<string, unknown>
  timestamp?: string
  integrations?: Record<string, boolean>
}

export interface AnalyticsInitConfig {
  writeKey?: string
  endpoint?: string
  appName?: string
  globalName?: string
  debug?: boolean
  flushIntervalMs?: number
  batchSize?: number
  retryAttempts?: number
  /** Number of failed batch deliveries before dropping the batch. */
  maxEventRetries?: number
  /** Observes events dropped after a non-retryable response or retry exhaustion. */
  onDrop?: (events: CollectEvent[], reason: CollectDropReason) => void
  headers?: Record<string, string>
  getContext?: () => Record<string, unknown>
  getSessionId?: () => string
  /** Domain for the session cookies (e.g. `.utua.work`) so the session survives subdomain hops. */
  sessionCookieDomain?: string
  getVisitorCountry?: () => string | Promise<string>
  isTrackingAllowed?: () => boolean
  respectDoNotTrack?: boolean
  onError?: (error: unknown) => void
  defaultPhoneCountryCode?: string
  enableGptSlotEvents?: boolean
  enableConsentEnrichment?: boolean
  enableContextEnrichment?: boolean
  enableIdentifyHashing?: boolean
  enablePageTaxonomy?: boolean
  /** Overrides the `traits.navec.source` marker injected on every identify() call. */
  navecSource?: string
  lotameClientId?: string
  lotameConfig?: {
    ttlDays?: number
    cookieName?: string
    traitsNamespace?: string
    captureTimeoutMs?: number
  }
}

export interface DebugInfo {
  sessionId?: string
  endpoint: string
  queueSize: number
  lastError?: string
}

export type TrackLegacyInput =
  | string
  | {
      eventName: string
      eventData?: Record<string, unknown>
    }

export type IdentifyLegacyInput =
  | string
  | Record<string, unknown>
  | {
      userId?: string
      traits?: Record<string, unknown>
    }
