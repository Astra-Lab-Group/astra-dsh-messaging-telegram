/**
 * The cordis entry for the Telegram adapter.
 *
 * Structural on purpose: the harness surface (the Protocol Host service and
 * the plugin context) is described here, not imported, so the package needs no
 * harness internals at runtime — the same discipline the Protocol Host follows.
 */

import {
  Allowlist,
  ConversationQueue,
  FileCursorStore,
  hostPort,
  type HostLike,
} from '@astra-lab-group/astra-dsh-messaging-core'
import { TelegramAdapter } from './telegram.js'
import { runTelegramLoop } from './index.js'

export type { HostLike }

export interface ContextLike {
  readonly protocolHost: HostLike
  effect(register: () => () => void): void
  logger?: { error(...args: unknown[]): void }
}

export interface TelegramPluginConfig {
  /** Bot token; the profile reads it from the environment. */
  readonly token: string
  /** Senders (user ids) allowed to talk to the agent. Empty serves nobody. */
  readonly allowlist?: readonly string[]
  /** Where the per-conversation cursor lives. */
  readonly cursorFile?: string
  /** Pause between empty polls, in milliseconds. */
  readonly idleMs?: number
  /** API base override for tests and mocks. */
  readonly baseUrl?: string
}

export const inject = ['protocolHost']

export function apply(ctx: ContextLike, config: TelegramPluginConfig): void {
  const adapter = new TelegramAdapter({
    token: config.token,
    ...(config.baseUrl === undefined ? {} : { baseUrl: config.baseUrl }),
  })
  const cursor = new FileCursorStore(config.cursorFile ?? '.astra/telegram-cursor.json')
  const queue = new ConversationQueue()
  const controller = new AbortController()
  ctx.effect(() => () => controller.abort())
  void runTelegramLoop(adapter, {
    allowlist: new Allowlist(config.allowlist ?? []),
    cursor,
    queue,
    host: hostPort(ctx.protocolHost),
    ...(config.idleMs === undefined ? {} : { idleMs: config.idleMs }),
    signal: controller.signal,
    onError: (error) => {
      const logger = ctx.logger
      if (logger !== undefined) logger.error('[telegram]', error)
      else console.error('[telegram]', error)
    },
  })
}

export default apply
