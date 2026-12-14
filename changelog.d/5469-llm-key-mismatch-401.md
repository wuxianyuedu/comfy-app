## Fixed

- 远端密钥文件与 db.sqlite 不配套时的 401 可行动出口（ISSUE #5469）：`decryptLlmKey` 的静默失败契约不改（数据状态问题不该在密码学函数里抛错），
  改为在统一文案出口 `src/lib/llm/config-health.ts` 区分「密钥无效」与「未读到生效密钥」：后者点名 `data/llm-secret.key`
  需与 db.sqlite 成对迁移、否则到设置页重新录入。`src/lib/workshop/api-channel-core.ts` 的上游 401/403 错误同样补这句；
  设置页供应商详情的 API Key hint 也给出同一出口。迁移指南 `docs/guide-database-backup.md` 补第 5 步与注意事项。
  生效密钥非空时完全保留既有 401 文案与锚词，历史读数不变。\n\n
