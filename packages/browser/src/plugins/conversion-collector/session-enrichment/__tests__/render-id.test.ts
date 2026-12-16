import { isValidUuidV4 } from '../../lib/uuid'
import {
  bindRenderSession,
  getRenderState,
  resetRenderState,
  rotateRenderId,
} from '../render-id'
import type { SyncWindow } from '../sync-globals'

const w = window as SyncWindow
const RENDER = '770e8400-e29b-41d4-a716-446655440000'
const S1 = '0b6f2d7e-1c3a-4b5d-8e9f-a1b2c3d4e5f6'
const S2 = '9c1b7e42-5d3a-4f86-a2e1-6b8d4c0f7a19'

describe('render-id', () => {
  beforeEach(() => {
    resetRenderState()
    delete w.UTUA_RENDER_ID
    delete w.UTUA_SESSION_ID
    delete w.UTUA_HANDOFF
    delete w.googletag
  })

  it('usa o render_id do script síncrono (sync)', () => {
    w.UTUA_RENDER_ID = RENDER
    w.UTUA_SESSION_ID = S1
    expect(getRenderState()).toEqual({
      renderId: RENDER,
      renderSource: 'sync',
      sessionId: S1,
    })
  })

  it('sem script síncrono gera e publica (sdk, A2)', () => {
    const state = getRenderState()
    expect(state.renderSource).toBe('sdk')
    expect(isValidUuidV4(state.renderId)).toBe(true)
    expect(w.UTUA_RENDER_ID).toBe(state.renderId)
    expect(getRenderState()).toBe(state)
  })

  it('acompanha a troca feita pelo script na volta do bfcache', () => {
    w.UTUA_RENDER_ID = RENDER
    getRenderState()
    const next = '880e8400-e29b-41d4-a716-446655440000'
    w.UTUA_RENDER_ID = next
    expect(getRenderState()).toMatchObject({
      renderId: next,
      renderSource: 'sync',
    })
  })

  it('liga o render_id à sessão do primeiro evento, sem trocar depois', () => {
    bindRenderSession(S1)
    bindRenderSession(S2)
    expect(getRenderState().sessionId).toBe(S1)
  })

  it('rotate gera id novo, atualiza as globais e o targeting', () => {
    const targetings: Array<Record<string, string>> = []
    w.googletag = {
      cmd: { push: (fn: () => void) => fn() },
      setConfig: (config) => targetings.push(config.targeting),
    }
    const first = getRenderState()
    const next = rotateRenderId(S2)

    expect(next.renderId).not.toBe(first.renderId)
    expect(next).toMatchObject({ renderSource: 'sdk', sessionId: S2 })
    expect(w.UTUA_RENDER_ID).toBe(next.renderId)
    expect(w.UTUA_SESSION_ID).toBe(S2)
    expect(targetings).toEqual([{ session_id: S2, render_id: next.renderId }])
  })

  it('GPT sem setConfig recebe pelo pubads().setTargeting', () => {
    const setTargeting = jest.fn()
    w.googletag = {
      cmd: { push: (fn: () => void) => fn() },
      pubads: () => ({ setTargeting }),
    }
    const next = rotateRenderId(S1)
    expect(setTargeting).toHaveBeenCalledWith('session_id', S1)
    expect(setTargeting).toHaveBeenCalledWith('render_id', next.renderId)
  })
})
