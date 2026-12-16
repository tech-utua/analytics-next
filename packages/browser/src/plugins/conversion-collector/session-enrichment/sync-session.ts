import { resolveCpArrival, takeUndecidedCp } from '../lib/cp-arrival'
import { OC_RAW_SESSION_KEY } from '../lib/oc-capture'
import {
  readParamFromLocation,
  removeParamFromLocation,
} from '../lib/url-param'
import { generateUuidV4 } from '../lib/uuid'
import {
  adoptSessionId,
  getCookie,
  getOrCreateSessionId,
  readSessionPair,
  startNewSession,
} from './session-manager'
import { readArrival, readOrigin } from './session-origin'
import { SessionGuard, decideSession } from './session-rules'
import { UtuaHandoffV1, pushAdTargeting, syncWindow } from './sync-globals'

/**
 * Casco do script síncrono do `<head>` (`cp-session.min.js`, AU-792). Roda
 * antes do GTM e do GPT, nesta ordem (`session-manager-sincrono.md`):
 *
 * 1. tira `oc` e `_cp` da URL e guarda os valores crus para o SDK (A3: faz o
 *    papel do `OC_INLINE_SNIPPET` e do `CP_INLINE_SNIPPET`);
 * 2. decide a sessão (`decideSession`: passo 1 do `_cp`, depois G1, G3 e as
 *    guardas de chegada G2 e G4–G6);
 * 3. gera o `render_id` do documento;
 * 4. publica `UTUA_SESSION_ID`, `UTUA_RENDER_ID`, `UTUA_HANDOFF` e o
 *    targeting do GPT; na volta do bfcache, refaz a G1 e o `render_id`.
 *
 * A identidade (`aid`/`uid`) e o `context.handoff` ficam com o SDK
 * (`handoff-enrichment`), que lê o mesmo `_cp` cru e adota antes do primeiro
 * evento sair. O SDK respeita a sessão decidida aqui.
 */
export interface SyncSessionOptions {
  cookieDomain?: string
}

const OC_PARAM = 'oc'

function captureOcRaw(): void {
  const raw = readParamFromLocation(OC_PARAM)
  if (raw === null) return
  try {
    window.sessionStorage.setItem(OC_RAW_SESSION_KEY, raw)
  } catch {
    // sessionStorage bloqueado: o SDK lê o `oc` da URL se ainda estiver lá
    return
  }
  removeParamFromLocation(OC_PARAM)
}

export function runSyncSession(
  options: SyncSessionOptions = {}
): UtuaHandoffV1 | undefined {
  const w = syncWindow()
  if (!w) return undefined
  const cookieDomain = options.cookieDomain
  const now = Date.now()

  captureOcRaw()
  const captured = takeUndecidedCp()
  const cp = captured ? resolveCpArrival(captured.raw, captured.at) : null

  const stored = readSessionPair()
  const decision = decideSession({
    stored,
    cp,
    origin: stored.sessionId ? readOrigin(stored.sessionId, getCookie) : null,
    arrival: readArrival(cookieDomain),
    now,
  })
  let sessionId: string
  let guard: SessionGuard | null = null
  let sidAdopted = false
  if (
    decision.action === 'adopt' &&
    adoptSessionId(decision.sessionId, cookieDomain)
  ) {
    sessionId = decision.sessionId
    sidAdopted = true
  } else if (decision.action === 'continue') {
    sessionId = getOrCreateSessionId({ cookieDomain })
  } else {
    guard = decision.action === 'new' ? decision.guard : 'open'
    sessionId = startNewSession(cookieDomain)
  }

  const renderId = generateUuidV4()
  const handoff: UtuaHandoffV1 = {
    v: 1,
    guard,
    isNewSession: guard !== null,
    renderSource: 'sync',
    handoff: cp ? cp.handoff : null,
    sidAdopted,
    identitySource: cp ? 'handoff' : guard === null ? 'storage' : 'new',
    cookieDomain,
  }
  const publish = (sid: string, rid: string) => {
    w.UTUA_SESSION_ID = sid
    w.UTUA_RENDER_ID = rid
    pushAdTargeting(sid, rid)
  }
  w.UTUA_HANDOFF = handoff
  publish(sessionId, renderId)

  // Volta do bfcache: a URL já está limpa, só a G1 roda de novo, com
  // `render_id` novo. O SDK lê as globais no evento seguinte.
  w.addEventListener('pageshow', (event) => {
    if ((event as PageTransitionEvent).persisted) {
      publish(getOrCreateSessionId({ cookieDomain }), generateUuidV4())
    }
  })

  return handoff
}
