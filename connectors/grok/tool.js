import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { articleSchema } from './article.js'

/** The one MCP tool both the developer pilot and the hosted gateway serve. */
export function captureServer(capture) {
  const server = new McpServer({ name: 'Devot Reading Inbox', version: '1' })
  server.registerTool(
    'save_article',
    {
      title: 'Save article to Devot',
      description:
        'Save a relevant article to the reading notebook selected by its owner. Devot saves it at once, or keeps it encrypted until the owner’s Mac collects it (status queued). Repeat submissions preserve the existing note.',
      inputSchema: articleSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (article) => {
      const result = await capture(article)
      return { content: [{ type: 'text', text: JSON.stringify(result) }] }
    },
  )
  return server
}
