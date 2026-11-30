import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AgentIcon } from './AgentIcon'

it.each([
  ['Grok Bot', 'grok'],
  ['claude-code', 'claudeCode'],
  ['local-agent-mode-devot', 'claude'],
  ['codex-mcp-client', 'codex'],
  ['Antigravity', 'antigravity'],
  ['agy', 'antigravity'],
  ['gemini-cli', 'gemini'],
  ['Cursor', 'cursor'],
])('draws the local %s client mark as decoration', (name, mark) => {
  const html = renderToStaticMarkup(<AgentIcon writer={{ kind: 'mcp', name }} />)
  expect(html).toContain(`data-agent-mark="${mark}"`)
  expect(html).toContain('aria-hidden="true"')
  expect(html.includes('<img')).toBe(
    ['claude', 'claudeCode', 'codex', 'antigravity'].includes(mark),
  )
})

it('keeps the generic icon for other writers and lookalike names', () => {
  for (const writer of [
    { kind: 'http', name: 'Grok Bot' },
    { kind: 'mcp', name: 'my-grok-bot' },
  ] as const) {
    const html = renderToStaticMarkup(<AgentIcon writer={writer} />)
    expect(html).not.toContain('data-agent-mark')
    expect(html).toContain('icon-md')
  }
})
