/**
 * HTML → PDF with a headless Chromium-family browser (puppeteer-core — no browser is bundled).
 * Emailed documents (invoices, quotations, purchase orders, letters…) arrive as the same
 * self-contained A4 page the app prints, so the PDF looks exactly like the printout.
 *
 * Browser: PDF_BROWSER_PATH, else the first one found — Chromium in the Docker image
 * (/usr/bin/chromium-browser), Chrome / Edge on a developer machine.
 *
 * Safety: the page is rendered with JavaScript off and every network request blocked except
 * inline data: images, so a document can't make the server fetch anything.
 */
import fs from 'node:fs'
import puppeteer, { type Browser } from 'puppeteer-core'

const CANDIDATES = [
  process.env.PDF_BROWSER_PATH,
  '/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/microsoft-edge',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
].filter((p): p is string => !!p)

export const pdfBrowserPath = (): string | null => CANDIDATES.find(p => fs.existsSync(p)) ?? null

let browser: Promise<Browser> | null = null

function getBrowser(): Promise<Browser> {
  if (!browser) {
    const executablePath = pdfBrowserPath()
    if (!executablePath) return Promise.reject(new Error('No Chromium / Chrome / Edge found for PDFs — set PDF_BROWSER_PATH'))
    browser = puppeteer.launch({
      executablePath, headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none'],
    }).then(b => {
      b.on('disconnected', () => { browser = null })   // crashed / closed — start a new one next time
      return b
    }).catch(err => { browser = null; throw err })
  }
  return browser
}

/** Render a complete HTML document to an A4 PDF (the page's own @page size wins if it sets one) */
export async function htmlToPdf(html: string): Promise<Buffer> {
  const page = await (await getBrowser()).newPage()
  try {
    await page.setJavaScriptEnabled(false)
    await page.setRequestInterception(true)
    page.on('request', r => { if (r.url().startsWith('data:')) void r.continue(); else void r.abort() })
    await page.setContent(html, { waitUntil: 'load', timeout: 20_000 })
    await page.emulateMediaType('print')
    const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true, timeout: 30_000 })
    return Buffer.from(pdf)
  } finally {
    await page.close().catch(() => {})
  }
}
