import { test, expect } from '@playwright/test'
import type { Route } from '@playwright/test'
import {
  assertSdkBundleExists,
  gotoTestLp,
  parseCollectBody,
  type CollectBody,
} from './helpers'

type NavigateApi = {
  track: (event: string, props?: Record<string, unknown>) => Promise<void>
  identify: (userId: string) => Promise<void>
  decorateUrl: (url: string) => { url: string; decorated: boolean; cp?: string }
  navigate: (
    url: string,
    options?: { decorate?: boolean }
  ) => { url: string; decorated: boolean }
}

// test-lp.html posts to `/collect`; the shared helper only mocks `/collector`.
const COLLECT_ROUTE = /\/collect(or)?(\?|$)/

test.beforeAll(() => {
  assertSdkBundleExists()
})

test.describe('Conversion SDK — navigate() (AU-794)', () => {
  test('decorates with _cp and delivers the queue even while a normal flush is stuck', async ({
    page,
  }) => {
    // Force the keepalive path, which the route below can observe.
    await page.addInitScript(() => {
      navigator.sendBeacon = () => false
    })

    const bodies: CollectBody[] = []
    let held = false
    await page.route(COLLECT_ROUTE, async (route: Route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const body = parseCollectBody(route.request().postData())
      if (body) bodies.push(body)
      // The first POST (identify's immediate flush) never answers: the flush
      // lock stays taken, like a slow network right before the redirect.
      if (!held) {
        held = true
        return
      }
      return route.fulfill({ status: 202, body: '{"ok":true}' })
    })

    await gotoTestLp(page)

    await page.evaluate(() => {
      const a = (window as unknown as { analytics: NavigateApi }).analytics
      void a.identify('b'.repeat(64))
    })
    await expect.poll(() => held).toBe(true)

    await page.evaluate(async () => {
      const a = (window as unknown as { analytics: NavigateApi }).analytics
      await a.track('Outbound Click', { destination_host: 'localhost' })
      await a.track('quiz_finished', { quizId: 'q1' })
      a.navigate('/conversion-sdk/blank.html?x=1')
    })

    await page.waitForURL(/blank\.html/)
    const url = new URL(page.url())
    expect(url.searchParams.get('x')).toBe('1')
    expect(url.searchParams.get('_cp')).toMatch(/^[A-Za-z0-9_-]+$/)

    await expect
      .poll(
        () =>
          bodies
            .flat()
            .filter(
              (e) => e.event === 'quiz_finished' || e.event === 'Outbound Click'
            ).length,
        { timeout: 10000 }
      )
      .toBe(2)
  })

  test('decorateUrl + navigate({ decorate: false }) keeps the same _cp', async ({
    page,
  }) => {
    await page.route(COLLECT_ROUTE, (route) =>
      route.fulfill({ status: 202, body: '{"ok":true}' })
    )
    await gotoTestLp(page)

    const cp = await page.evaluate(() => {
      const a = (window as unknown as { analytics: NavigateApi }).analytics
      const r = a.decorateUrl('/conversion-sdk/blank.html')
      a.navigate(r.url, { decorate: false })
      return r.cp
    })

    await page.waitForURL(/blank\.html/)
    expect(new URL(page.url()).searchParams.get('_cp')).toBe(cp)
  })
})
