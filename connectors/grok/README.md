# Devot Reading Inbox for Grok Bot

Collect articles from X into one Devot notebook and retrieve them from another agent.
The Mac, the connector and Devot must be available when a routine runs.

## Connect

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
Rotate the dedicated token and restart to revoke a previous credential.

## Verify

Run `pnpm --filter @devot/grok-reading-inbox test` for MCP discovery, authentication, scoped capture, duplicate delivery and recovery tests.
With the live connector token in `DEVOT_INBOX_TOKEN`, run `node connectors/grok/smoke.js <https-endpoint> <article.json>` to save an article, repeat the delivery and read the note from a separate Devot client.
The JSON file takes the fields advertised by the save_article tool.
