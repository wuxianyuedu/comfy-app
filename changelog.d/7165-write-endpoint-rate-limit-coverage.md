## Security

- **写端点限流从「零散 9 处」收成「全量 + 防复发」（#7165）**：此前滑动窗口限流只挂在 3 个 tRPC 写过程（`project.delete` / `task.delete` / `workflow` 删除）与 6 条 REST 路由上，其余写端点既没有统一挂载，也没有任何地方登记「哪些该挂、哪些故意不挂」—— 于是「这个端点有没有频率闸」在仓库里查不出答案，新增写端点漏挂也不会红。本批：
  - **tRPC 统一挂载**：`authedProcedure` 的 mutation 分支新增一档全量限流（键 `mutation:<userId>`，10 秒 120 次）。取宽预算是因为批量上传、逐镜生成、自动保存这类用户动作会在一个窗口里发几十条写；敏感操作仍走更严的 `rateLimitedProcedure`（10 秒 20 次），两档各自成键、互不掩盖。读过程不受影响（用例钉住「连打 130 次 query 仍放行」）。
  - **REST 逐路由挂载**：26 条带 POST/PUT/DELETE/PATCH 的路由全部有闸（原先 8 条覆盖，含 2 条经同目录委托）。新增的 `~/server/lib/rest-write-guard` 把「同源闸 + 限流」合成一个出口 `rejectUnguardedWrite(request, 桶名, 预算)` —— 路由里只留一个 `if`：既让闸的顺序只有一个出处，也让 handler 的分支数不因加闸而上涨（函数复杂度判据按分支计数，见下）。预算按端点代价逐处写死并在注释里说明理由（`feedback-publish` / `ollama-start` 5 次 / 10s、`custom-nodes-install` 与 `workshop-local-prepare` 10 次、`materials-write` 与 `workshop-config` 20 次、`upload` 与 `workshop-draft-save` 60 次、`workshop-logs` 与 `perf-collect` 120 次）。
  - **顺带偿还的存量**：`materials` POST/DELETE、`custom-nodes` POST、`production` PUT 四个 handler 本来就超函数复杂度阈值（31 / 21 / 19 / 17），这次因为被改动而被判据点名 —— 按判据要求拆成具名小函数（表单校验、`wx` 独占创建的重名后缀循环、素材 id 解析与目标路径校验、spawn argv 收窄、保存失败映射），拆完均 ≤15，行为与回包形状逐字不变（既有 892 条 api / server 用例全过）。
  - **防复发硬闸**：新增 `scripts/gates/check-write-rate-limit.cjs` 进 D0 提交档（与「写端点同源闸」同档同形）—— 漏挂红；确实不该挂的必须在 `scripts/gates/.write-rate-limit-exempt.json` 登记带理由的豁免（理由下限 12 字、占位说法不放行），且台账双向对账：源码已挂闸却留着豁免、或文件已不是写路由，同样红。今天台账为 0 条。「写端点同源闸」判据同步认这个合成出口（它内部第一个判据就是同源闸）。
  - 台账与文档同步：`PRODUCTION-GAPS` 的 A9 按上述事实改勾并写清残留判据位置；§13.1 提交清单、D0 步骤名单（含 `tests/doc-check-hook-wiring` 那份镜像名单）与判据数值台账（豁免理由下限）同批改。
