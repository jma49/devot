import { COLORS, DOVE, doveSvg } from '../../licence/src/brand.ts'
import roman from './fonts/fraunces-roman.woff2'
import italic from './fonts/fraunces-italic.woff2'

// The gateway's pages wear devot.online's hero: the night sky under the aurora, a Fraunces headline
// whose last line turns italic in the accent ink, and one pill action. They keep the night in either
// scheme, as the hero does.
const night = COLORS.dark
const [sage, , deep] = DOVE.ink.dark

const STYLE = `
@font-face{font-family:'Fraunces';font-style:normal;font-weight:330 360;font-display:swap;src:url('/assets/fraunces-roman.woff2') format('woff2')}
@font-face{font-family:'Fraunces';font-style:italic;font-weight:330 360;font-display:swap;src:url('/assets/fraunces-italic.woff2') format('woff2')}
@font-face{font-family:'Fraunces Fallback';font-style:normal;src:local('Georgia');size-adjust:84.6%;ascent-override:115.5%;descent-override:30.1%;line-gap-override:0%}
@font-face{font-family:'Fraunces Fallback';font-style:italic;src:local('Georgia Italic'),local('Georgia-Italic');size-adjust:77.7%;ascent-override:125.9%;descent-override:32.8%;line-gap-override:0%}
:root{color-scheme:dark;--sky:rgb(17 26 44);--sky-deep:rgb(9 14 26);--tide:rgb(30 47 80);--sea:rgb(22 58 68);--sage:${sage};--deep:${deep};--accent:${night['accent-text']};--ember:rgb(196 120 74);--text:rgb(240 242 247);--muted:color-mix(in oklab,${night['text-secondary']} 70%,${night['text-primary']});--faint:color-mix(in oklab,${night['text-secondary']} 80%,transparent);--glass:rgb(255 255 255 / .055);--glass-line:rgb(255 255 255 / .12);--focus:${night['focus-ring']};--display:'Fraunces','Fraunces Fallback',Georgia,serif;--ui:-apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif;--mono:ui-monospace,SFMono-Regular,Menlo,monospace}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%;background:var(--sky-deep)}
body{position:relative;display:flex;flex-direction:column;align-items:center;min-height:100dvh;margin:0;padding:1rem clamp(1rem,5vw,2.5rem) 2rem;overflow-x:hidden;background:linear-gradient(160deg,var(--tide) 0%,var(--sky) 48%,var(--sea) 100%);color:var(--text);font:400 1.0625rem/1.55 var(--ui);-webkit-font-smoothing:antialiased}
body::before{content:'';position:fixed;inset:-20%;z-index:-1;background:radial-gradient(60% 40% at 30% 38%,color-mix(in oklab,var(--sage) 30%,transparent),transparent 70%),radial-gradient(55% 35% at 72% 30%,color-mix(in oklab,var(--accent) 26%,transparent),transparent 72%),radial-gradient(30% 50% at 100% 20%,color-mix(in oklab,var(--ember) 22%,transparent),transparent 70%),radial-gradient(28% 45% at 0% 80%,color-mix(in oklab,var(--ember) 12%,transparent),transparent 70%);filter:blur(24px) saturate(1.2);pointer-events:none}
a{color:inherit}
:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
.bar{display:inline-flex;align-items:center;gap:.5rem;padding:.5rem 1.125rem .5rem .875rem;border:1px solid var(--glass-line);border-radius:999px;background:var(--glass);box-shadow:0 8px 30px rgb(0 0 0 / .25);-webkit-backdrop-filter:blur(20px) saturate(1.4);backdrop-filter:blur(20px) saturate(1.4);font-size:1.125rem;font-weight:600;letter-spacing:-.01em}
.bar svg{width:1.625rem;height:auto}
.ink-0{stop-color:${DOVE.ink.dark[0]}}.ink-1{stop-color:${DOVE.ink.dark[1]}}.ink-2{stop-color:${DOVE.ink.dark[2]}}
main{display:flex;flex:1;flex-direction:column;align-items:center;width:100%;max-width:38rem;padding:clamp(2.5rem,9vh,6rem) 0 2.5rem;text-align:center}
h1{margin:0;font:330 clamp(2.625rem,1.6rem + 4.2vw,4.5rem)/1.04 var(--display);letter-spacing:-.025em;text-wrap:balance}
h1 em{display:block;padding-bottom:.08em;background:linear-gradient(100deg,var(--sage),var(--accent));-webkit-background-clip:text;background-clip:text;color:transparent;font-style:italic;font-weight:330}
:lang(zh) h1 em{font-style:normal}
.lead{max-width:32rem;margin:1.25rem 0 0;color:var(--muted);font-size:clamp(1.0625rem,1rem + .3vw,1.1875rem);text-wrap:pretty}
.card{width:100%;margin:2.25rem 0 0;padding:.375rem 0;border:1px solid var(--glass-line);border-radius:1.25rem;background:var(--glass);-webkit-backdrop-filter:blur(24px) saturate(1.3);backdrop-filter:blur(24px) saturate(1.3);text-align:left;list-style:none}
.card li{display:flex;gap:.875rem;align-items:flex-start;padding:.875rem 1.25rem}
.card li+li{border-top:1px solid rgb(255 255 255 / .07)}
.icon{display:grid;flex:none;place-items:center;width:2rem;height:2rem;border-radius:.625rem;background:color-mix(in oklab,var(--sage) 16%,transparent);color:var(--sage)}
.icon svg{width:1.0625rem;height:1.0625rem}
.card li:last-child .icon{background:rgb(255 255 255 / .07);color:var(--muted)}
.card span:last-child{padding-top:.25rem;font-size:1rem;line-height:1.5}
.cta{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;min-height:3.25rem;margin:2.25rem 0 0;padding:0 1.875rem;border:1px solid color-mix(in oklab,var(--sage) 40%,transparent);border-radius:999px;background:linear-gradient(180deg,color-mix(in oklab,var(--deep) 62%,var(--sky)),color-mix(in oklab,var(--deep) 48%,var(--sky)));box-shadow:inset 0 1px 0 rgb(255 255 255 / .14),0 10px 30px color-mix(in oklab,var(--deep) 30%,transparent);color:var(--text);font:600 1.0625rem/1 var(--ui);text-decoration:none;transition:filter .18s cubic-bezier(0,0,.58,1),transform .18s cubic-bezier(0,0,.58,1)}
.cta:hover{filter:brightness(1.12)}
.cta:active{transform:scale(.98)}
.cta svg{width:1.125rem;height:1.125rem}
.note{max-width:28rem;margin:1rem 0 0;color:var(--faint);font-size:.875rem;text-wrap:pretty}
.code{margin:2.25rem 0 .5rem;color:var(--faint);font-size:.75rem;font-weight:600;letter-spacing:.08em;text-transform:uppercase}
.key{width:100%;margin:0;padding:1rem 1.25rem;border:1px solid var(--glass-line);border-radius:1rem;background:var(--glass);font:400 .9375rem/1.5 var(--mono);text-align:left;overflow-wrap:anywhere;white-space:pre-wrap;-webkit-user-select:all;user-select:all}
.foot{color:var(--faint);font-size:.8125rem}
.foot a{text-decoration:none}
.foot a:hover{color:var(--muted)}
@media (prefers-reduced-motion:reduce){.cta{transition:none}.cta:active{transform:none}}
`.trim()

