import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import {
  assertSdkBundleExists,
  parseCollectBody,
  type CollectEventPayload,
} from './helpers'

const AID = '3f8e2b1c-7a4d-4e9f-b6c2-1d5a8e7f9b30'
const SID = '9c1b7e42-5d3a-4f86-a2e1-6b8d4c0f7a19'
const COLLECT_ROUTE = /\/collect(or)?(\?|$)/

function cpToken(tsSeconds: number): string {
  const json = JSON.stringify({
    v: 1,
    t: 'r',
    aid: AID,
    sid: SID,
    ts: tsSeconds,
    o: 'quiz.utua.com.br',
  })
  return Buffer.from(json, 'utf8').toString('base64url')
}

type Seen = { search: string; sessionId?: string; renderId?: string }

test.beforeAll(() => {
  assertSdkBundleExists()
  const bundle = path.resolve(
    __dirname,
    '../../../browser/dist/umd/cp-session.min.js'
  )
  if (!fs.existsSync(bundle)) {
    throw new Error(
      `Missing ${bundle}. Run: yarn workspace @segment/analytics-next build:conversion-sdk`
    )
  }
})

async function openPage(
  page: import('@playwright/test').Page,
  search: string,
  blockSync = false
): Promise<{ events: CollectEventPayload[] }> {
  const events: CollectEventPayload[] = []
  if (blockSync) {
    await page.route(/cp-session\.min\.js/, (route) => route.abort())
  }
  await page.route(COLLECT_ROUTE, async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    events.push(...(parseCollectBody(route.request().postData()) ?? []))
    return route.fulfill({ status: 202, body: '{"ok":true}' })
  })
  await page.goto(`/conversion-sdk/cp-session.html${search}`)
  await page.waitForFunction(
    () =>
      (window as unknown as { analytics?: { loaded?: boolean } }).analytics
        ?.loaded === true
  )
  await page.evaluate(() =>
    (
      window as unknown as { analytics: { page: () => Promise<unknown> } }
    ).analytics.page()
  )
  await expect.poll(() => events.some((e) => e.type === 'page')).toBe(true)
  return { events }
}

test.describe('cp-session.min.js — script síncrono do <head> (AU-792)', () => {
  test('quiz → P1: tira _cp e oc antes do GPT, adota o sid e o evento bate com o GAM', async ({
    page,
  }) => {
    const ts = Math.floor(Date.now() / 1000)
    const { events } = await openPage(
      page,
      `?utm_source=fb&_cp=${cpToken(ts)}&oc=eyJ2IjoxfQ&fbclid=AbC123`
    )

    const seen = (await page.evaluate(
      () => (window as unknown as { __seenByGpt: Seen }).__seenByGpt
    )) as Seen
    expect(seen.search).toBe('?utm_source=fb&fbclid=AbC123')
    expect(seen.sessionId).toBe(SID)
    expect(seen.renderId).toMatch(/^[0-9a-f-]{36}$/)

    const targeting = await page.evaluate(
      () =>
        (window as unknown as { __targeting: Array<Record<string, string>> })
          .__targeting
    )
    expect(targeting[0]).toEqual({
      session_id: SID,
      render_id: seen.renderId,
    })

    const pageEvent = events.find((e) => e.type === 'page')!
    expect(pageEvent.context.sessionId).toBe(SID)
    expect(pageEvent.context.renderId).toBe(seen.renderId)
    expect(pageEvent.context.renderSource).toBe('sync')
    expect(pageEvent.context.handoff).toMatchObject({
      type: 'redirect',
      from: 'quiz.utua.com.br',
    })
    expect((pageEvent as { anonymousId?: string }).anonymousId).toBe(AID)
    for (const e of events) {
      expect(JSON.stringify(e)).not.toContain('_cp=')
    }
  })

  test('script bloqueado (A2): GPT sem chaves, SDK decide e marca renderSource sdk', async ({
    page,
  }) => {
    const { events } = await openPage(page, '?utm_source=fb', true)

    const seen = (await page.evaluate(
      () => (window as unknown as { __seenByGpt: Seen }).__seenByGpt
    )) as Seen
    expect(seen.sessionId).toBeUndefined()
    expect(seen.renderId).toBeUndefined()

    const pageEvent = events.find((e) => e.type === 'page')!
    expect(pageEvent.context.sessionId).toMatch(/^[0-9a-f-]{36}$/)
    expect(pageEvent.context.renderId).toMatch(/^[0-9a-f-]{36}$/)
    expect(pageEvent.context.renderSource).toBe('sdk')
  })

  test('recarga: mesma sessão, render_id novo por documento', async ({
    page,
  }) => {
    const first = await openPage(page, '')
    const a = first.events.find((e) => e.type === 'page')!
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    const second = await openPage(page, '')
    const b = second.events.find((e) => e.type === 'page')!

    expect(b.context.sessionId).toBe(a.context.sessionId)
    expect(b.context.renderId).not.toBe(a.context.renderId)
  })
})
