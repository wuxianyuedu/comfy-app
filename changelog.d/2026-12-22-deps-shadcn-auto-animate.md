## Changed

- `shadcn` CLI 保留在 `devDependencies` 并明确以钉版本方式使用（优先 `pnpm exec shadcn`，不默认 `dlx @latest`）；移除零引用依赖 `@formkit/auto-animate`（同步更新 lockfile 与相关文档口径）。