const svg = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`

export const ICONS = {
  add: svg('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>'),
  sealed: svg(
    '<rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
  ),
  private: svg(
    '<path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.4 5.2A9.7 9.7 0 0 1 12 5c6 0 9.5 7 9.5 7a15 15 0 0 1-2.1 2.9M6.5 6.5C3.8 8.2 2.5 12 2.5 12S6 19 12 19a9.4 9.4 0 0 0 4.4-1.1"/>',
  ),
  open: svg(
    '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  ),
}

const ASSETS = {
  '/assets/grok.css': { body: STYLE, type: 'text/css; charset=utf-8' },
  '/assets/fraunces-roman.woff2': { body: roman, type: 'font/woff2' },
  '/assets/fraunces-italic.woff2': { body: italic, type: 'font/woff2' },
}

/** The stylesheet or font at `path`, or undefined when it is not one. */
export function asset(path, headers) {
  const file = Object.hasOwn(ASSETS, path) ? ASSETS[path] : undefined
  if (!file) return undefined
  return new Response(file.body, {
    headers: { ...headers, 'Content-Type': file.type, 'Cache-Control': 'public, max-age=86400' },
  })
}

export function escapeHtml(text) {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
}

/** A page in the hero's style: a headline whose second line is the accent, then `content`. */
export function page({ lang, text }, [title, accent], content, status, headers) {
  const html =
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="dark"><meta name="theme-color" content="#111a2c">' +
    '<meta name="robots" content="noindex">' +
    `<title>${escapeHtml(text['integrations.grok'])} - Devot</title>` +
    '<link rel="preload" href="/assets/fraunces-roman.woff2" as="font" type="font/woff2" crossorigin>' +
    '<link rel="stylesheet" href="/assets/grok.css"></head><body>' +
    `<header class="bar">${doveSvg(28)}<span>Devot</span></header>` +
    `<main><h1>${escapeHtml(title)}<em>${escapeHtml(accent)}</em></h1>${content}</main>` +
    '<footer class="foot"><a href="https://devot.online">devot.online</a></footer></body></html>'
  return new Response(html, {
    status,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  })
}
