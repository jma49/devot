// Revising a selected part of a note: what an agent is handed, whichever way the request goes (docs/specs/revising.md).

export interface RevisionLabels {
  intro: (noteId: string) => string
  selection: string
  request: string
  tools: string
}

export interface RevisionRequest {
  noteId: string
  selection: string
  request: string
}

/** A prompt for an agent with Devot's MCP tools: the note to read, the part to change and the change. */
export function revisionPrompt(ask: RevisionRequest, labels: RevisionLabels): string {
  const lines = [labels.intro(ask.noteId)]
  for (const [label, text] of [
    [labels.selection, ask.selection],
    [labels.request, ask.request],
  ] as const) {
    if (text.trim()) lines.push('', `${label}:`, quote(text.trim()))
  }
  lines.push('', labels.tools)
  return lines.join('\n')
}

const quote = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n')
