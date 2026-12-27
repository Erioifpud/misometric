import { expect, it, vi } from 'vitest'
import type { Command } from '../mcp/tools'
import { createMcp } from './mcp'

const ping = { jsonrpc: '2.0', id: 0, method: 'ping' }
const preview = { jsonrpc: '2.0', id: 'shot', method: 'tools/call', params: { name: 'preview' } }

function connect() {
  type Delivery = { id: number; command: Command }
  let next = Promise.withResolvers<Delivery>()
  const endpoint = createMcp(54231, (data) => next.resolve(data))
  const headers = {
    host: new URL(endpoint.url).host,
    authorization: `Bearer ${endpoint.token}`,
    accept: 'application/json, text/event-stream',
    'content-type': 'application/json; charset=utf-8',
  }
  function request(init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {}) {
    const options = {
      method: 'POST',
      duplex: 'half' as const,
      ...init,
      headers: { ...headers, ...init.headers },
    }
    return endpoint.fetch(new Request(endpoint.url, options))
  }
  function post(message: object, signal?: AbortSignal) {
    return request({ body: JSON.stringify(message), signal })
  }
  async function start(signal?: AbortSignal) {
    const response = post(preview, signal)
    const data = await next.promise
    next = Promise.withResolvers<Delivery>()
    return { ...data, response }
  }
  return { endpoint, request, post, start }
}

it.each([
  ['2025-11-25', '2025-11-25'],
  ['2025-06-18', '2025-06-18'],
  ['2025-03-26', '2025-03-26'],
  ['2099-01-01', '2025-11-25'],
])('协商 MCP 版本 %s，不要求会话 ID', async (protocolVersion, negotiated) => {
  const { post, request } = connect()
  const init = await post({
    ...ping,
    method: 'initialize',
    params: { protocolVersion, capabilities: {}, clientInfo: { name: 'client', version: '1' } },
  })
  expect(init.headers.get('content-type')).toMatch(/^application\/json/)
  expect(init.headers.has('mcp-session-id')).toBe(false)
  expect(await init.json()).toMatchObject({
    jsonrpc: '2.0',
    id: 0,
    result: { protocolVersion: negotiated, capabilities: { tools: {} } },
  })
  const ack = await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
  expect(ack.status).toBe(202)
  expect(await ack.text()).toBe('')
  const list = await request({
    headers: { 'mcp-protocol-version': negotiated },
    body: JSON.stringify({ ...ping, method: 'tools/list' }),
  })
  expect(await list.json()).toMatchObject({
    result: {
      tools: expect.arrayContaining([
        expect.objectContaining({ name: 'preview' }),
        expect.objectContaining({ name: 'adjust_view' }),
      ]),
    },
  })
})

it('只接受本机同源且带有效令牌的 MCP 请求', async () => {
  const { endpoint, request } = connect()
  const body = JSON.stringify(ping)
  const origin = new URL(endpoint.url).origin
  expect(await (await request({ headers: { origin }, body })).json()).toEqual({
    jsonrpc: '2.0',
    id: 0,
    result: {},
  })
  const untrusted: Record<string, string>[] = [
    { host: 'attacker.invalid:54231' },
    { origin: 'null' },
    { origin: `${origin}1` },
  ]
  for (const headers of untrusted) {
    expect((await request({ headers, body })).status).toBe(403)
  }
  const denied = await request({ headers: { authorization: `Bearer ${connect().endpoint.token}` }, body })
  expect(denied.status).toBe(401)
  expect(denied.headers.get('www-authenticate')).toMatch(/^Bearer/)
  expect((await request({ headers: { authorization: '' }, body })).status).toBe(401)
  const get = await request({ method: 'GET' })
  expect(get.status).toBe(405)
  expect(get.headers.get('allow')).toBe('POST')
  expect((await request({ headers: { 'mcp-protocol-version': 'unknown' }, body })).status).toBe(400)
  expect((await request({ headers: { 'content-type': 'text/plain' }, body })).status).toBe(415)
  expect((await request({ headers: { accept: 'text/event-stream' }, body })).status).toBe(406)
})

