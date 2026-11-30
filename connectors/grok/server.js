import { timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { captureServer } from './tool.js'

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

function mountCapture(app, forRequest) {
  app.post('/mcp', async (req, res) => {
    const server = captureServer(forRequest(req))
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
