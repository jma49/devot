import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

export async function openDevot() {
  const client = new Client({ name: 'Grok Bot', version: '1' })
  const launcher = fileURLToPath(new URL('../../src-tauri/mcp/devot-mcp.sh', import.meta.url))
  await client.connect(
    new StdioClientTransport({
      command: '/bin/sh',
      args: [launcher],
      stderr: 'ignore',
    }),
  )
  return {
    close: () => client.close(),
    async call(name, args) {
      const result = await client.callTool({ name, arguments: args })
      const text = result.content[0]?.text
      if (result.isError) throw new Error(text)
      return JSON.parse(text)
    },
  }
}
