// Edit with AI: the presets as a submenu of the editor's menu, and the selection toolbar's Revise field sent to the AI
// provider. Either hands the selection to the window, which asks for a proposal (AiEditSheet).
import type { EditorState } from '@codemirror/state'
import type { AiEditPreset } from '../../../core/aiEdit'
import type { MenuEntry } from '../contextMenu'
import type { MessageKey } from '../i18n'

export type AiEditChoice = AiEditPreset | 'prompt'

/** The selected text the proposal is for: `from` locates it again when the proposal is accepted. */
export interface AiEditStart {
  from: number
  text: string
  choice: AiEditChoice
  /** With `choice` 'prompt': the instruction already given (the Revise field), asked at once. */
  prompt?: string
}

export type StartAiEdit = (start: AiEditStart) => void

export const aiChoiceLabel = (choice: AiEditChoice): MessageKey => `aiEdit.preset.${choice}`

const GROUPS: readonly (readonly AiEditChoice[])[] = [
  ['improve', 'proofread', 'reformat'],
  ['summarize'],
  ['bulletList', 'taskList', 'table', 'headings', 'mermaid'],
  ['prompt'],
]

export function aiMenuEntries<A extends string, T>(
  action: (choice: AiEditChoice) => A,
): MenuEntry<A, T>[][] {
  return GROUPS.map((group) =>
    group.map((choice) => ({ action: action(choice), label: aiChoiceLabel(choice) })),
  )
}

/** The main selection, or null when it is empty or only white space. */
export function aiEditSelection(state: EditorState): { from: number; text: string } | null {
  const { from, to } = state.selection.main
  const text = state.sliceDoc(from, to)
  return text.trim() === '' ? null : { from, text }
}

export function aiEditStart(state: EditorState, choice: AiEditChoice): AiEditStart | null {
  const selection = aiEditSelection(state)
  return selection && { ...selection, choice }
}
