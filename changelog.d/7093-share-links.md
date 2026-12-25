## Added

- 分享链接（FR-TM-05）：新增 `shareLink` 表与 HMAC-SHA256 无状态令牌（`/share/<token>`），
  支持成片 / 单镜 / 评审包三种分享对象、`view`（只看）与 `download`（可下载）权限档、
  默认 24 小时有效期（5 分钟 ~ 30 天）与立即撤销；tRPC 提供 `share.create / list / revoke`。
- 预览档经 ffmpeg `drawtext` 烧录含被分享者标识与有效期的时间水印并按对象文件缓存，
  母版不改写；`view` 档访问下载端点被拒且不回吐母版地址，`download` 档按 Range 返回干净母版，
  评审包按需生成 zip。
- 分享签发 / 撤销 / 访问成功与拒绝分别写 `share_created` / `share_revoked` / `share_accessed` /
  `share_denied` 审计，审计配置快照与分享侧权限档 / 水印 / 有效期读数一致；
  `/share/<token>`、预览与下载走独立端点限流桶。

## Changed

- 抽取 `serveFileResponse` 供 `/api/generated/[...path]` 与分享下载复用同一套 Range / 流式响应实现；
  抽出 `buildReviewPackageForProject` 供评审包 tRPC 导出与分享下载共用同一份构建。
