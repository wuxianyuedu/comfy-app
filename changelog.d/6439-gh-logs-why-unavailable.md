## Fixed

- **`--gh-logs` 两条取数路都断时，把「为什么取不到」念出来**（ISSUE #6439）：过去
  `ship-ga-logs-cnb.mjs` 的 `readRelayAttachment()` 读不回附件时静默回 `null`，上游只念
  一句「退回 GitHub 链路」；而本机没配 `GITHUB_MIRROR_TOKEN` / `GITHUB_TOKEN` 时那条路
  只会念一行跳过 —— 两环叠加，读者看到的是「取不到」，分不出是平台 500、附件坏了，
  还是自己没配令牌。
  - 新增 `describeAttachmentMiss()` / `fetchRelayAttachment()`：把平台的 `status` /
    `errcode` / `message` 翻成一行缺因，`resolveRelayLogs()` 的 `attachment` / `payload`
    两格各带一句 `why`（`payload` 明说 base64 → gzip → 正文这一跳坏了）。
  - `pr:` 形态的两处「退回 GitHub 链路」后面各补一行 `ghFallbackReadout(io)`：令牌在就念
    「回退能取正文」，不在就明说「这条腿取不到任何正文」并给出两条绕行出口；两环同时
    断时再补一句「两条取数路都断」。
  - `sha:` 形态同样带上缺因，不再把「附件读不回」念成「没有这一笔」。
  - **判定一个字没动**：三态、退码、「取不到 ≠ 判红」全部照旧，本单只修可读性。
