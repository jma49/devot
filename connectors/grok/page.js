// The page a browser lands on from Grok Bot's Authorize: it hands the pairing to Devot on the Mac.
// It wears devot.online's hero: the night aurora, a Fraunces headline whose last line turns italic in
// the teal-to-blue ink, and the teal brand button. Values are the site's resolved dark tokens
// (devot-site src/styles/site-tokens.css, aurora.css). The gateway serves no files, so the styles
// and fonts ride in the page under a per-response nonce.
import { frauncesItalic, frauncesRoman } from './fonts.js'

const dove =
  'M2.6 50.5C2.2 50.25 2.12 49.75 2.39 49.35C5.05 45.4 7.05 41.1 10.95 37.8C13.75 35.43 16.18 34.35 19.65 34.35C23.55 34.35 26.12 36.15 29.7 37.55C31.85 38.39 33.65 37.4 34.65 35.4C41.1 22.6 53.4 10.2 67.2 3.05C68 2.635 68.75 3.37 68.39 4.21L65.5 14.1C65.2 15.1 65.75 16.1 66.8 16.35C72.6 17.7 76.05 20.8 75.65 24.35C75.29 27.55 71.36 32.03 67.85 35.15C66.94 35.96 67.16 37.24 68.28 37.83C73.19 40.43 77.45 43.64 82 44.55C82.96 44.742 83.31 45.66 82.6 46.48L77.94 50.42C77.12 51.11 77.12 52.07 77.98 52.82L82.43 56.7C83.2 57.37 82.84 58.26 81.94 58.53C72.05 60.82 61.54 65.78 51.1 67.7C41.05 69.55 30.17 68.58 23.3 65.94C17.35 63.65 14.6 59.87 10.32 55.97C7.53 53.43 4.96 52.03 2.6 50.5ZM13.1 43.95a4 4 0 1 0 8 0a4 4 0 1 0-8 0Z'

// devot-site src/assets/grain.svg, as the hero lays it over the sky.
const grain = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><filter id="g" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="3" stitchTiles="stitch"/><feColorMatrix values="0.33 0.33 0.33 0 0 0.33 0.33 0.33 0 0 0.33 0.33 0.33 0 0 0 0 0 0 1"/></filter><rect width="200" height="200" filter="url(#g)"/></svg>',
)

