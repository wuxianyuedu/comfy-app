## Added

- **FR-TM-02 评审包导出 / 导入意见与项目打包（#7090）**：
  - 新增 `src/lib/review-package/**` 纯逻辑域：store / deflate ZIP 读写（`zip.ts`，路径越界与 CRC 校验在两侧收口）、`review.yaml` 生成与受控解析、项目指纹（FNV-1a 64）、`shots.csv`、评审包与项目包组装。
  - 新增 `src/server/api/routers/review-package.ts` 并挂到 `appRouter.reviewPackage`：
    - `exportReviewPackage`：打包 `script.md`、`shots.csv`、`frames/`（定稿图 / 草图）、`characters/`（定妆照 / 三视图）、`review.yaml`（三段空表，带项目指纹）；缺失产物记入 `missingAssets`。
    - `importReviewPackage`：解析 `review.yaml` 后逐条转调 run 路由既有 `setHumanVerdict` / `setHumanRating` / `setScriptHumanVerdict`，不新造裁决写入口；旧版指纹返回 `stale` + 提示仍写回；未知条目只进 `errors` 不中断其余条目；角色 / 剧本评分无既有通道时在 `notes` 明说忽略。
    - `exportProjectPackage` / `importProjectPackage`：导出 `manifest.json` + `project.json` + `production.json` + `assets/`；导入新建独立项目 id、资产写到新项目目录并改写引用，不覆盖原项目与原产物。`db-backup` 只做整库备份，未复用为单项目包。
  - 新增 `src/lib/review-package/review-package.test.ts`（ZIP / YAML / 指纹 / 项目包纯函数）与 `src/server/api/routers/review-package.test.ts`（内存库 + 临时产物根端到端）；同步 FR-TM-02 规格、目录与路线状态为「部分上线（服务端已上线，界面入口待接）」。
