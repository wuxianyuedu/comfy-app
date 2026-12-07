## Added

- **自主成片执行前预估 + 花费上限判定**（ISSUE #6265）：此前自主 run 只有「执行步数预算」内部护栏，点下去之前不知道「这一集要跑多久/烧多少」，也没有可配的花费上限。竞品 StoryMind 的 budget governance（cost estimate before execution + spend caps + per-action approval）正是这块。现在：
  - `src/lib/production/cost-ledger.ts` 抽出计价内核 `priceCounts`，**事后归集（`costSummary`）与事前预估（`estimateRunCost`）共用同一把尺**——预估说 ¥X、账单也是同一笔，不写第二份单价口径（§12.18）。
  - `estimateRunCost(input, prices)`：按投影计数（生图/生视频次数、GPU 秒、API 次数）折成费用；本机 GPU 档（`localOnly`）费用如实落 null + 「本机 GPU，无按次成本」，**不冒充 ¥0 远端价**；缺单价落「没量到」，与事后归集同口径。
  - `runWouldExceedCap(spent, projected, cap)`：已花 + 预计再花是否将超上限；任一费用没量到时保守不误拦（由调用方按「没量到」提示）。
  - `orchestrator.estimateRun(id, opts)`（只读，不写库不起生成）：按当前镜头数投影生图次数（含 gacha/reprompt 上界 `REVIEW_MAX_RETRY`）与生视频次数，折成预估。MCP 工具 `workshop_estimate_run` 暴露给 AI 操作者，界面可据此显示「预计 N 镜 / M 次生图 / K 次生视频 / 成本 ≈ ¥X」。工坊 MCP 工具数 22 → 23。
  - 用例：`cost-ledger.test.ts` 新增 8 条（预估计价 / 本机档不冒充 ¥0 / 缺单价没量到 / **预估与归集同源同值** / 预估随计数翻倍 / 上限判定三态）；`workshop-mcp.test.ts` 工具表 + 翻译 + 计数 23。
  - **明确不做（本单）**：run 循环内的超限审批停点（消费 `runWouldExceedCap`）需先落 run 的累计花费记账，另单承接；本单交付的是「预估 + 上限判定 + 只读预估面」这块地基。
