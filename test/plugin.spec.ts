import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hostPort } from '@astra-lab-group/astra-dsh-messaging-core'
import { apply, type ContextLike, type HostLike } from '../src/plugin.js'

let running: Server | undefined

afterEach(() => {
  running?.close()
  running = undefined
})

function mockBotApi(): Promise<{ port: number; sent: Array<{ chat_id: string; text: string }> }> {
  const sent: Array<{ chat_id: string; text: string }> = []
  let delivered = false
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => {
      body += c
    })
    req.on('end', () => {
      const url = req.url ?? ''
      const reply = (payload: unknown): void => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(payload))
      }
      if (url.endsWith('/getUpdates')) {
        if (delivered) return reply({ ok: true, result: [] })
        delivered = true
        return reply({
          ok: true,
          result: [
            {
              update_id: 1,
              message: {
                message_id: 1,
                date: 1,
                chat: { id: 555, type: 'private' },
                from: { id: 42, is_bot: false },
                text: 'hello from telegram',
              },
            },
          ],
        })
      }
      if (url.endsWith('/sendMessage')) {
        const parsed = JSON.parse(body) as { chat_id: string; text: string }
        sent.push({ chat_id: parsed.chat_id, text: parsed.text })
        return reply({ ok: true, result: { message_id: sent.length } })
      }
      return reply({ ok: true, result: [] })
    })
  })
  running = server
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ port: (server.address() as AddressInfo).port, sent })
    })
  })
}

function fakeContext(host: HostLike): ContextLike & { effects: number } {
  const ctx = {
    protocolHost: host,
    effects: 0,
    effect(register: () => () => void): void {
      ctx.effects += 1
      register()
    },
  }
  return ctx as ContextLike & { effects: number }
}

describe('the Telegram plugin entry', () => {
  it('bridges the host port and answers an admitted chat through the loop', async () => {
    const { port, sent } = await mockBotApi()
    const prompts: Array<{ protocol: string; externalId: string; message: string }> = []
    const host: HostLike = {
      ensureSession: async () => 'session-1',
      prompt: async (key, request) => {
        prompts.push({ protocol: key.protocol, externalId: key.externalId, message: request.message })
        return { state: 'completed', replyText: 'agent reply' }
      },
    }
    const dir = mkdtempSync(join(tmpdir(), 'ah-tg-'))
    const ctx = fakeContext(host)
    apply(ctx, {
      token: 'test-token',
      allowlist: ['42'],
      baseUrl: `http://127.0.0.1:${port}`,
      cursorFile: join(dir, 'cursor.json'),
      idleMs: 50,
    })
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(ctx.effects).toBe(1)
    expect(prompts).toEqual([{ protocol: 'telegram', externalId: '555', message: 'hello from telegram' }])
    expect(sent).toEqual([{ chat_id: '555', text: 'agent reply' }])
  })

  it('maps the core host port onto the Protocol Host contract', async () => {
    const calls: unknown[] = []
    const port = hostPort({
      ensureSession: async (key, first) => {
        calls.push(['ensure', key, first])
        return 's1'
      },
      prompt: async (key, request) => {
        calls.push(['prompt', key, request])
        return { state: 'completed', replyText: 'text' }
      },
    })
    expect(await port.ensureSession('telegram', '555')).toBe('s1')
    expect(await port.prompt('telegram', '555', 'hi')).toBe('text')
    expect(calls).toEqual([
      ['ensure', { protocol: 'telegram', externalId: '555' }, undefined],
      ['prompt', { protocol: 'telegram', externalId: '555' }, { message: 'hi' }],
    ])
  })
})
