// The page a browser lands on from Grok Bot's Authorize: it hands the pairing to Devot on the Mac.
// The gateway serves no stylesheet, so the page carries its own styles under a per-response nonce.
// Colours follow the default theme's tokens (design/tokens/themes/system.*) and the dove's teal.

const dove =
  'M2.6 50.5C2.2 50.25 2.12 49.75 2.39 49.35C5.05 45.4 7.05 41.1 10.95 37.8C13.75 35.43 16.18 34.35 19.65 34.35C23.55 34.35 26.12 36.15 29.7 37.55C31.85 38.39 33.65 37.4 34.65 35.4C41.1 22.6 53.4 10.2 67.2 3.05C68 2.635 68.75 3.37 68.39 4.21L65.5 14.1C65.2 15.1 65.75 16.1 66.8 16.35C72.6 17.7 76.05 20.8 75.65 24.35C75.29 27.55 71.36 32.03 67.85 35.15C66.94 35.96 67.16 37.24 68.28 37.83C73.19 40.43 77.45 43.64 82 44.55C82.96 44.742 83.31 45.66 82.6 46.48L77.94 50.42C77.12 51.11 77.12 52.07 77.98 52.82L82.43 56.7C83.2 57.37 82.84 58.26 81.94 58.53C72.05 60.82 61.54 65.78 51.1 67.7C41.05 69.55 30.17 68.58 23.3 65.94C17.35 63.65 14.6 59.87 10.32 55.97C7.53 53.43 4.96 52.03 2.6 50.5ZM13.1 43.95a4 4 0 1 0 8 0a4 4 0 1 0-8 0Z'

const style = `
:root{color-scheme:light dark;
--ground:#f5f5f4;--glow:rgb(14 107 98 / .10);--card:rgb(255 255 255 / .82);--edge:rgb(23 23 23 / .10);
--rim:rgb(255 255 255 / .9);--shadow:0 1px 2px rgb(0 0 0 / .04),0 12px 40px rgb(0 0 0 / .08);
--text:#212121;--secondary:#595959;--faint:#737373;--tile:#ffffff;--note:rgb(28 27 25 / .05);
--accent:#3472d6;--accent-press:#2856a2;--on-accent:#fff;--ring:rgb(52 114 214 / .79);--dove-a:#25837a;--dove-b:#0d655c}
@media (prefers-color-scheme:dark){:root{
--ground:#0a0a0a;--glow:rgb(37 131 122 / .16);--card:rgb(30 30 33 / .80);--edge:rgb(245 245 245 / .10);
--rim:rgb(255 255 255 / .06);--shadow:0 1px 2px rgb(0 0 0 / .3),0 16px 48px rgb(0 0 0 / .45);
--text:#dbdbdb;--secondary:#a3a3a3;--faint:#8a8a8a;--tile:#1c1c1f;--note:rgb(235 232 226 / .06);
--accent:#4576b2;--accent-press:#3a6499;--ring:rgb(69 118 178 / .97);--dove-a:#3aa196;--dove-b:#1f8a7f}}
*{box-sizing:border-box;margin:0}
html,body{height:100%}
body{display:grid;place-items:center;padding:24px 16px;background:radial-gradient(60rem 40rem at 50% -10%,var(--glow),transparent 70%),var(--ground);
color:var(--text);font:15px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Hiragino Sans GB",system-ui,sans-serif;
-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
main{width:100%;max-width:400px;padding:36px 28px 28px;border-radius:26px;background:var(--card);
border:1px solid var(--edge);box-shadow:inset 0 1px 0 var(--rim),var(--shadow);
-webkit-backdrop-filter:blur(24px) saturate(1.4);backdrop-filter:blur(24px) saturate(1.4);text-align:center}
.mark{width:72px;height:72px;margin:0 auto 20px;display:grid;place-items:center;border-radius:18px;background:var(--tile);
border:1px solid var(--edge);box-shadow:0 1px 2px rgb(0 0 0 / .05),0 6px 16px rgb(0 0 0 / .06)}
.mark svg{width:46px;height:40px}
.mark .a{stop-color:var(--dove-a)}.mark .b{stop-color:var(--dove-b)}
h1{font-size:22px;line-height:1.25;font-weight:650;letter-spacing:-.01em}
.lead{margin-top:10px;color:var(--secondary);text-wrap:pretty}
.scope{display:flex;gap:10px;align-items:flex-start;margin-top:20px;padding:12px 14px;border-radius:14px;background:var(--note);
color:var(--secondary);font-size:13px;line-height:1.45;text-align:start}
.scope svg{flex:none;width:16px;height:16px;margin-top:1px;color:var(--dove-b)}
.open{display:flex;align-items:center;justify-content:center;gap:8px;height:44px;margin-top:24px;border-radius:22px;
background:var(--accent);color:var(--on-accent);font-weight:600;text-decoration:none;
transition:transform .12s ease,background-color .12s ease}
.open:hover{background:var(--accent-press)}
.open:active{transform:scale(.98)}
.open:focus-visible{outline:3px solid var(--ring);outline-offset:2px}
.open svg{width:16px;height:16px}
.foot{margin-top:14px;color:var(--faint);font-size:12px;line-height:1.45;text-wrap:pretty}
@media (prefers-reduced-motion:reduce){.open{transition:none}.open:active{transform:none}}
@media (prefers-reduced-transparency:reduce){main{-webkit-backdrop-filter:none;backdrop-filter:none;background:var(--tile)}}
`

/**
 * @param {{ text: Record<string, string>, lang: string, href: string, nonce: string }} page
 * Every value is the gateway's own: translated strings, a fixed language tag, a link it built.
 */
export function pairingPage({ text, lang, href, nonce }) {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${text['integrations.grokPageTitle']} · Devot</title><style nonce="${nonce}">${style}</style></head><body><main><div class="mark" aria-hidden="true"><svg viewBox="0 0 84.95 74.03"><defs><linearGradient id="d" gradientUnits="userSpaceOnUse" x1="0" y1="3" x2="0" y2="69"><stop offset="0" class="a"/><stop offset="1" class="b"/></linearGradient></defs><path fill="url(#d)" fill-rule="evenodd" d="${dove}"/></svg></div><h1>${text['integrations.grokPageTitle']}</h1><p class="lead">${text['integrations.grokBrowserHint']}</p><p class="scope"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg><span>${text['integrations.grokPageScope']}</span></p><a class="open" href="${href}">${text['integrations.grokOpen']}<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5h6.5V10M12.5 3.5 4 12"/></svg></a><p class="foot">${text['integrations.grokPageExpires']}</p></main></body></html>`
}
