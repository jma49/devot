import { ProductMark, type MarkName } from '../icons/ProductMark'
import { productOf, type WriterRef } from '../authorshipLabels'
import { Icon } from '../icons/Icon'

const clients: ReadonlyMap<string, MarkName> = new Map([
  ['grok bot', 'grok'],
  ['grok', 'grok'],
  ['claude', 'claude'],
  ['claude code', 'claude'],
  ['claude desktop', 'claude'],
  ['codex', 'codex'],
  ['antigravity', 'antigravity'],
  ['antigravity-cli', 'antigravity'],
  ['gemini', 'gemini'],
  ['gemini-cli', 'gemini'],
  ['cursor', 'cursor'],
  ['cursor-vscode', 'cursor'],
])

export function AgentIcon({ writer }: { writer: WriterRef }) {
  const product = productOf(writer)
  const mark =
    product === 'claudeCode' || product === 'claudeDesktop'
      ? 'claude'
      : (product ??
        (writer.kind === 'mcp' ? clients.get(writer.name.trim().toLowerCase()) : undefined))
  if (!mark) return <Icon name="notebook.ai" size="md" />
  return <ProductMark name={mark} />
}
