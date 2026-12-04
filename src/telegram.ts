/**
 * The Telegram adapter.
 *
 * Telegram's Bot API is plain HTTP: `getUpdates` returns an ordered array of
 * updates, `sendMessage` delivers one text message capped at 4096 characters.
 * This module maps those two calls onto the shared messaging core; it keeps no
 * session and interprets no message content.
 */

import type { InboundMessage, PlatformAdapter } from '@astra-lab-group/astra-dsh-messaging-core'
import { retryDelayMs } from '@astra-lab-group/astra-dsh-messaging-core'

export interface TelegramOptions {
  /** Bot token from BotFather. Never logged. */
  readonly token: string
  /** Override for tests and local mocks; defaults to the public Bot API. */
  readonly baseUrl?: string
  /** Per-message character cap; the Bot API documents 4096. */
  readonly messageLimit?: number
  /** Transport timeout for one long-poll round. */
  readonly pollTimeoutSeconds?: number
}

interface TelegramUpdate {
  update_id: number
  message?: {
    message_id: number
    date: number
    chat: { id: number; type: string }
    from?: { id: number; is_bot?: boolean }
    text?: string
  }
}

interface TelegramResponse<T> {
  ok: boolean
  result?: T
  description?: string
  parameters?: { retry_after?: number }
}

const DEFAULT_BASE = 'https://api.telegram.org'

export class TelegramAdapter implements PlatformAdapter {
  readonly protocol = 'telegram'
  readonly messageLimit: number
  readonly #token: string
  readonly #base: string
  readonly #pollTimeout: number

  constructor(options: TelegramOptions) {
    if (options.token.trim().length === 0) throw new Error('telegram: token is empty')
    this.#token = options.token
    this.#base = (options.baseUrl ?? DEFAULT_BASE).replace(/\/$/, '')
    this.messageLimit = options.messageLimit ?? 4096
    this.#pollTimeout = options.pollTimeoutSeconds ?? 0
  }

  /** The Bot API path for one method; the token travels in the URL by design. */
  #url(method: string): string {
    return `${this.#base}/bot${this.#token}/${method}`
  }

  async #call<T>(method: string, body?: unknown): Promise<TelegramResponse<T>> {
    const response = await fetch(this.#url(method), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    })
    const payload = (await response.json()) as TelegramResponse<T>
    if (!response.ok || payload.ok !== true) {
      const retry = payload.parameters?.retry_after
      if (response.status === 429 || retry !== undefined) {
        throw new TelegramRateLimited(retryDelayMs(retry))
      }
      throw new Error(`telegram ${method}: ${payload.description ?? response.statusText}`)
    }
    return payload
  }

  /**
   * One poll round. `offset` is the next update id to accept; the caller's
   * cursor supplies it, so a restart resumes exactly where it stopped.
   */
  async pollAfter(offset: number | string | undefined, signal?: AbortSignal): Promise<InboundMessage[]> {
    if (signal?.aborted === true) return []
    const body: Record<string, unknown> = { timeout: this.#pollTimeout, allowed_updates: ['message'] }
    if (offset !== undefined) body.offset = Number(offset)
    const payload = await this.#call<TelegramUpdate[]>('getUpdates', body)
    const updates = payload.result ?? []
    const messages: InboundMessage[] = []
    for (const update of updates) {
      const message = update.message
      if (message?.text === undefined) continue // v1 is text-only by contract
      if (message.from?.is_bot === true) continue // never answer another bot
      messages.push({
        conversation: String(message.chat.id),
        updateId: update.update_id,
        sender: String(message.from?.id ?? message.chat.id),
        text: message.text,
      })
    }
    return messages
  }

  /** PlatformAdapter.poll: offset comes from the adapter's own last-seen id. */
  async poll(signal?: AbortSignal): Promise<InboundMessage[]> {
    return this.pollAfter(this.#lastOffset, signal)
  }

  #lastOffset: number | undefined

  /** Called by the dispatch loop after a successful pass over this batch. */
  rememberOffset(updateId: number): void {
    this.#lastOffset = updateId + 1
  }

  async send(conversation: string, text: string): Promise<void> {
    try {
      await this.#call('sendMessage', { chat_id: conversation, text, disable_web_page_preview: true })
    } catch (error) {
      if (!(error instanceof TelegramRateLimited)) throw error
      await new Promise((resolve) => setTimeout(resolve, error.delayMs))
      await this.#call('sendMessage', { chat_id: conversation, text, disable_web_page_preview: true })
    }
  }
}

export class TelegramRateLimited extends Error {
  readonly delayMs: number
  constructor(delayMs: number) {
    super(`telegram rate limited; retry in ${delayMs}ms`)
    this.name = 'TelegramRateLimited'
    this.delayMs = delayMs
  }
}
