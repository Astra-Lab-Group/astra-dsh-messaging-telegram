# Telegram adapter

Status: contract. Scope: map the Telegram Bot API onto the messaging core.

- Long polling only: a self-hosted agent has no public endpoint.
- Text in, text out (v1); updates from other bots and non-text updates are ignored.
- The cursor lives in the core cursor store; no session state here.
- **Real-connection verification: not performed.** The suite runs against a local
  mock Bot API; nothing has been sent to api.telegram.org.
- The token comes from `TELEGRAM_BOT_TOKEN` and is never logged.
- A 429 reply is honoured from the platform's `retry_after`, retried once, and
  then surfaced as an error.
