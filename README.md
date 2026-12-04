# astra-dsh-messaging-telegram

The Telegram adapter for Astra Harness messaging: Bot API over HTTP long polling, one of the platform adapters
that feed `astra-dsh-messaging-core` and ship its outbound messages back. Official channel
only — personal-account automation does not enter the distribution.

The credential comes from `TELEGRAM_BOT_TOKEN` in the environment; a missing token fails the adapter's
load with a named error rather than starting a half-configured bot. Real-connection
verification is part of the contract and is currently **not verified**.

Toolchain: `guix shell -m ../astra-harness/.guix/manifest.scm`. Contract: `docs/design/main.md`.

---

## 中文摘要

Astra Harness 消息的 Telegram 适配器：Bot API，走 HTTP 长轮询，向 `astra-dsh-messaging-core` 送入事件并带回其出站消息。只走官方渠道，个人账号自动化不进入分发。凭据取自环境变量 `TELEGRAM_BOT_TOKEN`；缺失时以具名错误让适配器加载失败，而不是启动一个半配置的 bot。真实连接验证属于契约的一部分，目前**尚未验证**。
