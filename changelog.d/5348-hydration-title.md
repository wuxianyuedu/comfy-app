## Fixed

- 工坊页项目名 hydration mismatch（ISSUE #5348）：顶栏项目名来自 localStorage 草稿，SSR 读不到导致「未命名项目」与 CSR 真名不一致、整树被重建。改用 useSyncExternalStore 的 server/client snapshot：首帧固定默认名、hydration 后切真实名；只影响这一处文本，不全局 suppressHydrationWarning。补 2 条 SSR/CSR 文本一致性用例。
