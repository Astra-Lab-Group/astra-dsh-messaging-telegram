# Telegram adapter

Status: contract. Scope: map the Telegram Bot API onto the messaging core.

- Long polling only: a self-hosted agent has no public endpoint.
- Text in, text out (v1); bots are ignored, as are non-text updates.
- The cursor lives in the core cursor store; no session state here.
- **Real-connection verification: not performed.** The suite runs against a
  local mock Bot API; nothing has been sent to api.telegram.org.
- Token comes from ; it is never logged.
