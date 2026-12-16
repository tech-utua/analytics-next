import { CP_PARAM, CpMeta, CpRedirectToken, decodeCpToken } from './cp-token'
import { readParamFromLocation, removeParamFromLocation } from './url-param'

/**
 * Chegada pelo `_cp` (AU-793): o quiz monta o token `redirect` e navega para a
 * P1. Aqui o destino tira o token da URL, decide a sessão pela janela (G3) e
 * guarda o handoff da sessão para repetir em todo evento dela.
 *
 * Spec: acquisition-context/conversion-pipeline/cp-token-spec.md e a regra de
 * sessão de feedback-04-12-26/index.md (G3).
 */

/** G3: `_cp` com até 2 min continua a sessão da origem; acima, abre nova. */
export const CP_SESSION_WINDOW_MS = 2 * 60 * 1000

/**
 * Onde o `_cp` cru fica entre a captura (o mais cedo possível, inclusive pelo
 * snippet inline) e a leitura pelo plugin. É apagado na leitura.
 */
export const CP_RAW_SESSION_KEY = '__bg_analytics_cp_raw'

/**
 * Hora da chegada (epoch em ms), gravada junto com o `_cp` cru. A idade do
 * token é medida por ela: se o SDK não carregar na P1, o token só é lido na
 * página seguinte, e medir na leitura cortaria uma sessão ativa.
 */
export const CP_AT_SESSION_KEY = '__bg_analytics_cp_at'

/** `_cp` cru capturado e a hora da chegada. */
export interface CapturedCp {
  raw: string
  at: number
}

/** Handoff da sessão aberta pelo `_cp`, compartilhado entre abas. */
export const CP_HANDOFF_STORAGE_KEY = 'utua_handoff'

/** Nome do evento de chegada pelo `_cp`. */
export const HANDOFF_EVENT = 'handoff_in'

/** `context.handoff`, lido pelo worker (colunas `handoff_*`, AU-789). */
export interface HandoffContext {
  v: 1
  type: 'redirect'
  /** Hostname de origem (`o` do token). */
  from: string
  /** Idade do token na chegada. Negativa quando o relógio da origem adianta. */
  age_ms: number
  meta?: CpMeta
}

interface StoredHandoff {
  sid: string
  handoff: HandoffContext
}

/** Decisão da chegada, aplicada pelo plugin. */
export interface CpArrival {
  token: CpRedirectToken
  handoff: HandoffContext
  /** `true` quando o `sid` do token está dentro da janela (G3). */
  continuesSession: boolean
}

/** Cópia em memória, para quando o `sessionStorage` está bloqueado. */
let memoryCaptured: CapturedCp | null = null

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function writeSession(key: string, value: string | null): void {
  try {
    if (value === null) window.sessionStorage.removeItem(key)
    else window.sessionStorage.setItem(key, value)
  } catch {
    // sessionStorage indisponível
  }
}

/**
 * Tira o `_cp` da barra de endereço e guarda o valor cru para o plugin. Rode o
 * mais cedo possível (antes de qualquer await do bootstrap), para o token não
 * chegar ao GPT nem a pixels. Idempotente.
 */
export function captureCpFromLocation(): void {
  if (typeof window === 'undefined') return
  const raw = readParamFromLocation(CP_PARAM)
  if (raw === null) return
  removeParamFromLocation(CP_PARAM)
  const at = Date.now()
  memoryCaptured = { raw, at }
  writeSession(CP_RAW_SESSION_KEY, raw)
  writeSession(CP_AT_SESSION_KEY, String(at))
}

/**
 * Lê e apaga o `_cp` cru capturado, da URL ou do snippet inline, com a hora
 * da chegada. Sem hora gravada (snippet antigo em cache), usa agora.
 */
export function consumeCapturedCp(): CapturedCp | null {
  if (typeof window === 'undefined') return null
  captureCpFromLocation()
  const storedRaw = readSession(CP_RAW_SESSION_KEY)
  const storedAt = Number(readSession(CP_AT_SESSION_KEY))
  writeSession(CP_RAW_SESSION_KEY, null)
  writeSession(CP_AT_SESSION_KEY, null)
  const memory = memoryCaptured
  memoryCaptured = null

  if (storedRaw !== null) {
    const at =
      Number.isFinite(storedAt) && storedAt > 0
        ? storedAt
        : memory?.raw === storedRaw
        ? memory.at
        : Date.now()
    return { raw: storedRaw, at }
  }
  return memory
}

