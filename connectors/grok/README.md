# Devot Reading Inbox for Grok Bot

Collect articles from X into one Devot notebook and retrieve them from another agent.
The Mac, the connector and Devot must be available when a routine runs.

## Connect from Grok Bot

The Marketplace integration requires a configured Devot release and a reviewed listing; this repository alone does not publish either.
Once available, add **Devot** in Grok Bot, choose **Authorize** and open Devot from the browser on the Mac that holds the library.
In **Settings > Integrations**, select the reading notebook and choose **Allow**.
The notebook must allow AI access and AI tools must have read/write permission.
Devot returns to the same browser to finish connecting.
Grok can save articles while the Mac sleeps: they wait, encrypted for this Mac, for up to seven days, and Devot collects them when it opens and every 15 minutes while it runs.
To stop collection, choose **Disconnect** in Devot.
There is no Devot account, terminal command or token to copy.

## Publisher setup

The gateway is a Cloudflare Worker with a D1 database (`wrangler.toml`), on devot.online's account at `https://grok.devot.online`.

1. Create the D1 database `devot-grok` once and put its ID in `wrangler.toml`.
2. From `connectors/grok`, run `pnpm run deploy`: it applies the migrations in `migrations/` and deploys the Worker, its custom domain and its hourly expiry sweep.
3. In Grok Bot, add a remote HTTPS connector at `https://grok.devot.online/mcp` with OAuth client ID `grok-bot` and no secret, then choose **Authorize**.
   The first attempt stops at `E_REDIRECT` and shows the callback Grok uses; put that exact URL in `GROK_REDIRECT_URIS` and deploy again.
   Never register a wildcard or a callback Grok did not show.
4. Release builds of `devot-notes/devot` use `https://grok.devot.online` (`.github/workflows/release.yml`); a fork's release builds have no origin, so Grok stays off. The repository variable `DEVOT_GROK_ORIGIN` overrides both.
   For a debug build, deploy a separate Worker and database with `LINK_SCHEME = "devot-dev"`.
5. Verify authorization, delivery to the chosen notebook, collection while the Mac was asleep, and revocation in Grok Bot before submitting to the [Marketplace](https://x.ai/bot/marketplace/submit-a-plugin).
   Configure the optional macOS release variable `DEVOT_GROK_PLUGIN_ID` only after Grok assigns the listing ID; it enables the reverse link from Devot Settings.

Before retiring or changing the origin, disconnect devices while the old origin is still configured and confirm revocation there; removing the build variable is not revocation.
Pairing requests are limited per address by the `AUTHORIZE_PER_ADDRESS` rate limit, and at most 16,384 pairings can be in progress at once, which one address cannot fill: its limit lets through about 50 in a pairing's five minutes (the limit counts approximately, per location).

## Developer pilot only

The original single-user tunnel below is for development and does not test Marketplace OAuth.

1. Install Devot on the Mac and turn on **Allow AI Tools** with read/write access in **Settings > Integrations**.
2. From the repository, with Node 24+, pnpm and cloudflared installed, run `pnpm install` and `pnpm grok:connect`.
3. Pick an AI-enabled notebook or enter `+` to create a dedicated **X Reading** notebook.
4. Once the HTTPS endpoint answers, setup opens Grok Bot and copies its URL.
   Open **Connect apps > Add a custom connector**, name it **Devot Reading Inbox**, choose **Remote HTTPS** and paste the URL.
   Return to the terminal and press Return to copy the authorization value.
   Under **HTTP headers**, add the key `Authorization`, paste its value and choose **Add plugin**.
5. Ask Grok to find a public X post on a topic you follow and use **save_article** to collect it.
   Ask a fresh Devot-connected agent to search **X Reading** by topic and cite the source.
   Once the result looks right, give Grok a schedule, interests, source accounts or community links, and an article limit.

The receipt reports `saved` or `already_collected` with the Devot note ID.
The note includes the article and discovery links, what Grok actually read, its summary and why it chose the article.
After an interrupted write, the connector reconciles its local receipt against the capture marker in the notebook.
If the result remains ambiguous it reports `E_CAPTURE_UNCONFIRMED` for manual inspection.

## Keep a scheduled connection

The default Quick Tunnel and generated authorization value last for this run.
Keep the terminal open during the pilot.
Restarting setup with a Quick Tunnel requires updating the Grok connection.

For a persistent endpoint, point a named HTTPS tunnel at `http://127.0.0.1:27485` and have it send the origin Host header `localhost`.
Supply its full HTTPS `/mcp` URL in `DEVOT_INBOX_URL`, the notebook ID in `DEVOT_INBOX_ID`, and a dedicated random secret in `DEVOT_INBOX_TOKEN` from your service's secret store.
Use `Authorization: Bearer <connector token>` in Grok.
The connector runs in the signed-in user's session alongside Devot; `DEVOT_INBOX_PORT` overrides the origin port.
Stopping it disconnects remote access.
For an unconfirmed pilot capture, stop every pilot instance and restart Devot so the old request cannot still be running.
Check all notebooks and Trash for the original article, including moved or edited notes.
Only if it is genuinely missing, run `node connectors/grok/setup.js --recover '<original article URL>'`, select the original notebook, and confirm locally; then restart the connector and retry.
Recovery cannot release a completed receipt or a reservation with a matching search result.
Rotate the dedicated token and restart to revoke a previous credential.

## Verify

Run `pnpm --filter @devot/grok-reading-inbox test` for the gateway Worker in workerd, MCP discovery, authentication, scoped capture, duplicate delivery and recovery tests.
With the live connector token in `DEVOT_INBOX_TOKEN`, run `node connectors/grok/smoke.js <https-endpoint> <article.json>` to save an article, repeat the delivery and read the note from a separate Devot client.
The JSON file takes the fields advertised by the save_article tool.
