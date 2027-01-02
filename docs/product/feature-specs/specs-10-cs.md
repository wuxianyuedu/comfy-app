# 10. 控制台（FR-CS）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.10 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-CS-01 预设与动作八组

- 状态：已上线
- 需求：控制台提供预设：AI 成片（动作型）/ 质量门禁 / 数据库 / 启动与端口 / 版本库（只读）/
  诊断 / 规范与文档 / 端到端与产物等八组。
- 行为与验收：预设清单唯一出处 `console-catalog.ts`；版本库组全部只读
  （不提供写操作的预设）；动作型预设（`kind: "action"`）没有 `command`、不经过
  `parseConsoleLine`，点击直接触发应用动作（如 `run.start`）。
- 落点：`src/lib/console/console-catalog.ts`、
  `src/components/console/ConsoleView.tsx`

#### FR-CS-06 应用内发起自主成片

- 状态：已上线
- 需求：不写代码的用户在控制台顶部最小表单里选项目、写一句话创意、选择是否自动评审后
  一键发起自主成片，并跳到项目主页操纵台看进度；`run` 在服务端推进，不受单条命令
  10 分钟上限与切走视图回收影响。
- 行为与验收：发起走 tRPC `run.start`（不是控制台命令），成功跳到所选项目主页；
  左侧「AI 成片」动作型预设与表单走同一条发起路径，不进入命令解析。
- 落点：`src/components/console/ConsoleAgentFilmForm.tsx`、
  `src/components/console/hooks/use-console-agent-film.ts`、
  `docs/guide-non-developer.md`

#### FR-CS-02 执行与 SSE 输出

- 状态：已上线
- 需求：命令执行后实时看输出：`start` → `out` → `exit` 三段事件流。
- 行为与验收：`POST /api/console/run` 回 SSE；退出码原样回传
  （不把非零念成「没跑」）；忙时（已有命令在跑）拒绝并说明。
  历史命令 chips 命中区 ≥24px（`size="xs"`）；输出空态写全「还没有输出」标题、
  「标准输出和错误会实时显示」说明与「怎么开始」下一步；行内图标统一 16px、
  空态主图 20px（#5944）。
- 落点：`src/app/api/console/run/route.ts`

#### FR-CS-03 四道安全闸与执行边界

- 状态：已上线
- 需求：执行前四道闸：监听地址（本服务是否只绑回环）/ 请求头回环 / 会话 /
  入参形态（不经过平台 shell）；
  执行有边界：命令长度上限、时长上限（10 分钟）、忙时拒绝、
  断开即回收整棵进程树。
- 行为与验收：四道闸缺一不可；**非回环监听下整条控制台路由关闭**（403 并说明
  当前监听地址与恢复办法）—— `Host` / `Origin` 是客户端自报的，局域网内任何
  客户端都能伪造成回环，请求头判据只挡浏览器那一族；**刻意不做**危险命令黑名单
  （黑名单是会静默失效的清单）；进程回收走
  `killProcessTree()`（整树，不单杀 leader）。
- 落点：`src/app/api/console/run/route.ts`、`src/lib/console/console-guard.ts`、
  `docs/guide-console.md`

#### FR-CS-04 输入框边界（不是 shell）

- 状态：已上线
- 需求：输入框只接受「一条预设或其参数形态」，不是任意 shell。
- 行为与验收：入参经 `parseConsoleLine` 形态校验；不接受管道 /
  重定向 / 多命令串；边界写在输入框附近（用户看得见）。
- 落点：`src/app/api/console/run/route.ts`（`parseConsoleLine`）

#### FR-CS-05 输出工具条（复制 / 下载 / 搜索 / 只看错误 / 换行）

- 状态：已上线（#5819）
- 需求：输出区当「可检索、可带走的文本资产」用：复制全部、下载 `.log`、
  关键词搜索并上一处 / 下一处跳转、只看错误、自动换行开关。
- 行为与验收：搜索命中高亮并定位；搜索与「只看错误」只改展示，复制 / 下载
  仍拿完整原文；清屏前可先下载；长输出搜索不阻塞输入（防抖 / 延迟值）。
- 落点：`src/components/console/ConsoleOutput.tsx`
