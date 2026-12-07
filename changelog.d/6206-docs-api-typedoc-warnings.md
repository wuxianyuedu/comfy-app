## Fixed

GA 每日档「API 文档生成与自检」恢复绿（#6206）：typedoc 的 7 条 warning 逐条收口——`CpuTimesLike` / `OnlineCopyOrigin` / `OnlineCopyResult` / `ZipEntry` 由私有类型改为导出（它们出现在公开函数签名里，typedoc 要求可收录）；`NETWORK_ERROR_TRANSLATIONS`、`resolveBinEntryByName`、`CommandInvocationOptions.mjsBinRoot` 三处 `{@link}` 指向私有符号/属性，改为纯代码文本，不再产生死链。`pnpm run docs:check` 现为 0 errors / 0 warnings，4236 份产物自检通过。
