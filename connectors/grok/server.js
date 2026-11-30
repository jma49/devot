import { timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { articleSchema } from './inbox.js'

export async function startServer({ token, capture, port }) {
  const app = createMcpExpressApp()
  const expected = Buffer.from('Bearer ' + token)
  app.use('/mcp', (req, res, next) => {
    const auth = Buffer.from(req.headers.authorization ?? '')
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
      return res.set('WWW-Authenticate', 'Bearer').sendStatus(401)
    }
    next()
  })
  mountCapture(app, () => capture)
  const listener = app.listen(port, '127.0.0.1')
  await once(listener, 'listening')
  return listener
}

export function mountCapture(app, forRequest) {
  app.post('/mcp', async (req, res) => {
    const server = new McpServer({ name: 'Devot Reading Inbox', version: '1' })
    server.registerTool(
      'save_article',
      {
        title: 'Save article to Devot',
        description:
          'Save a relevant article to the reading notebook selected by its owner. Devot saves it at once, or keeps it encrypted until the owner\u2019s Mac collects it (status queued). Repeat submissions preserve the existing note.',
        inputSchema: articleSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      async (article) => {
        const result = await forRequest(req)(article)
        return { content: [{ type: 'text', text: JSON.stringify(result) }] }
      },
    )
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    res.on('close', () => {
      void server.close()
    })
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  })
  app.all('/mcp', (_req, res) => res.set('Allow', 'POST').sendStatus(405))
}
