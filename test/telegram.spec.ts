import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { Allowlist, ConversationQueue } from '@astra-lab-group/astra-dsh-messaging-core'
import type { CursorStore, HostPort } from '@astra-lab-group/astra-dsh-messaging-core'
import { dispatchOnce } from '@astra-lab-group/astra-dsh-messaging-core'
import { TelegramAdapter } from '../src/telegram.js'

const TOKEN = 'test-token'

interface MockState {
  readonly sent: { chat_id: string; text: string }[]
  updates: unknown[]
  rateLimitOnce?: number
}

function startMock(state: MockState): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      const url = req.url ?? ''
      const reply = (status: number, payload: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(payload))
      }
      if (url.endsWith('/getUpdates')) {
        const batch = state.updates
        state.updates = []
        reply(200, { ok: true, result: batch })
        return
      }
      if (url.endsWith('/sendMessage')) {
        if (state.rateLimitOnce !== undefined) {
          const retryAfter = state.rateLimitOnce
          state.rateLimitOnce = undefined
          reply(429, { ok: false, description: 'Too Many Requests', parameters: { retry_after: retryAfter } })
          return
        }
        const parsed = JSON.parse(body) as { chat_id: string; text: string }
        state.sent.push({ chat_id: parsed.chat_id, text: parsed.text })
        reply(200, { ok: true, result: { message_id: state.sent.length } })
        return
      }
      reply(404, { ok: false, description: 'unknown method' })
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` })
    })
  })
}

function memoryCursor(): CursorStore {
  const seen = new Map<string, number>()
  return {
    get: async (conversation) => seen.get(conversation),
    set: async (conversation, updateId) => {
      seen.set(conversation, updateId)
    },
  }
}

function host(reply: string): HostPort {
  return {
    ensureSession: async () => 'session-1',
    prompt: async () => reply,
  }
}

const update = (id: number, chatId: number, userId: number, text: string) => ({
  update_id: id,
  message: {
    message_id: id,
    date: 1_700_000_000,
    chat: { id: chatId, type: 'private' },
    from: { id: userId, is_bot: false },
    text,
  },
})

let running: Server | undefined

afterEach(() => {
  running?.close()
  running = undefined
})

describe('the Telegram adapter against a mock Bot API', () => {
  it('maps text updates, ignores bots, and answers an admitted chat once', async () => {
    const state: MockState = {
      sent: [],
      updates: [
        update(10, 555, 42, 'hello'),
        update(11, 555, 42, 'again'),
        { update_id: 12, message: { message_id: 12, date: 1, chat: { id: 555, type: 'private' }, from: { id: 7, is_bot: true }, text: 'bot says hi' } },
      ],
    }
    const mock = await startMock(state)
    running = mock.server
    const adapter = new TelegramAdapter({ token: TOKEN, baseUrl: mock.baseUrl, messageLimit: 4096 })

    const report = await dispatchOnce({
      adapter: {
        protocol: adapter.protocol,
        messageLimit: adapter.messageLimit,
        poll: async () => {
          const messages = await adapter.pollAfter(undefined)
          // mirror the offset bookkeeping the loop performs
          const last = messages.at(-1)
          if (last !== undefined) adapter.rememberOffset(last.updateId)
          return messages
        },
        send: (conversation, text) => adapter.send(conversation, text),
      },
      allowlist: new Allowlist(['42']),
      cursor: memoryCursor(),
      queue: new ConversationQueue(),
      host: host('reply text'),
    })

    expect(report).toEqual({ seen: 2, admitted: 2, deduped: 0, answered: 2 })
    expect(state.sent).toEqual([
      { chat_id: '555', text: 'reply text' },
      { chat_id: '555', text: 'reply text' },
    ])
  })

  it('chunks a long reply to the platform cap', async () => {
    const state: MockState = { sent: [], updates: [update(20, 777, 9, 'go')] }
    const mock = await startMock(state)
    running = mock.server
    const adapter = new TelegramAdapter({ token: TOKEN, baseUrl: mock.baseUrl, messageLimit: 10 })

    await dispatchOnce({
      adapter: {
        protocol: adapter.protocol,
        messageLimit: adapter.messageLimit,
        poll: () => adapter.pollAfter(undefined),
        send: (conversation, text) => adapter.send(conversation, text),
      },
      allowlist: new Allowlist(['9']),
      cursor: memoryCursor(),
      queue: new ConversationQueue(),
      host: host('abcdefghijklmnopqrstuvwxyz'),
    })

    expect(state.sent.length).toBeGreaterThan(1)
    expect(state.sent.every((entry) => entry.text.length <= 10)).toBe(true)
    expect(state.sent.map((entry) => entry.text).join('')).toBe('abcdefghijklmnopqrstuvwxyz')
  })

  it('waits for the platform rate-limit hint and retries once', async () => {
    const state: MockState = { sent: [], updates: [], rateLimitOnce: 0 } // retry_after: 0 keeps the test fast
    const mock = await startMock(state)
    running = mock.server
    const adapter = new TelegramAdapter({ token: TOKEN, baseUrl: mock.baseUrl })
    await adapter.send('555', 'hello')
    expect(state.sent).toEqual([{ chat_id: '555', text: 'hello' }])
  })

  it('refuses to construct without a token', () => {
    expect(() => new TelegramAdapter({ token: '  ' })).toThrow(/token is empty/)
  })
})
