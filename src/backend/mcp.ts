import { tools, validate, type Command, type Answer } from '../mcp/tools'
import { version } from '../../package.json'

const versions = ['2025-11-25', '2025-06-18', '2025-03-26']
const maxBytes = 64 * 1024
// Never reuse bridge IDs, even when a client reuses RPC IDs or the user restarts MCP.
let nextId = 0

type Id = string | number
type Pending = { id: number; rpcId: Id; finish(response: Response): void }

export interface McpEndpoint {
  url: string
  token: string
  fetch(request: Request): Promise<Response>
  answer(id: number, answer: Answer): void
  close(): void
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function json(data: object, status = 200) {
  return Response.json({ jsonrpc: '2.0', ...data }, { status, headers: { 'Cache-Control': 'no-store' } })
}

function error(id: Id | null, code: number, message: string, status = 200) {
  return json({ id, error: { code, message } }, status)
}

function toolResult(id: Id, { text, image, error }: Answer) {
  const content: object[] = [{ type: 'text', text }]
  if (image) content.push({ type: 'image', mimeType: 'image/png', data: image })
  return json({ id, result: { content, isError: !!error } })
}

function authorized(header: string | null, token: string) {
  const value = header?.match(/^Bearer +([^ ]+)$/i)?.[1]
  if (value?.length !== token.length) return false
  let difference = 0
  for (let i = 0; i < token.length; i++) difference |= value.charCodeAt(i) ^ token.charCodeAt(i)
  return difference === 0
}

// Count bytes as they arrive, including for chunked requests without a Content-Length.
async function readMessage(request: Request, stop: AbortSignal): Promise<unknown> {
  const length = request.headers.get('content-length')
  if (length !== null && !/^\d+$/.test(length)) return new Response(null, { status: 400 })
  if (Number(length) > maxBytes) return new Response(null, { status: 413 })
  const reader = request.body?.getReader()
  if (!reader) return error(null, -32700, 'Empty body', 400)
  const cancel = () => {
    void reader.cancel()
  }
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    cancel()
  }, 5000)
  stop.addEventListener('abort', cancel)
  // txiki.js may supply a null signal for requests received by tjs.serve.
  request.signal?.addEventListener('abort', cancel)
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let bytes = 0
    let text = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBytes) {
        cancel()
        return new Response(null, { status: 413 })
      }
      text += decoder.decode(value, { stream: true })
    }
    if (timedOut) return new Response(null, { status: 408 })
    if (length !== null && Number(length) !== bytes) return new Response(null, { status: 400 })
    return JSON.parse(text + decoder.decode())
  } catch {
    return error(null, -32700, 'Parse error', 400)
  } finally {
    clearTimeout(timeout)
    stop.removeEventListener('abort', cancel)
    request.signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

export function createMcp(port: number, push: (data: { id: number; command: Command }) => void): McpEndpoint {
  const host = `127.0.0.1:${port}`
  const origin = `http://${host}`
  const url = `${origin}/mcp`
  const token = crypto.randomUUID()
  const stop = new AbortController()
  let pending: Pending | undefined

  function call(rpcId: Id, params: Record<string, unknown>, signal: AbortSignal) {
    const { name, arguments: args = {} } = params
    if (typeof name !== 'string' || !object(args)) return error(rpcId, -32602, 'Malformed tool call')
    let command: Command
    try {
      command = validate(name, args)
    } catch (cause) {
      if (!tools.some((tool) => tool.name === name)) return error(rpcId, -32602, 'Unknown tool')
      return toolResult(rpcId, {
        text: cause instanceof Error ? cause.message : 'Invalid tool input',
        error: true,
      })
    }
    if (pending) return error(rpcId, -32000, 'Canvas busy; wait for the previous tool call')
    const { promise, resolve } = Promise.withResolvers<Response>()
    const id = ++nextId
    const cancel = () => finish(new Response(null, { status: 204 }))
    const timeout = setTimeout(() => finish(error(rpcId, -32001, 'Canvas timed out')), 30000)
    function finish(response: Response) {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
      pending = undefined
      resolve(response)
    }
    signal?.addEventListener('abort', cancel)
    pending = { id, rpcId, finish }
    try {
      push({ id, command })
    } catch {
      finish(error(rpcId, -32603, 'Cannot reach the canvas'))
    }
    return promise
  }

  async function fetch(request: Request) {
    const { headers, signal } = request
    const source = headers.get('origin')
    if (headers.get('host') !== host || (source !== null && source !== origin)) {
      return new Response(null, { status: 403 })
    }
    if (request.url !== url) return new Response(null, { status: 404 })
    if (!authorized(headers.get('authorization'), token)) {
      return new Response(null, { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="Misometric"' } })
    }
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
    const protocol = headers.get('mcp-protocol-version')
    if (protocol !== null && !versions.includes(protocol)) return new Response(null, { status: 400 })
    const accept = headers
      .get('accept')
      ?.toLowerCase()
      .split(',')
      .map((part) => part.split(';', 1)[0].trim())
    if (!accept?.includes('application/json') || !accept.includes('text/event-stream')) {
      return new Response(null, { status: 406 })
    }
    if (headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      return new Response(null, { status: 415 })
    }
    if (stop.signal.aborted || signal?.aborted) return new Response(null, { status: 503 })
    const message = await readMessage(request, stop.signal)
    if (stop.signal.aborted || signal?.aborted) return new Response(null, { status: 503 })
    if (message instanceof Response) return message
    if (!object(message) || message.jsonrpc !== '2.0') return error(null, -32600, 'Invalid request', 400)
    const { id, method, params = {} } = message
    if (id !== undefined && typeof id !== 'string' && !(typeof id === 'number' && Number.isSafeInteger(id))) {
      return error(null, -32600, 'Invalid request ID', 400)
    }
    if ('result' in message || 'error' in message) {
      const failure = message.error
      const valid =
        (object(message.result) && !('error' in message)) ||
        (object(failure) &&
          Number.isInteger(failure.code) &&
          typeof failure.message === 'string' &&
          !('result' in message))
      if (valid && id !== undefined && method === undefined) return new Response(null, { status: 202 })
      return error(null, -32600, 'Invalid response', 400)
    }
    if (typeof method !== 'string' || !method || !object(params)) {
      return error(id ?? null, -32600, 'Invalid request', 400)
    }
    if (id === undefined) {
      if (method === 'notifications/cancelled' && pending && params.requestId === pending.rpcId) {
        pending.finish(new Response(null, { status: 204 }))
      }
      return new Response(null, { status: 202 })
    }
    switch (method) {
      case 'initialize': {
        const { protocolVersion, clientInfo, capabilities } = params
        if (
          typeof protocolVersion !== 'string' ||
          !object(capabilities) ||
          !object(clientInfo) ||
          typeof clientInfo.name !== 'string' ||
          typeof clientInfo.version !== 'string'
        ) {
          return error(id, -32602, 'Expected protocolVersion, capabilities and clientInfo')
        }
        return json({
          id,
          result: {
            protocolVersion: versions.includes(protocolVersion) ? protocolVersion : versions[0],
            capabilities: { tools: {} },
            serverInfo: { name: 'misometric', version },
          },
        })
      }
      case 'ping':
        return json({ id, result: {} })
      case 'tools/list':
        if (params.cursor !== undefined) return error(id, -32602, 'Invalid cursor')
        return json({ id, result: { tools } })
      case 'tools/call':
        return call(id, params, signal)
      default:
        return error(id, -32601, 'Method not found')
    }
  }

  return {
    url,
    token,
    fetch,
    answer(id: number, answer: Answer) {
      if (pending && pending.id === id) pending.finish(toolResult(pending.rpcId, answer))
    },
    close() {
      stop.abort()
      pending?.finish(new Response(null, { status: 503 }))
    },
  }
}
