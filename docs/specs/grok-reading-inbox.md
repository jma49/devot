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

1. In Devot, the owner selects an existing AI-enabled notebook, for example “X Reading”, and authorizes this connector to add articles there.
2. In Grok Bot, the owner connects the HTTPS endpoint and configures sources, interests, schedule, time zone and an optional maximum number of articles per run.
3. Grok tests the selection once before scheduling it.
   An example instruction is “Every weekday at 08:00 Pacific, review the public posts from these communities and accounts since the last successful run and save up to three articles about local-first software; include why each is worth reading.”
   A run with no relevant articles creates zero notes.
4. The reader sees each saved article as an ordinary note, can edit it, and can ask a connected agent to retrieve it by title, topic or notebook.
5. The run summary distinguishes saved, already collected, inaccessible sources and failed deliveries, so the reader can tell an empty reading list from a failed run.

## Article capture

| Information   | Requirement                                                                                                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity      | Use the original article URL when available, otherwise the canonical X post URL. Preserve the discovery post URL separately when a post links to another site.                                |
| Provenance    | Save the title, author when known, source account or community when known, and capture time. Preserve publication time when available.                                                        |
| Reading value | Save a concise summary, the reason it matches the reader's interests and the terms a reader would use to find it later, in searchable Markdown.                                               |
| Coverage      | Record whether Grok read the article or only the discovery post. If the article is unavailable, attribute the summary to the post and retain the source link.                                 |
| Receipt       | Report saved only after Devot commits the note. Return the note ID on success. A repeated delivery to the same inbox returns an already-collected result without changing the reader's edits. |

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
A sleeping or unreachable Mac yields a retryable delivery failure.
The online pilot requires the routine to retry outstanding articles on a later run or identify them for manual retry.
Offline queuing would require a separate decision about storage, retention and encryption of articles awaiting delivery.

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
| Offline recovery     | Put the Mac offline before delivery. The run reports the article as unsaved. Bring the Mac online and retry; one note appears.                                                                                                                                        |
| Shared recall        | Start a fresh Claude conversation without the original chat or link. Ask by topic. Claude finds the note and cites the original URL. Repeat with Antigravity and record which access method worked.                                                                   |
| File access          | Enable the mirror in a test library. An agent granted the reading subfolder can find the same title and source URL in its Markdown file.                                                                                                                              |

## Distribution after the pilot

The first release decision follows a successful scheduled capture and independent retrieval from a fresh agent session.
For broader distribution, design guided pairing and revocation so each reader can connect their own library without operating a tunnel.
Submit the tested connector to the Grok Bot Marketplace with its endpoint or public repository, publisher information, logo, description and reproducible review instructions.
Marketplace approval is a separate distribution milestone.
See the [official submission form](https://x.ai/bot/marketplace/submit-a-plugin).
