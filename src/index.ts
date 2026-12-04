export { TelegramAdapter, TelegramRateLimited } from './telegram.js'
export type { TelegramOptions } from './telegram.js'

import type { Allowlist, ConversationQueue, CursorStore, HostPort } from '@astra-lab-group/astra-dsh-messaging-core'
import { dispatchOnce } from '@astra-lab-group/astra-dsh-messaging-core'
import type { TelegramAdapter } from './telegram.js'

export interface TelegramLoopOptions {
  readonly allowlist: Allowlist
  readonly cursor: CursorStore
  readonly queue: ConversationQueue
  readonly host: HostPort
  /** Pause between empty polls. Long polling itself blocks on the platform. */
  readonly idleMs?: number
  readonly signal?: AbortSignal
  readonly onError?: (error: unknown) => void
}

/**
 * Dispatch until the signal aborts. The cursor comes from the caller's store,
 * so a restart resumes without replaying (see the core contract).
 */
export async function runTelegramLoop(
  adapter: TelegramAdapter,
  options: TelegramLoopOptions,
): Promise<void> {
  const idleMs = options.idleMs ?? 0
  let offset: number | string | undefined
  while (options.signal?.aborted !== true) {
    try {
      const last = await options.cursor.get('__telegram_offset__')
      const messages = await adapter.pollAfter(last, options.signal)
      const next = messages.at(-1)
      if (next !== undefined) {
        offset = Number(next.updateId) + 1
        await options.cursor.set('__telegram_offset__', offset)
      }
      const report = await dispatchOnce({
        adapter: {
          protocol: adapter.protocol,
          messageLimit: adapter.messageLimit,
          poll: async () => messages,
          send: (conversation, text) => adapter.send(conversation, text),
        },
        allowlist: options.allowlist,
        cursor: options.cursor,
        queue: options.queue,
        host: options.host,
      })
      if (report.seen === 0 && idleMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, idleMs))
      }
    } catch (error) {
      options.onError?.(error)
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
}
