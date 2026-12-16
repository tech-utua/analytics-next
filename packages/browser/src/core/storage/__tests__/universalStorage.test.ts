import jar from 'js-cookie'
import { CookieStorage } from '../cookieStorage'
import { LocalStorage } from '../localStorage'
import { MemoryStorage } from '../memoryStorage'
import { UniversalStorage } from '../universalStorage'
import { disableCookies, disableLocalStorage } from './test-helpers'

describe('UniversalStorage', function () {
  const defaultTargets = [
    new CookieStorage(),
    new LocalStorage(),
    new MemoryStorage(),
  ]
  const getFromLS = (key: string) => JSON.parse(localStorage.getItem(key) ?? '')
  jest.spyOn(console, 'warn').mockImplementation(() => {
    // avoid accidental noise in console
    throw new Error('console.warn should be mocked!')
  })

  beforeEach(function () {
    jest.restoreAllMocks()
    clear()
  })

  function clear(): void {
    document.cookie.split(';').forEach(function (c) {
      document.cookie = c
        .replace(/^ +/, '')
        .replace(/=.*/, '=;expires=' + new Date().toUTCString() + ';path=/')
    })
    localStorage.clear()
  }

  describe('#get', function () {
    it('picks data from cookies first', function () {
      jar.set('ajs_test_key', '🍪')
      localStorage.setItem('ajs_test_key', '💾')
      const us = new UniversalStorage(defaultTargets)
      expect(us.get('ajs_test_key')).toEqual('🍪')
    })

    it('picks data from localStorage if there is no cookie target', function () {
      jar.set('ajs_test_key', '🍪')
      localStorage.setItem('ajs_test_key', '💾')
      const us = new UniversalStorage([new LocalStorage(), new MemoryStorage()])
      expect(us.get('ajs_test_key')).toEqual('💾')
    })

    it('get data from memory', function () {
      jar.set('ajs_test_key', '🍪')
      localStorage.setItem('ajs_test_key', '💾')
      const us = new UniversalStorage([new MemoryStorage()])
      expect(us.get('ajs_test_key')).toBeNull()
    })

    it('order of default targets matters!', function () {
      jar.set('ajs_test_key', '🍪')
      localStorage.setItem('ajs_test_key', '💾')
      const us = new UniversalStorage([
        new LocalStorage(),
        new CookieStorage(),
        new MemoryStorage(),
      ])
      expect(us.get('ajs_test_key')).toEqual('💾')
    })

    it('returns null if there are no storage targets', function () {
      jar.set('ajs_test_key', '🍪')
      localStorage.setItem('ajs_test_key', '💾')
      const us = new UniversalStorage([])
      expect(us.get('ajs_test_key')).toBeNull()
    })
  })

  // AU-795 (INV-17): o collector grava o ajs_anonymous_id pelo servidor; regravar o
  // mesmo valor por document.cookie a cada leitura o rebaixaria a cookie de script.
  // Fica antes do #set: o último teste do #set troca o getter de document.cookie e
  // não restaura.
  describe('#getAndSync', function () {
    it('does not rewrite a store that already holds the value', function () {
      jar.set('ajs_test_key', 'anon-1')
      localStorage.setItem('ajs_test_key', JSON.stringify('anon-1'))
      const cookie = new CookieStorage()
      const ls = new LocalStorage()
      const cookieSet = jest.spyOn(cookie, 'set')
      const lsSet = jest.spyOn(ls, 'set')
      const us = new UniversalStorage([cookie, ls])

      expect(us.getAndSync('ajs_test_key')).toEqual('anon-1')
      expect(cookieSet).not.toHaveBeenCalled()
      expect(lsSet).not.toHaveBeenCalled()
    })

    it('resyncs only the store that lost the value', function () {
      jar.set('ajs_test_key', 'anon-1')
      const cookie = new CookieStorage()
      const ls = new LocalStorage()
      const cookieSet = jest.spyOn(cookie, 'set')
      const us = new UniversalStorage([cookie, ls])

      expect(us.getAndSync('ajs_test_key')).toEqual('anon-1')
      expect(cookieSet).not.toHaveBeenCalled()
      expect(getFromLS('ajs_test_key')).toEqual('anon-1')
    })

    it('restores the cookie from localStorage when the cookie is gone', function () {
      localStorage.setItem('ajs_test_key', JSON.stringify('anon-1'))
      const us = new UniversalStorage([new CookieStorage(), new LocalStorage()])

      expect(us.getAndSync('ajs_test_key')).toEqual('anon-1')
      expect(jar.get('ajs_test_key')).toEqual('anon-1')
    })

    it('still rewrites legacy numeric values as strings', function () {
      localStorage.setItem('ajs_test_key', '123')
      const us = new UniversalStorage([new LocalStorage()])

      expect(us.getAndSync('ajs_test_key')).toEqual('123')
      expect(localStorage.getItem('ajs_test_key')).toEqual('"123"')
    })
  })

  describe('#set', function () {
    it('sets the data in all storage types', function () {
      const us = new UniversalStorage<{ ajs_test_key: string }>(defaultTargets)
      us.set('ajs_test_key', '💰')
      expect(jar.get('ajs_test_key')).toEqual('💰')
      expect(getFromLS('ajs_test_key')).toEqual('💰')
    })

    it('skip saving data to localStorage', function () {
      const us = new UniversalStorage([
        new CookieStorage(),
        new MemoryStorage(),
      ])
      us.set('ajs_test_key', '💰')
      expect(jar.get('ajs_test_key')).toEqual('💰')
      expect(localStorage.getItem('ajs_test_key')).toEqual(null)
    })

    it('skip saving data to cookie', function () {
      const us = new UniversalStorage([new LocalStorage(), new MemoryStorage()])
      us.set('ajs_test_key', '💰')
      expect(jar.get('ajs_test_key')).toEqual(undefined)
      expect(getFromLS('ajs_test_key')).toEqual('💰')
    })

    it('can save and retrieve from memory when there is no other storage', function () {
      const us = new UniversalStorage([new MemoryStorage()])
      us.set('ajs_test_key', '💰')
      expect(jar.get('ajs_test_key')).toEqual(undefined)
      expect(localStorage.getItem('ajs_test_key')).toEqual(null)
      expect(us.get('ajs_test_key')).toEqual('💰')
    })

    it('handles cookie errors gracefully', function () {
      const consoleWarnSpy = jest
        .spyOn(console, 'warn')
        .mockImplementation(() => {})

      disableCookies() // Cookies is going to throw exceptions now
      const us = new UniversalStorage([
        new LocalStorage(),
        new CookieStorage(),
        new MemoryStorage(),
      ])
      us.set('ajs_test_key', '💰')
      expect(getFromLS('ajs_test_key')).toEqual('💰')
      expect(us.get('ajs_test_key')).toEqual('💰')
      expect(consoleWarnSpy.mock.calls.length).toEqual(1)
      expect(consoleWarnSpy.mock.lastCall![0]).toContain(
        "CookieStorage: Can't set key"
      )
    })

    it('does not write to LS when LS is not available', function () {
      const consoleWarnSpy = jest
        .spyOn(console, 'warn')
        .mockImplementation(() => {})

      disableLocalStorage() // Localstorage will throw exceptions
      const us = new UniversalStorage([
        new LocalStorage(),
        new CookieStorage(),
        new MemoryStorage(),
      ])
      us.set('ajs_test_key', '💰')
      expect(jar.get('ajs_test_key')).toEqual('💰')
      expect(us.get('ajs_test_key')).toEqual('💰')
      expect(consoleWarnSpy.mock.lastCall![0]).toContain('localStorage')
    })

    it('handles cookie getter overrides gracefully', function () {
      const consoleWarnSpy = jest
        .spyOn(console, 'warn')
        .mockImplementation(() => {})

      ;(document as any).__defineGetter__('cookie', function () {
        return ''
      })
      const us = new UniversalStorage([
        new LocalStorage(),
        new CookieStorage(),
        new MemoryStorage(),
      ])
      us.set('ajs_test_key', '💰')
      expect(getFromLS('ajs_test_key')).toEqual('💰')
      expect(us.get('ajs_test_key')).toEqual('💰')
      expect(consoleWarnSpy.mock.lastCall![0]).toContain(
        "CookieStorage: Can't set key"
      )
      expect(consoleWarnSpy.mock.lastCall![0]).toContain('TypeError')
    })
  })
})
