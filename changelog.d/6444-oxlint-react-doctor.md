## Changed

- **oxlint「全规则档」第二批：装 `oxlint-plugin-react-doctor`，374 条零命中规则进判决面（ISSUE #6444）**。本仓就是这族规则会判的那套栈（react `^19.3.1` / @tanstack/react-query `^5.104.5` / zustand `^5.0.16` / zod `^4.6.7` / Next 16），装成 devDependency 后全仓实测：**432 条里 374 条 0 命中**、56 条有存量（525 处 / 294 份）、2 条预设自己写 `off` —— 只抬前 374 条（`scripts/lib/oxlint-full-ruleset-batch.mjs` 的 `reactDoctorFreeTier`，文件面收在 `src/**`），判据是判决口本身：抬上去后 `pnpm lint` exit 0。
- **纠正 #6444 的「466 条未安装插件」口径**：那个数混了「真没装」与「装了但判决面没注册」两件事。按命名空间枚举，预设 4.7.1 的 701 条里属外部 jsPlugin 的共 **460 条**（react-doctor 432 / anti-slop 17 / perfectionist 6 / awesomeness 2 / @nkzw 1 / no-only-tests 1 / unused-imports 1）。不装的 8 条与逐条理由（`perfectionist` 6 条里 3 条已由 `check-oxlint-zero-rules` 的 ZERO_RULES 守着、`no-only-tests` 与已开的 `vitest/no-focused-tests` 判的是同一件事 …）连同 56 条存量读数记进 `docs/audits/2026-11-04-oxlint-t1-burndown.md` 的 §4.3。
- **35 条非插件面的存量规则另开单交接**：#6455（按文件挂账分批清），本 PR 不碰。
