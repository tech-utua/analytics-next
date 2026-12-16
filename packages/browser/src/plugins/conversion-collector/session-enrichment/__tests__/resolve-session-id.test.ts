import { isValidUuidV4 } from '../../lib/uuid'
import type { ConversionCollectorSettings } from '../../types'
import { resolveSessionId } from '../resolve-session-id'
import { getOrCreateSessionId, resetSessionMemory } from '../session-manager'
import type { SyncWindow } from '../sync-globals'

const baseSettings: ConversionCollectorSettings = { endpoint: '/collector' }

describe('resolveSessionId', () => {
  beforeEach(() => {
    resetSessionMemory()
    window.localStorage.clear()
  })

  it('uses the host override when it is a valid uuid v4', () => {
    const override = '660e8400-e29b-41d4-a716-446655440000'
    const resolved = resolveSessionId({
      ...baseSettings,
      getSessionId: () => override,
    })
    expect(resolved).toBe(override)
  })

  it.each([
    ['empty string', ''],
    ['legacy id', 'session-42'],
    ['uuid v1', 'f47ac10b-58cc-11e4-8f1e-0800200c9a66'],
  ])('falls back to the cookie-backed session for %s', (_label, value) => {
    const onInvalid = jest.fn()
    const resolved = resolveSessionId(
      { ...baseSettings, getSessionId: () => value },
      onInvalid
    )

    expect(resolved).not.toBe(value)
    expect(isValidUuidV4(resolved)).toBe(true)
    // An empty override is indistinguishable from "no override", so it is not reported.
    expect(onInvalid).toHaveBeenCalledTimes(value === '' ? 0 : 1)
  })

  it('reports the rejected value so the host can debug it', () => {
    const onInvalid = jest.fn()
    resolveSessionId(
      { ...baseSettings, getSessionId: () => 'session-42' },
      onInvalid
    )
    expect(onInvalid).toHaveBeenCalledWith('session-42')
  })

  it('generates a session when no override is configured', () => {
    expect(isValidUuidV4(resolveSessionId(baseSettings))).toBe(true)
  })

  it('survives a host override that throws (P2-8)', () => {
    // sessionEnrichment runs as an `enrichment` plugin, and the core executes
    // those via attempt(), which logs a throw and lets the event through. An
    // uncaught error here shipped every event with no context.sessionId at all
    // — and those rows are filtered out of session_profiles downstream.
    const onInvalid = jest.fn()
    const resolved = resolveSessionId(
      {
        ...baseSettings,
        getSessionId: () => {
          throw new Error('host blew up')
        },
      },
      onInvalid
    )

    expect(isValidUuidV4(resolved)).toBe(true)
    expect(onInvalid).toHaveBeenCalledWith(
      expect.stringContaining('host blew up')
    )
  })

  describe('com o script síncrono do <head> (A5, AU-792)', () => {
    const w = window as SyncWindow
    const SYNC_SID = '9c1b7e42-5d3a-4f86-a2e1-6b8d4c0f7a19'
    afterEach(() => {
      delete w.UTUA_SESSION_ID
      delete w.UTUA_HANDOFF
    })

    it('com storage funcionando, o storage vence a global', () => {
      const stored = getOrCreateSessionId()
      resetSessionMemory()
      w.UTUA_SESSION_ID = SYNC_SID
      expect(resolveSessionId(baseSettings)).toBe(stored)
    })

    it('storage bloqueado: usa o UTUA_SESSION_ID, que foi ao GAM', () => {
      const getItem = jest
        .spyOn(Storage.prototype, 'getItem')
        .mockImplementation(() => {
          throw new Error('blocked')
        })
      const cookie = jest
        .spyOn(document, 'cookie', 'get')
        .mockImplementation(() => '')
      try {
        w.UTUA_SESSION_ID = SYNC_SID
        expect(resolveSessionId(baseSettings)).toBe(SYNC_SID)
        expect(resolveSessionId(baseSettings)).toBe(SYNC_SID)
      } finally {
        getItem.mockRestore()
        cookie.mockRestore()
      }
    })

    it('override válido continua vencendo tudo', () => {
      const override = '660e8400-e29b-41d4-a716-446655440000'
      w.UTUA_SESSION_ID = SYNC_SID
      expect(
        resolveSessionId({ ...baseSettings, getSessionId: () => override })
      ).toBe(override)
    })

    it('sem sessionCookieDomain, grava com o domain que o script usou', () => {
      w.UTUA_HANDOFF = {
        v: 1,
        guard: null,
        isNewSession: false,
        renderSource: 'sync',
        handoff: null,
        sidAdopted: false,
        identitySource: 'storage',
        cookieDomain: '.utua.com.br',
      }
      const writes: string[] = []
      const setter = jest
        .spyOn(document, 'cookie', 'set')
        .mockImplementation((v: string) => {
          writes.push(v)
        })
      try {
        resolveSessionId(baseSettings)
      } finally {
        setter.mockRestore()
      }
      expect(
        writes.some(
          (v) =>
            v.startsWith('_utua_session=') && v.includes('domain=.utua.com.br')
        )
      ).toBe(true)
    })
  })
})
