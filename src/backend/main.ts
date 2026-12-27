import type { Answer } from '../mcp/tools'
import { createMcp, type McpEndpoint } from './mcp'

type Server = { port: number; close(): Promise<void> }
declare const tjs: {
  serve(options: {
    listenIp: string
    port: number
    fetch(request: Request): Promise<Response> | Response
  }): Server
}

let active: { server: Server; endpoint: McpEndpoint } | undefined

export function init(app: { win: { setMinSize(width: number, height: number): void } }) {
  app.win.setMinSize(860, 560)
}

function mcpStop() {
  const current = active
  active = undefined
  current?.endpoint.close()
  return current?.server.close()
}

export const api = {
  mcpStart(_: unknown, app: { push(event: string, data: unknown): void }) {
    const server =
      active?.server ??
      tjs.serve({
        listenIp: '127.0.0.1',
        port: 0,
        fetch: (request) => active?.endpoint.fetch(request) ?? new Response(null, { status: 503 }),
      })
    const endpoint = createMcp(server.port, (data) => app.push('mcpCommand', data))
    active?.endpoint.close()
    active = { server, endpoint }
    return { url: endpoint.url, token: endpoint.token }
  },
  mcpStop,
  mcpAnswer({ id, answer }: { id: number; answer: Answer }) {
    active?.endpoint.answer(id, answer)
  },
}

export function onQuit() {
  return mcpStop()
}
