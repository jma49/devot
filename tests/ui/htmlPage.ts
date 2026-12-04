import { readFileSync } from 'node:fs'
import type { FrameLocator, Page } from '@playwright/test'

// HTML documents' page in the UI tests: the test server answers `/__devot-page/…` as Rust answers
// `devot-plugin://localhost/__page/` (src-tauri/src/plugins/serve.rs), from src-tauri/page-frame/ under the same policy.

const DIR = 'src-tauri/page-frame/'
const read = (name: string) => readFileSync(`${DIR}${name}`, 'utf8')

export async function serveHtmlPage(page: Page): Promise<void> {
  await page.route('**/__devot-page/**', async (route) => {
    const url = new URL(route.request().url())
    const base = `${url.origin}/__devot-page/`
    const rest = url.pathname.slice('/__devot-page/'.length)
    const headers = (contentType: string, csp = "default-src 'none'") => ({
      'Content-Type': contentType,
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    })
    if (rest === '' || rest === 'local') {
      const csp = read('page.csp')
        .replaceAll('{{BASE}}', base)
        .replaceAll('{{WEB}}', rest === '' ? ' https:' : '')
      const body = read('page.html').replaceAll('{{CSP}}', csp).replaceAll('{{BASE}}', base)
      return route.fulfill({ status: 200, body, headers: headers('text/html', csp) })
    }
    if (rest === 'page.js')
      return route.fulfill({
        status: 200,
        body: read('page.js'),
        headers: headers('text/javascript'),
      })
    if (rest === 'page.css')
      return route.fulfill({ status: 200, body: read('page.css'), headers: headers('text/css') })
    return route.fulfill({ status: 404, body: '' })
  })
}

/** The document itself, inside Devot's page. */
export function htmlDocument(page: Page): FrameLocator {
  return page.frameLocator('iframe.html-page-frame').frameLocator('iframe')
}
