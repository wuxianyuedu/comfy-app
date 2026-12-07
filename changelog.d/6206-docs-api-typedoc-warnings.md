## Fixed

GA 每日档「API 文档生成与自检」恢复绿（#6206）：typedoc 的 7 条 warning 收口——4 个只在公开签名里出现的私有类型（`CpuTimesLike` / `OnlineCopyOrigin` / `OnlineCopyResult` / `ZipEntry`）登记进 `typedoc.json` 的 `intentionallyNotExported`（不为文档面反过来导出内部类型）；私有词表 `NETWORK_ERROR_TRANSLATIONS` 走 `externalSymbolLinkMappings`；`pnpm-resolve.ts` 里两处指向私有属性 / `scripts/` 实现的 `{@link}` 改为纯代码文本。`pnpm run docs:check` 现为 0 errors / 0 warnings，4232 份产物自检通过。