it('拒绝无效 JSON、批处理和错误的 RPC 结构，不把通知当作工具调用执行', async () => {
  const { request, post } = connect()
  const malformed = await request({ body: '{' })
  expect(malformed.status).toBe(400)
  expect(await malformed.json()).toMatchObject({ id: null, error: { code: -32700 } })
  for (const invalid of [[preview], { ...preview, id: null }, { ...preview, params: [] }]) {
    expect(await (await post(invalid)).json()).toMatchObject({ error: { code: -32600 } })
  }
  expect((await post({ ...preview, id: undefined })).status).toBe(202)
  expect((await post({ jsonrpc: '2.0', id: 2, result: {} })).status).toBe(202)
  expect(await (await post({ ...ping, method: 'unknown' })).json()).toMatchObject({
    id: 0,
    error: { code: -32601 },
  })
  expect(await (await post({ ...preview, params: { name: 'unknown' } })).json()).toMatchObject({
    error: { code: -32602 },
  })
  const invalid = await post({
    ...preview,
    params: { name: 'adjust_view', arguments: { background: 'red' } },
  })
  expect(await invalid.json()).toMatchObject({ result: { isError: true } })
})

it('限制声明和实际字节数，不执行超时请求中尚未读完的有效 JSON', async () => {
  const { request } = connect()
  expect((await request({ headers: { 'content-length': '1000000' }, body: '{}' })).status).toBe(413)
  expect((await request({ body: JSON.stringify({ ...ping, id: '色'.repeat(30000) }) })).status).toBe(413)
  vi.useFakeTimers()
  try {
    const slow = request({
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(JSON.stringify(ping)))
        },
      }),
    })
    await vi.advanceTimersByTimeAsync(5000)
    expect((await slow).status).toBe(408)
  } finally {
    vi.useRealTimers()
  }
})

it('串行调度画布工具，保持客户端请求 ID 并将 PNG 作为图像返回', async () => {
  const { start, post, endpoint } = connect()
  const { id, command, response } = await start()
  expect(command).toEqual({ name: 'preview', args: {} })
  const busy = await post({ ...preview, id: 42 })
  expect(await busy.json()).toMatchObject({ id: 42, error: { code: -32000 } })
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII='
  endpoint.answer(id, { text: '画布', image })
  expect(await (await response).json()).toEqual({
    jsonrpc: '2.0',
    id: 'shot',
    result: {
      isError: false,
      content: [
        { type: 'text', text: '画布' },
        { type: 'image', mimeType: 'image/png', data: image },
      ],
    },
  })
})

it('取消后可复用 RPC ID；忽略旧响应和无关的取消通知', async () => {
  const { start, post, endpoint } = connect()
  const first = await start()
  const cancel = (requestId: string) =>
    post({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } })
  expect((await cancel('shot')).status).toBe(202)
  expect((await first.response).status).toBe(204)
  const second = await start()
  await cancel('unrelated')
  endpoint.answer(first.id, { text: 'stale' })
  endpoint.answer(second.id, { text: 'No scene', error: true })
  expect(await (await second.response).json()).toMatchObject({
    id: 'shot',
    result: { isError: true, content: [{ type: 'text', text: 'No scene' }] },
  })
})

it('客户端中断、画布超时和关闭服务都能释放等待中的调用', async () => {
  const { start, post, endpoint } = connect()
  const controller = new AbortController()
  const aborted = await start(controller.signal)
  controller.abort()
  expect((await aborted.response).status).toBe(204)
  vi.useFakeTimers()
  try {
    const timedOut = await start()
    await vi.advanceTimersByTimeAsync(30000)
    expect(await (await timedOut.response).json()).toMatchObject({ error: { code: -32001 } })
  } finally {
    vi.useRealTimers()
  }
  const active = await start()
  endpoint.close()
  expect((await active.response).status).toBe(503)
  expect((await post(preview)).status).toBe(503)
})
