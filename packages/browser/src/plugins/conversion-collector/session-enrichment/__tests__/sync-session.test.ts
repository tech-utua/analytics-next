import { encodeCpToken } from '../../lib/cp-token'
import {
  CP_RAW_SESSION_KEY,
  CP_SYNC_DECIDED_KEY,
  resetCpArrivalMemory,
} from '../../lib/cp-arrival'
import { OC_RAW_SESSION_KEY } from '../../lib/oc-capture'
import { isValidUuidV4 } from '../../lib/uuid'
import {
  ACTIVITY_COOKIE,
  SESSION_COOKIE,
  SESSION_INACTIVITY_MS,
  getCurrentSessionId,
  getOrCreateSessionId,
  resetSessionMemory,
} from '../session-manager'
import { ORIGIN_COOKIE } from '../session-origin'
import { runSyncSession } from '../sync-session'
import type { SyncWindow } from '../sync-globals'

const AID = '3f8e2b1c-7a4d-4e9f-b6c2-1d5a8e7f9b30'
const SID = '9c1b7e42-5d3a-4f86-a2e1-6b8d4c0f7a19'
const w = window as SyncWindow

function cpToken(tsSeconds: number, sid = SID): string {
  return encodeCpToken({
    v: 1,
    t: 'r',
    aid: AID,
    sid,
    ts: tsSeconds,
    o: 'quiz.utua.com.br',
  } as never)!
}

const nowSeconds = () => Math.floor(Date.now() / 1000)

/** Fila do GPT: guarda o targeting que o script empurrou. */
function installGpt(): Array<Record<string, string>> {
  const targetings: Array<Record<string, string>> = []
  w.googletag = {
    cmd: { push: (fn: () => void) => fn() },
    setConfig: (config) => targetings.push(config.targeting),
  }
  return targetings
}

