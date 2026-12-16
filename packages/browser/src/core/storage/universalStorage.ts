import { Store, StorageObject } from './types'

// not adding to private method because those method names do not get minified atm, and does not use 'this'
const _logStoreKeyError = (
  store: Store,
  action: 'set' | 'get' | 'remove',
  key: string,
  err: unknown
) => {
  console.warn(
    `${store.constructor.name}: Can't ${action} key "${key}" | Err: ${err}`
  )
}

/**
 * Uses multiple storages in a priority list to get/set values in the order they are specified.
 */
export class UniversalStorage<Data extends StorageObject = StorageObject> {
  private stores: Store[]

  constructor(stores: Store[]) {
    this.stores = stores
  }

  get<K extends keyof Data>(key: K): Data[K] | null {
    let val: Data[K] | null = null

    for (const store of this.stores) {
      try {
        val = (store as Store<Data>).get(key) as Data[K] | null
        if (val !== undefined && val !== null) {
          return val
        }
      } catch (e) {
        _logStoreKeyError(store, 'get', String(key), e)
      }
    }
    return null
  }

  set<K extends keyof Data>(key: K, value: Data[K] | null): void {
    this.stores.forEach((store) => {
      try {
        ;(store as Store<Data>).set(key, value)
      } catch (e) {
        _logStoreKeyError(store, 'set', String(key), e)
      }
    })
  }

  clear<K extends keyof Data>(key: K): void {
    this.stores.forEach((store) => {
      try {
        ;(store as Store<Data>).remove(key)
      } catch (e) {
        _logStoreKeyError(store, 'remove', String(key), e)
      }
    })
  }

  /*
    This is to support few scenarios where:
    - value exist in one of the stores ( as a result of other stores being cleared from browser ) and we want to resync them
    - read values in AJS 1.0 format ( for customers after 1.0 --> 2.0 migration ) and then re-write them in AJS 2.0 format

    Only stores holding a different value are written (AU-795, INV-17). The
    collector now sets the `ajs_anonymous_id` cookie server-side so it outlives
    Safari's cap on script-written cookies (24 h after a paid click, 7 days
    otherwise). Rewriting the same value through `document.cookie` on every
    read would turn it back into a script-written cookie and bring the cap back.

    The comparison is `===`, which fits every current caller: only the identity
    store (`id` / `anonymousId`) uses getAndSync, and those values are strings.
    An object value (e.g. traits) never compares equal, so it would still be
    rewritten on every call, which is the old behavior.
  */
  getAndSync<K extends keyof Data>(key: K): Data[K] | null {
    const val = this.get(key)

    // legacy behavior, getAndSync can change the type of a value from number to string (AJS 1.0 stores numerical values as a number)
    const coercedValue = (typeof val === 'number' ? val.toString() : val) as
      | Data[K]
      | null

    this.stores.forEach((store) => {
      try {
        const current = (store as Store<Data>).get(key)
        if (current === coercedValue) {
          return
        }
        ;(store as Store<Data>).set(key, coercedValue)
      } catch (e) {
        _logStoreKeyError(store, 'set', String(key), e)
      }
    })

    return coercedValue
  }
}