const style = `
@font-face{font-family:Fraunces;font-style:normal;font-weight:330 360;font-display:swap;src:url(data:font/woff2;base64,${frauncesRoman}) format("woff2")}
@font-face{font-family:Fraunces;font-style:italic;font-weight:330 360;font-display:swap;src:url(data:font/woff2;base64,${frauncesItalic}) format("woff2")}
:root{color-scheme:dark;
--page:#0a0a0a;--text:#dbdbdb;
--muted:color-mix(in oklab,#a3a3a3 70%,#dbdbdb);--faint:color-mix(in oklab,#909090 85%,#6a6a6a);
--teal:#63cdbf;
--ink:linear-gradient(100deg,color-mix(in oklab,#63cdbf 86%,#dbdbdb) 10%,#7ea6d8 95%);
--brand:color-mix(in oklab,#63cdbf 62%,#000);--brand-hover:color-mix(in oklab,#63cdbf 68%,#000);
--glow:color-mix(in oklab,#63cdbf 22%,transparent);
--glass:color-mix(in oklab,#dbdbdb 8%,transparent);--rim:color-mix(in oklab,#dbdbdb 12%,transparent);
--blur:blur(22px) saturate(1.7);--ring:rgb(69 118 178 / .97);
--ui:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif;
--display:Fraunces,Georgia,"Songti SC","STSong",serif;
--ease:cubic-bezier(.22,1,.36,1)}
*{box-sizing:border-box;margin:0}
html{background:var(--page)}
body{position:relative;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;align-items:center;overflow-x:hidden;
padding:20px 20px 40px;color:var(--text);font:17px/1.55 var(--ui);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
::selection{background:color-mix(in oklab,#7ea6d8 35%,transparent)}
.sky{position:fixed;inset:0;z-index:-1;overflow:hidden;background:var(--page)}
.sky i{position:absolute;display:block;border-radius:50%;filter:blur(60px)}
.sky .sage{left:-15%;top:-22%;width:80%;height:58%;background:radial-gradient(closest-side,color-mix(in oklab,#63cdbf 46%,transparent),transparent);rotate:-8deg}
.sky .tide{right:-18%;top:-12%;width:85%;height:56%;background:radial-gradient(closest-side,color-mix(in oklab,#4576b2 52%,transparent),transparent);rotate:-4deg}
.sky .band{left:-20%;top:14%;width:140%;height:16%;border-radius:0;filter:blur(38px);opacity:.55;rotate:-6deg;
background:linear-gradient(90deg,transparent 4%,color-mix(in oklab,#63cdbf 40%,transparent) 32%,color-mix(in oklab,#7ea6d8 38%,transparent) 70%,transparent 96%)}
.sky .ember{left:-22%;top:20%;width:48vmax;height:48vmax;background:radial-gradient(closest-side,rgb(176 96 84 / .28),transparent)}
.sky .ember.r{left:auto;right:-26%;top:6%;background:radial-gradient(closest-side,rgb(150 104 160 / .2),transparent)}
.sky .sheen{inset:0;border-radius:0;filter:none;background:radial-gradient(58% 44% at 50% 30%,rgb(10 10 10 / .62),transparent 74%)}
.sky .dome{inset:0;border-radius:0;filter:none;background:radial-gradient(90% 70% at 50% 100%,var(--page) 52%,transparent 100%)}
.sky .grain{inset:0;border-radius:0;filter:none;opacity:.22;mix-blend-mode:soft-light;background:url("data:image/svg+xml,${grain}")}
header{display:flex;align-items:center;gap:9px;height:44px;padding:0 18px 0 14px;border-radius:999px;background:var(--glass);
box-shadow:inset 0 0 0 1px var(--rim);-webkit-backdrop-filter:var(--blur);backdrop-filter:var(--blur);font-size:18px;font-weight:600;letter-spacing:-.01em}
header svg{width:26px;height:23px}
main{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;max-width:46rem;padding:clamp(40px,10vh,96px) 0 24px;text-align:center}
h1{font:330 clamp(2.5rem,1.4rem + 3.9vw,4.25rem)/1.06 var(--display);letter-spacing:-.018em;text-wrap:balance}
h1 em{display:inline-block;margin-block:-.1em -.2em;padding-block:.1em .2em;padding-inline-end:.1em;font-style:italic;
background:var(--ink);-webkit-background-clip:text;background-clip:text;color:transparent}
.lead{max-width:34rem;margin-top:22px;color:var(--muted);font-size:clamp(1.0625rem,1rem + .3vw,1.1875rem);line-height:1.5;text-wrap:pretty}
.open{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;margin-top:34px;padding:0 1.375rem 0 1.25rem;
border-radius:999px;background:var(--brand);color:#fff;font-weight:600;letter-spacing:-.005em;line-height:1.2;text-decoration:none;white-space:nowrap;
box-shadow:0 1px 1px #0003,0 8px 20px -6px var(--glow);transition:background-color .25s var(--ease),box-shadow .25s var(--ease),scale .25s var(--ease)}
.open:hover{background:var(--brand-hover);scale:1.02;box-shadow:0 1px 1px #0003,0 12px 26px -8px var(--glow)}
.open:active{scale:.98}
.open:focus-visible{outline:2px solid var(--ring);outline-offset:3px}
.open svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;transition:translate .15s var(--ease)}
.open:hover svg{translate:1px -1px}
.expires{max-width:30rem;margin-top:14px;text-wrap:pretty;color:var(--faint);font-size:14px;line-height:1.45}
.scope{display:flex;gap:12px;align-items:flex-start;max-width:30rem;margin-top:44px;padding:14px 18px;border-radius:1.25rem;background:var(--glass);
box-shadow:inset 0 0 0 1px var(--rim);-webkit-backdrop-filter:var(--blur);backdrop-filter:var(--blur);color:var(--muted);font-size:14px;line-height:1.5;text-align:start}
.scope svg{flex:none;width:16px;height:16px;margin-top:2px;fill:none;stroke:var(--teal);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
@media (prefers-reduced-motion:reduce){.open,.open svg{transition:none}.open:hover,.open:active{scale:none}.open:hover svg{translate:none}}
@media (prefers-reduced-transparency:reduce){header,.scope{-webkit-backdrop-filter:none;backdrop-filter:none;background:#1c1c1f}}
@media (forced-colors:active){h1 em{background:none;color:CanvasText}}
`

/**
 * @param {{ text: Record<string, string>, lang: string, href: string, nonce: string }} page
 * Every value is the gateway's own: translated strings, a fixed language tag, a link it built.
 */
export function pairingPage({ text, lang, href, nonce }) {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="dark"><meta name="theme-color" content="#0a0a0a"><title>${text['integrations.grokPageTitle']} · Devot</title><style nonce="${nonce}">${style}</style></head><body><div class="sky" aria-hidden="true"><i class="sage"></i><i class="tide"></i><i class="band"></i><i class="ember"></i><i class="ember r"></i><i class="sheen"></i><i class="dome"></i><i class="grain"></i></div><header><svg viewBox="0 0 84.95 74.03" aria-hidden="true"><defs><linearGradient id="d" gradientUnits="userSpaceOnUse" x1="0" y1="3" x2="0" y2="69"><stop offset="0" stop-color="#5fc4b6"/><stop offset="1" stop-color="#2a9d90"/></linearGradient></defs><path fill="url(#d)" fill-rule="evenodd" d="${dove}"/></svg>Devot</header><main><h1>${text['integrations.grokPageTitle'].replace('Grok Bot', 'Grok\u00a0Bot')} <em>${text['integrations.grokPageTitleAccent']}</em></h1><p class="lead">${text['integrations.grokBrowserHint']}</p><a class="open" href="${href}">${text['integrations.grokOpen']}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.75h6.75v6.75M12.25 3.75 3.75 12.25"/></svg></a><p class="expires">${text['integrations.grokPageExpires']}</p><p class="scope"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg><span>${text['integrations.grokPageScope']}</span></p></main></body></html>`
}