function reset(): void {
  for (const name of [SESSION_COOKIE, ACTIVITY_COOKIE, ORIGIN_COOKIE]) {
    document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax`
  }
  window.localStorage.clear()
  window.sessionStorage.clear()
  resetSessionMemory()
  resetCpArrivalMemory()
  delete w.UTUA_SESSION_ID
  delete w.UTUA_RENDER_ID
  delete w.UTUA_HANDOFF
  delete w.googletag
  window.history.replaceState(null, '', '/')
}

describe('runSyncSession (script síncrono do <head>)', () => {
  beforeEach(reset)
  afterAll(reset)

  it('jornada 1: abre sessão, gera render_id e publica as globais e o targeting', () => {
    const targetings = installGpt()
    const handoff = runSyncSession()

    expect(isValidUuidV4(w.UTUA_SESSION_ID ?? '')).toBe(true)
    expect(isValidUuidV4(w.UTUA_RENDER_ID ?? '')).toBe(true)
    expect(getCurrentSessionId()).toBe(w.UTUA_SESSION_ID)
    expect(handoff).toMatchObject({
      v: 1,
      guard: 'open',
      isNewSession: true,
      renderSource: 'sync',
      handoff: null,
      sidAdopted: false,
      identitySource: 'new',
    })
    expect(w.UTUA_HANDOFF).toBe(handoff)
    expect(targetings).toEqual([
      { session_id: w.UTUA_SESSION_ID, render_id: w.UTUA_RENDER_ID },
    ])
  })

  it('cria a fila do GPT quando ele ainda não existe', () => {
    runSyncSession()
    const cmd = w.googletag?.cmd as Array<() => void>
    expect(cmd).toHaveLength(1)
  })

  it('recarga continua a sessão com render_id novo', () => {
    const first = getOrCreateSessionId()
    runSyncSession()
    const firstRender = w.UTUA_RENDER_ID
    runSyncSession()

    expect(w.UTUA_SESSION_ID).toBe(first)
    expect(w.UTUA_RENDER_ID).not.toBe(firstRender)
    expect(w.UTUA_HANDOFF).toMatchObject({
      guard: null,
      isNewSession: false,
      identitySource: 'storage',
    })
  })

  it('jornada 3 (G1): sessão parada há mais de 30 min gira', () => {
    const old = getOrCreateSessionId()
    window.localStorage.setItem(
      'utua_last_activity',
      String(Date.now() - SESSION_INACTIVITY_MS - 1000)
    )
    document.cookie = `${ACTIVITY_COOKIE}=${
      Date.now() - SESSION_INACTIVITY_MS - 1000
    }; path=/`
    runSyncSession()

    expect(w.UTUA_SESSION_ID).not.toBe(old)
    expect(w.UTUA_HANDOFF?.guard).toBe('G1')
  })

  it('G5: UTM de outra campanha gira a sessão e o handoff diz a guarda', () => {
    window.history.replaceState(null, '', '/?utm_source=fb&utm_campaign=a')
    runSyncSession()
    const first = w.UTUA_SESSION_ID

    // Documento seguinte, outra campanha.
    resetSessionMemory()
    window.history.replaceState(null, '', '/?utm_source=google&utm_campaign=b')
    runSyncSession()

    expect(w.UTUA_SESSION_ID).not.toBe(first)
    expect(getCurrentSessionId()).toBe(w.UTUA_SESSION_ID)
    expect(w.UTUA_HANDOFF).toMatchObject({ guard: 'G5', isNewSession: true })

    // Recarga com a mesma campanha: continua, sem guarda.
    const second = w.UTUA_SESSION_ID
    resetSessionMemory()
    runSyncSession()
    expect(w.UTUA_SESSION_ID).toBe(second)
    expect(w.UTUA_HANDOFF).toMatchObject({ guard: null, isNewSession: false })
  })

  it('jornada 6: _cp dentro da janela adota o sid e sai da URL antes do GPT', () => {
    getOrCreateSessionId()
    window.history.replaceState(
      null,
      '',
      `/p1?utm_source=fb&_cp=${cpToken(nowSeconds())}&fbclid=AbC`
    )
    runSyncSession()

    expect(window.location.search).toBe('?utm_source=fb&fbclid=AbC')
    expect(w.UTUA_SESSION_ID).toBe(SID)
    expect(getCurrentSessionId()).toBe(SID)
    expect(w.UTUA_HANDOFF).toMatchObject({
      guard: null,
      sidAdopted: true,
      identitySource: 'handoff',
      handoff: { v: 1, type: 'redirect', from: 'quiz.utua.com.br' },
    })
    // O SDK ainda lê o `_cp` cru para adotar aid/uid (handoff-enrichment).
    expect(window.sessionStorage.getItem(CP_RAW_SESSION_KEY)).not.toBeNull()
  })

  it('G3: _cp fora da janela abre sessão nova', () => {
    const current = getOrCreateSessionId()
    window.history.replaceState(
      null,
      '',
      `/p1?_cp=${cpToken(nowSeconds() - 600)}`
    )
    runSyncSession()

    expect(w.UTUA_SESSION_ID).not.toBe(current)
    expect(w.UTUA_SESSION_ID).not.toBe(SID)
    expect(w.UTUA_HANDOFF).toMatchObject({ guard: 'G3', sidAdopted: false })
  })

  it('o mesmo _cp guardado não é decidido de novo na página seguinte', () => {
    window.history.replaceState(null, '', `/p1?_cp=${cpToken(nowSeconds())}`)
    runSyncSession()
    expect(window.sessionStorage.getItem(CP_SYNC_DECIDED_KEY)).not.toBeNull()

    // SDK não carregou: o cru continua guardado; a página seguinte continua.
    window.history.replaceState(null, '', '/p2')
    runSyncSession()
    expect(w.UTUA_SESSION_ID).toBe(SID)
    expect(w.UTUA_HANDOFF).toMatchObject({ guard: null, handoff: null })
  })

  it('_cp ilegível é ignorado (INV-5) e sai da URL', () => {
    window.history.replaceState(null, '', '/p1?_cp=lixo&x=1')
    runSyncSession()
    expect(window.location.search).toBe('?x=1')
    expect(w.UTUA_HANDOFF).toMatchObject({ guard: 'open', handoff: null })
  })

  it('tira o oc da URL e guarda o cru para o SDK (A3)', () => {
    window.history.replaceState(null, '', '/p?oc=eyJ2IjoxfQ&utm_term=a-EN')
    runSyncSession()
    expect(window.location.search).toBe('?utm_term=a-EN')
    expect(window.sessionStorage.getItem(OC_RAW_SESSION_KEY)).toBe('eyJ2IjoxfQ')
  })

  it('volta do bfcache: refaz a G1 e troca o render_id', () => {
    const targetings = installGpt()
    runSyncSession()
    const session = w.UTUA_SESSION_ID
    const render = w.UTUA_RENDER_ID

    const restored = new Event('pageshow') as PageTransitionEvent
    Object.defineProperty(restored, 'persisted', { value: true })
    window.dispatchEvent(restored)

    expect(w.UTUA_SESSION_ID).toBe(session)
    expect(w.UTUA_RENDER_ID).not.toBe(render)
    expect(targetings[targetings.length - 1]).toEqual({
      session_id: session,
      render_id: w.UTUA_RENDER_ID,
    })
  })

  it('pageshow sem persisted não mexe no render_id', () => {
    runSyncSession()
    const render = w.UTUA_RENDER_ID
    window.dispatchEvent(new Event('pageshow'))
    expect(w.UTUA_RENDER_ID).toBe(render)
  })

  it('publica o domain do cookie para o SDK usar o mesmo', () => {
    runSyncSession({ cookieDomain: undefined })
    expect(w.UTUA_HANDOFF?.cookieDomain).toBeUndefined()
  })
})
