// Writes the Kubai line (solid-tint) glyphs Devot draws (design/icons/kubai.json) from the kubai-icons package: their SVG content, and a stylesheet for their tint paint. `--check` fails instead of writing when either is stale.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as kubai from 'kubai-icons/line'
import type { KubaiIconData, KubaiLineVariant } from 'kubai-icons'

export const GLYPHS_TS = 'src/renderer/src/icons/kubaiGlyphs.ts'
export const GLYPHS_CSS = 'src/renderer/src/icons/kubaiGlyphs.css'
const CATALOG = 'design/icons/kubai.json'

const STROKE_WIDTH = 2
const VARIANTS: Readonly<Record<string, KubaiLineVariant>> = {
  fill: 'fill',
  outline: 'outline',
}
const TINT_FILL = 'var(--kl-fill, color-mix(in srgb, currentColor 20%, var(--kl-bg, #FFFFFF)))'

const LICENSE = `/*
 * Kubai Icons (https://icons.kubai.design/), MIT License.
 * Copyright (c) 2026 Kubai087 and the Kubai Icons contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
 * associated documentation files (the "Software"), to deal in the Software without restriction,
 * including without limitation the rights to use, copy, modify, merge, publish, distribute,
 * sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or
 * substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
 * NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
 * NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
 * OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */`

const exportName = (name: string) =>
  name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')

/** Drops hidden animation-only layers and unwraps bare `<g>` tags that carry no mask. */
function simplifyStatic(markup: string): string {
  const stack: ('hide' | 'keep' | 'drop')[] = []
  let hidden = 0
  return markup.replace(/<g( [^>]*)?>|<\/g>|<[^>]+>/g, (tag, attrs: string | undefined) => {
    if (tag === '</g>') {
      const mode = stack.pop()
      if (mode === 'hide') hidden--
      return mode === 'keep' && hidden === 0 ? tag : ''
    }
    if (tag.startsWith('<g') && (tag[2] === ' ' || tag[2] === '>')) {
      if (/opacity="0"/.test(attrs ?? '')) {
        stack.push('hide')
        hidden++
        return ''
      }
      const keep = /mask=/.test(attrs ?? '')
      stack.push(keep ? 'keep' : 'drop')
      return keep && hidden === 0 ? tag : ''
    }
    return hidden > 0 ? '' : tag
  })
}

function parseKey(key: string): { icon: string; variant: KubaiLineVariant } {
  const split = key.indexOf(':')
  if (split < 0) return { icon: key, variant: 'solid-tint' }
  const icon = key.slice(0, split)
  const suffix = key.slice(split + 1)
  const variant = VARIANTS[suffix]
  if (!variant) throw new Error(`E_KUBAI_UNKNOWN_VARIANT ${key}`)
  return { icon, variant }
}

/** The two generated files, from the catalog's Kubai names. */
export function render(catalog: { symbols: Record<string, string> }): { ts: string; css: string } {
  const icons = kubai as unknown as Record<string, KubaiIconData | undefined>
  const keys = [...new Set(Object.values(catalog.symbols))].sort()
  const paints = new Map<string, string>()
  const glyphs = keys.map((key) => {
    const { icon, variant } = parseKey(key)
    const data = icons[exportName(icon)]
    if (!data || typeof data.markup !== 'string') throw new Error(`E_KUBAI_UNKNOWN_ICON ${key}`)
    const svg = kubai.toSvg(data, { variant, strokeWidth: STROKE_WIDTH, id: '__K__' })
    const raw = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
    if (/<script|\son\w+=|[^\x20-\x7e]/i.test(raw)) throw new Error(`E_KUBAI_UNSAFE_MARKUP ${key}`)
    // The window's CSP refuses style attributes, and tint fills belong in CSS so dark mode and Glass can override `--kl-fill`.
    const content = simplifyStatic(raw)
      .replace(/ pathLength="1"/g, '')
      .replace(/ data-(?:l|vc)="[^"]*"/g, '')
      .replaceAll(`fill="${TINT_FILL}"`, () => {
        const paint = 'fill:var(--kl-fill,color-mix(in srgb,currentColor 20%,transparent))'
        if (!paints.has(paint)) paints.set(paint, 'ki-fill')
        return `class="${paints.get(paint)}"`
      })
      .replace(/ style="([^"]*)"/g, (_, paint: string) => {
        if (!paints.has(paint)) paints.set(paint, `ki-p${paints.size}`)
        return ` class="${paints.get(paint)}"`
      })
    if (/ style=| class="(?!ki-)/.test(content))
      throw new Error(`E_KUBAI_UNEXPECTED_ATTRIBUTE ${key}`)
    return `  ${JSON.stringify(key)}: ${JSON.stringify(content)},`
  })
  const ts = `${LICENSE}
// Generated by scripts/icons/kubai.ts from kubai-icons (pnpm icons:kubai); do not edit.
import './kubaiGlyphs.css'

/** Each glyph's SVG content on Kubai's 24x24 line canvas; \`__K__\` stands for the drawn instance's own id. */
export const KUBAI_GLYPHS: Readonly<Record<string, string>> = {
${glyphs.join('\n')}
}
`
  const css = `${LICENSE}
/* Generated by scripts/icons/kubai.ts from kubai-icons (pnpm icons:kubai); do not edit. */
${[...paints].map(([paint, name]) => `.${name} { ${paint}; }`).join('\n')}
`
  return { ts, css }
}

function main() {
  const { ts, css } = render(JSON.parse(readFileSync(CATALOG, 'utf8')))
  const files = [
    [GLYPHS_TS, ts],
    [GLYPHS_CSS, css],
  ] as const
  if (process.argv.includes('--check')) {
    const stale = files.filter(([path, text]) => {
      try {
        return readFileSync(path, 'utf8') !== text
      } catch {
        return true
      }
    })
    if (stale.length > 0) {
      console.error(
        `E_KUBAI_GLYPHS_STALE ${stale.map(([path]) => path).join(' ')}: run pnpm icons:kubai`,
      )
      process.exit(1)
    }
    return
  }
  for (const [path, text] of files) writeFileSync(path, text)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
