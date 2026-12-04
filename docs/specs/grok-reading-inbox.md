# Grok reading inbox and shared agent access

Personal pilot requirements and [connector setup](../../connectors/grok/README.md).

A reader tells Grok Bot which X communities, accounts and topics to follow.
Grok selects relevant articles and saves each one to a Devot notebook chosen by the reader.
Days later, the reader can open a fresh Claude conversation, describe an article by topic, and get its findings and original link from Devot without copying the Grok conversation.
The saved, editable note is the unit of shared memory.

## What exists today

Devot already offers notebook-scoped search and reading through local MCP, and its local bridge can create Markdown notes through the running app.
The existing create tool takes a destination from its caller and carries no idempotency guarantee.
The Grok connector exposes a remote capture operation bound to a destination selected by the owner.
See the [AI spec](ai.md), [bridge decision](../adr/0012-mcp-through-a-bridge-in-the-app.md) and [current tool definitions](../../src-tauri/mcp/tools.json).

Grok Bot supports public X search, recurring routines and custom remote HTTPS connectors.
Its command connectors execute on the Bot's computer, while the Devot bridge needs the user's Mac.
Coverage of a particular X Community and unattended use of the capture tool must be tested with the intended account.
See [Grok Bot apps and X access](https://docs.x.ai/grok-bot/computer-and-apps) and [routines](https://docs.x.ai/grok-bot/skills-routines-and-automations).

## Reader workflow

1. In Grok Bot, the owner adds Devot and follows Authorize to the Mac; in Devot the owner selects an existing AI-enabled notebook, for example “X Reading”, and allows the connector to add articles there.
2. Back in Grok Bot, the owner configures sources, interests, schedule, time zone and an optional maximum number of articles per run.
3. Grok tests the selection once before scheduling it.
   An example instruction is “Every weekday at 08:00 Pacific, review the public posts from these communities and accounts since the last successful run and save up to three articles about local-first software; include why each is worth reading.”
   A run with no relevant articles creates zero notes.
4. The reader sees each saved article as an ordinary note, can edit it, and can ask a connected agent to retrieve it by title, topic or notebook.
5. The run summary distinguishes saved, already collected, inaccessible sources and failed deliveries, so the reader can tell an empty reading list from a failed run.

## Article capture

| Information   | Requirement                                                                                                                                                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity      | Use the original article URL when available, otherwise the canonical X post URL. Preserve the discovery post URL separately when a post links to another site.                                                                                                            |
| Provenance    | Save the title, author when known, source account or community when known, and capture time. Preserve publication time when available.                                                                                                                                    |
| Reading value | Save a concise summary, the reason it matches the reader's interests and the terms a reader would use to find it later, in searchable Markdown.                                                                                                                           |
| Coverage      | Record whether Grok read the article or only the discovery post. If the article is unavailable, attribute the summary to the post and retain the source link.                                                                                                             |
| Receipt       | The pilot reports saved only after Devot commits the note and returns its ID; the hosted inbox reports queued once the sealed article is stored. A repeated delivery to the same inbox returns an already-collected or queued result without changing the reader's edits. |

The destination is bound by notebook ID so renaming the notebook preserves the connection.
For duplicate detection, normalize the source URL using the [Web Clipper's tracking-parameter rules](web-clipper.md), preserving parameters that identify different articles.
Concurrent deliveries and a retry after a lost response must leave one note in the selected inbox.
A repeat after the reader moved or trashed a note must respect that decision and must not reveal its new location.

## Connection, permissions and availability

The pilot uses an authenticated HTTPS MCP endpoint reachable from Grok Bot and a Mac running Devot.
A manually configured endpoint is sufficient for the pilot.
The connector offers one operation to save an article and takes no notebook selector from Grok.
Possession of its credential grants no search, read, update, trash or notebook-listing access.
The local bridge credential stays on the Mac.

Devot enforces the bound notebook, current AI access, write mode and licence at commit time through its existing write path.
A deleted notebook or withdrawn permission stops delivery and requires owner action before collection resumes.
Revoking the connector invalidates its credential without changing previously saved notes or the owner's local MCP connections.
With the developer pilot, a sleeping or unreachable Mac yields a retryable delivery failure, and the routine retries outstanding articles on a later run or identifies them for manual retry.
The hosted inbox keeps them sealed for the Mac instead (below).

## How other agents use the collection

Claude can use Devot's existing local MCP connection to search the selected notebook with search_notes and open a match with read_note.
The note must contain enough provenance to cite the article and distinguish the author's claims from Grok's selection rationale.
Antigravity is a target reader; record the supported connection method and actual retrieval result before claiming compatibility.

For agents that work with files, the existing [Markdown mirror](markdown-mirror.md) gives the reader a local folder containing notebook subfolders and Markdown files.
A reader who wants file access can grant a compatible agent access to the reading subfolder through that agent's workspace controls.
The mirror covers the library and uses filesystem permissions; Devot's MCP notebook grants apply only to MCP calls.
The pilot can demonstrate this path with read access and external edit read-back disabled.

## End-to-end acceptance

| Scenario             | Observable result                                                                                                                                                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scheduled collection | With the Mac online and the connector authorized, a scheduled routine finds a known relevant public post from the configured source and saves its article in the chosen notebook without a per-item prompt. The note contains its provenance and selection rationale. |
| Community coverage   | Check a known post in the reader's specific X Community. If the Bot cannot access that source, the run identifies it and reports partial coverage.                                                                                                                    |
| Lost acknowledgement | Submit the same article concurrently and retry after a lost response, including a URL with tracking parameters. Exactly one note exists and a later retry preserves a manual edit.                                                                                    |
| Permission change    | Revoke the connection, disable AI access, or set Devot to read-only during a run. Subsequent writes fail with an actionable reason and no fallback notebook receives the article.                                                                                     |
| Offline recovery     | Put the Mac to sleep before delivery. The run reports the article as queued. Wake the Mac and open Devot; one note appears, and a repeat delivery adds none.                                                                                                          |
| Shared recall        | Start a fresh Claude conversation without the original chat or link. Ask by topic. Claude finds the note and cites the original URL. Repeat with Antigravity and record which access method worked.                                                                   |
| File access          | Enable the mirror in a test library. An agent granted the reading subfolder can find the same title and source URL in its Markdown file.                                                                                                                              |

## Accountless Marketplace connection

The Marketplace build uses a fixed Devot-operated HTTPS origin and a pre-registered Grok OAuth client, not the pilot tunnel or a user-managed bearer token.
The origin is pinned at build time and the macOS Settings entry stays hidden in builds without it.
The gateway is a Cloudflare Worker with a D1 database at `grok.devot.online`.
It handles the MCP authorization-code flow with S256 PKCE, one registered HTTPS callback, the `article:save` scope and the `/mcp` resource.
The authorization page opens an opaque single-use request in Devot on the same Mac.
The gateway's browser pages (authorization, expired link, unregistered callback) wear the devot.online hero (night sky, Fraunces headline with an accent line, one pill action) from same-origin assets in `connectors/grok/page.js`, in English or Simplified Chinese by the browser's language.
The Fraunces fonts ship with the Worker under their OFL licence, so the pages load nothing from another origin.
Opening the link does not grant anything: the reader chooses an AI-enabled notebook and presses Allow in Settings.
Devot returns the approval to the original browser, which must still hold the secure, HTTP-only request cookie before the gateway will redirect to Grok.
Requests expire after five minutes, codes are single-use, access tokens last fifteen minutes and rotating refresh tokens expire after thirty days without renewal.
The Mac keeps a separate device credential in its Keychain and never receives the OAuth tokens.
The gateway is an encrypted store-and-forward inbox, so the Mac does not have to be awake when Grok runs.
On Allow, the Mac makes an X25519 key pair, keeps the secret with the grant in its Keychain and gives the gateway only the public key.
Each article is sealed to that key as it arrives (`connectors/grok/seal.js`: a one-time X25519 key, HKDF-SHA256, AES-256-GCM) and stored only as ciphertext.
The gateway reads the article in memory while it seals it, as any HTTPS endpoint Grok can call must; it never writes plaintext, and it cannot open what it stored.
Besides sealed articles, it persists credential digests, expiry times and a digest of each article's source for deduplication, not notebook names or a copy of the note library.
Grok's call answers `queued` once the sealed article is stored; a repeat while it waits stores nothing new.
A Mac holds at most 200 waiting articles (`E_INBOX_FULL` beyond that), and an article not collected within seven days is deleted, by an hourly sweep.
An article the Mac could not save stays waiting and is tried again on every pull; Settings says so beside the count, and the log carries the code (`W_GROK_CAPTURE`), so an article that can never be saved (one too large, say) does not wait unexplained.
The Mac collects at launch, when a main window comes to the front (at most once a minute) and every 15 minutes while Devot runs, 20 articles a request; it keeps no connection open in between.
A pull answers at most 256 KiB of sealed articles, or one article when that alone is larger, so it stays within the Mac's 1 MiB response limit.
A Mac grant saved before sealing has no key, so the Mac revokes it and the owner pairs again.
It opens each article (`grok_seal.rs`), binds the destination locally, saves through the licensed, notebook-scoped write path and then acknowledges, and the gateway deletes what was acknowledged.
An article that fails to save stays for the next collection, and Settings shows how many wait.
The Mac keeps receipts across restarts to reconcile ambiguous writes without repeating them, so an acknowledgement lost after a save leaves one note.
A refusal that says nothing was saved (read-only access, AI tools off, no licence, a quit, a core still starting, a busy store) drops the receipt, so the next collection saves the article; any other failure keeps it and is recovered by the article's marker.
Failures back off from 5 seconds to 15 minutes; a consent or disconnect ends the wait at once.
Disconnecting in Devot stops local acceptance before contacting the gateway and persists a pending revocation for retry if offline; revoking the grant deletes its waiting articles.
The first hosted version supports one grant per Mac, and does not transfer grants between devices.
Mac and hosted setup details are in the [connector runbook](../../connectors/grok/README.md).

## Distribution after the pilot

The first release decision follows a successful scheduled capture and independent retrieval from a fresh agent session.
Before submission, verify the hosted authorization callback, background delivery, refresh and revocation in Grok Bot with a release-candidate build and a clean library.
Submit the tested connector to the Grok Bot Marketplace with its endpoint or public repository, publisher information, logo, description and reproducible review instructions.
Marketplace approval is a separate distribution milestone.
See the [official submission form](https://x.ai/bot/marketplace/submit-a-plugin).