/**
 * Onde o script síncrono (AU-792) marca a chegada que já decidiu (a hora
 * `at`), para a página seguinte não decidir de novo o mesmo `_cp` quando o SDK
 * não carregou e o token cru ficou guardado.
 */
export const CP_SYNC_DECIDED_KEY = '__bg_analytics_cp_sync'

/**
 * `_cp` capturado e ainda não decidido pelo script síncrono, sem apagar: o
 * SDK é quem consome (identidade e `context.handoff`). Marca como decidido.
 */
export function takeUndecidedCp(): CapturedCp | null {
  if (typeof window === 'undefined') return null
  captureCpFromLocation()
  const raw = readSession(CP_RAW_SESSION_KEY) ?? memoryCaptured?.raw ?? null
  if (raw === null) return null
  const storedAt = Number(readSession(CP_AT_SESSION_KEY))
  const at =
    Number.isFinite(storedAt) && storedAt > 0
      ? storedAt
      : memoryCaptured?.at ?? Date.now()
  if (readSession(CP_SYNC_DECIDED_KEY) === String(at)) return null
  writeSession(CP_SYNC_DECIDED_KEY, String(at))
  // Sem hora gravada (sessionStorage bloqueado), a memória guarda a usada.
  memoryCaptured = { raw, at }
  return { raw, at }
}

/**
 * Decide a chegada. Token ilegível ou de e-mail (o e-mail usa o `oc` desde a
 * D15) devolve `null`: a página segue como se não houvesse `_cp` (INV-5).
 */
export function resolveCpArrival(
  raw: string | null,
  now: number = Date.now()
): CpArrival | null {
  const token = decodeCpToken(raw)
  if (!token || token.t !== 'r') return null

  const ageMs = now - token.ts * 1000
  const handoff: HandoffContext = {
    v: 1,
    type: 'redirect',
    from: token.o,
    age_ms: ageMs,
  }
  if (token.meta !== undefined) handoff.meta = token.meta

  return {
    token,
    handoff,
    continuesSession: Math.abs(ageMs) <= CP_SESSION_WINDOW_MS,
  }
}

/** Guarda o handoff da sessão `sid`. Substitui o de uma sessão anterior. */
export function storeSessionHandoff(
  sid: string,
  handoff: HandoffContext
): void {
  const value: StoredHandoff = { sid, handoff }
  try {
    window.localStorage.setItem(CP_HANDOFF_STORAGE_KEY, JSON.stringify(value))
  } catch {
    // storage bloqueado: o handoff vale só para esta carga
    memoryHandoff = value
    return
  }
  memoryHandoff = value
}

let memoryHandoff: StoredHandoff | null = null

/** Handoff que abriu a sessão `sid`, ou `null` quando ela não veio de `_cp`. */
export function getSessionHandoff(
  sid: string | undefined
): HandoffContext | null {
  if (!sid) return null
  let stored: StoredHandoff | null = memoryHandoff
  try {
    const raw = window.localStorage.getItem(CP_HANDOFF_STORAGE_KEY)
    if (raw) stored = JSON.parse(raw) as StoredHandoff
  } catch {
    // valor corrompido ou storage bloqueado: fica o da memória
  }
  return stored && stored.sid === sid && stored.handoff ? stored.handoff : null
}

/** Sessão em que já houve um `identify` com `userId`. */
export const IDENTIFIED_SESSION_STORAGE_KEY = 'utua_identified_sid'

let memoryIdentifiedSid: string | null = null

/** Marca a sessão `sid` como identificada por um `identify`. */
export function markSessionIdentified(sid: string): void {
  memoryIdentifiedSid = sid
  try {
    window.localStorage.setItem(IDENTIFIED_SESSION_STORAGE_KEY, sid)
  } catch {
    // storage bloqueado: vale só para esta carga
  }
}

/** `true` quando já houve um `identify` com `userId` na sessão `sid`. */
export function isSessionIdentified(sid: string | undefined): boolean {
  if (!sid) return false
  let stored = memoryIdentifiedSid
  try {
    stored =
      window.localStorage.getItem(IDENTIFIED_SESSION_STORAGE_KEY) ?? stored
  } catch {
    // storage bloqueado: fica o da memória
  }
  return stored === sid
}

/** Test-only. */
export function resetCpArrivalMemory(): void {
  memoryCaptured = null
  memoryIdentifiedSid = null
  memoryHandoff = null
}
