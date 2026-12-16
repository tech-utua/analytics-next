import { Context } from '../../../../core/context'
import { isValidUuidV4 } from '../../lib/uuid'
import { sessionEnrichment } from '../index'
import { resetRenderState } from '../render-id'
import {
  ACTIVITY_COOKIE,
  ACTIVITY_LS_KEY,
  SESSION_COOKIE,
  SESSION_INACTIVITY_MS,
  resetSessionMemory,
} from '../session-manager'
import { runSyncSession } from '../sync-session'
import type { SyncWindow } from '../sync-globals'

const w = window as SyncWindow

function track(plugin = sessionEnrichment({ endpoint: '/collector' })) {
  const ctx = new Context({ type: 'track', event: 'x' })
  return (plugin.track?.(ctx) as Context).event.context as Record<
    string,
    unknown
  >
}

function expireSession(): void {
  const old = String(Date.now() - SESSION_INACTIVITY_MS - 1000)
  window.localStorage.setItem(ACTIVITY_LS_KEY, old)
  document.cookie = `${ACTIVITY_COOKIE}=${old}; path=/`
}

describe('sessionEnrichment: renderId (AU-792)', () => {
  beforeEach(() => {
    for (const name of [SESSION_COOKIE, ACTIVITY_COOKIE]) {
      document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax`
    }
    window.localStorage.clear()
    window.sessionStorage.clear()
    resetSessionMemory()
    resetRenderState()
    delete w.UTUA_SESSION_ID
    delete w.UTUA_RENDER_ID
    delete w.UTUA_HANDOFF
    delete w.googletag
  })

  it('com o script síncrono: mesmo session_id e render_id do GPT, renderSource sync', () => {
    runSyncSession()
    const context = track()
    expect(context.sessionId).toBe(w.UTUA_SESSION_ID)
    expect(context.renderId).toBe(w.UTUA_RENDER_ID)
    expect(context.renderSource).toBe('sync')
  })

  it('sem o script (A2): gera render_id, renderSource sdk, igual em todo evento', () => {
    const first = track()
    const second = track()
    expect(isValidUuidV4(String(first.renderId))).toBe(true)
    expect(first.renderSource).toBe('sdk')
    expect(second.renderId).toBe(first.renderId)
    expect(second.sessionId).toBe(first.sessionId)
  })

  it('D-4: giro com a página aberta troca o render_id e avisa o GPT', () => {
    const targetings: Array<Record<string, string>> = []
    runSyncSession()
    w.googletag = {
      cmd: { push: (fn: () => void) => fn() },
      setConfig: (config) => targetings.push(config.targeting),
    }
    const before = track()

    expireSession()
    const after = track()

    expect(after.sessionId).not.toBe(before.sessionId)
    expect(after.renderId).not.toBe(before.renderId)
    expect(after.renderSource).toBe('sync')
    expect(w.UTUA_SESSION_ID).toBe(after.sessionId)
    expect(w.UTUA_RENDER_ID).toBe(after.renderId)
    expect(targetings).toEqual([
      { session_id: after.sessionId, render_id: after.renderId },
    ])
  })

  it('volta do bfcache pelo script: o evento seguinte leva o render_id novo', () => {
    runSyncSession()
    const before = track()
    const restored = new Event('pageshow') as PageTransitionEvent
    Object.defineProperty(restored, 'persisted', { value: true })
    window.dispatchEvent(restored)
    const after = track()

    expect(after.sessionId).toBe(before.sessionId)
    expect(after.renderId).toBe(w.UTUA_RENDER_ID)
    expect(after.renderId).not.toBe(before.renderId)
  })
})
