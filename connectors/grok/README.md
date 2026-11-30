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

1. Run one instance of `pnpm --filter @devot/grok-reading-inbox gateway` under Node 24+ from the installed workspace as a dedicated service user.
   Set `DEVOT_GRANTS_DB` to a private persistent SQLite file, `DEVOT_GATEWAY_ORIGIN` to the fixed HTTPS origin (no path or trailing slash), and `GROK_REDIRECT_URI` to the exact HTTPS callback registered with Grok.
   Do not guess the callback or accept wildcard redirects.
2. Terminate TLS at a reverse proxy and forward to the loopback listener on port `27486` (`PORT` overrides it).
   Preserve the public Host, limit requests and connections per IP at the edge, and disable request body, URL, query, cookie and authorization logging for these routes.
   Keep one process per database because pending OAuth requests and live device calls are process-local.
3. Set the macOS release variable `DEVOT_GROK_ORIGIN` to the same origin.
   For a debug build, use a separate gateway, database and credentials, and set the gateway's `DEVOT_LINK_SCHEME=devot-dev`.
4. Register remote HTTPS MCP at the origin's `/mcp`, client ID `grok-bot`, public client (no secret), authorization code with PKCE, scope `article:save`.
   Verify SDK discovery, authorization, delivery to the chosen notebook and revocation in Grok Bot before submitting to the [Marketplace](https://x.ai/bot/marketplace/submit-a-plugin).
   Configure the optional macOS release variable `DEVOT_GROK_PLUGIN_ID` only after Grok assigns the listing ID; it enables the reverse link from Devot Settings.

Before retiring or changing the origin, disconnect devices while the old origin is still configured and confirm revocation there; removing the build variable is not revocation.
Before listing the service, load-test the edge pairing limit from separate client addresses: one address must not exhaust the process-wide offer pool for another.
A crash between reserving a capture and creating its note can leave an unconfirmed delivery; do not clear its reservation or replay it without verifying the local library.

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

Run `pnpm --filter @devot/grok-reading-inbox test` for MCP discovery, authentication, scoped capture, duplicate delivery and recovery tests.
With the live connector token in `DEVOT_INBOX_TOKEN`, run `node connectors/grok/smoke.js <https-endpoint> <article.json>` to save an article, repeat the delivery and read the note from a separate Devot client.
The JSON file takes the fields advertised by the save_article tool.
