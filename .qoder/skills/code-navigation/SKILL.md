---
name: code-navigation
description: 用 codegraph / zvec-grep 两个 MCP 做代码检索与影响面分析时的取舍、输入输出与校验边界。当需要在仓库里跨文件找定义/引用、评估改动影响面、或做正则/文本检索时使用；门禁判据仍以 scripts/check-*.cjs 与 .githooks/pre-commit 为准，MCP 只作导航加速。
---

# 代码检索与影响面分析（codegraph / zvec-grep）

本仓库配置了两个**本地、只读**的 MCP server（声明见 `.mcp.json`）：

- `codegraph`：语义代码图谱，按定义 / 引用 / 影响面查询（`codegraph serve --mcp`）。
- `zvec-grep`：正则 / 文本跨文件检索（`zg server --stdio`，即默认的 `agent` 工具面 = 只给已建索引的检索）。

本 Skill 是这两个 MCP 的**工作流归属**：说明何时用、输入输出、以及校验/审批边界。

## 何时用（选择顺序）

1. **先看有没有对应的 `pnpm exec` 脚本 / 门禁能直接给结论。** 门禁判据只有一处
   出处——`scripts/check-*.cjs` 与 `.githooks/pre-commit`。
2. 门禁给不出结论、需要「跨文件的语义化检索」时，再用 MCP：
   - 找定义 / 引用 / 评估改动影响面 → `codegraph`；
   - 按正则 / 文本 / 关键字跨文件搜 → `zvec-grep`。
3. **用之前先跑 `pnpm agent:index` 判就绪**：它把两个工具**自己的读数**原样交出来——
   codegraph 取 `codegraph status -j` 的 `initialized`（未建索引时它**退出码仍是 0**，
   所以不能拿退出码当结论），zvec-grep 取 `zg status --check-ready` 的退出码（非零即没就绪，
   输出原样转发）。

   **这一跑报的三种缺席，出口各不相同**（ISSUE #5446 A：折成一句话会把人送去一条走不到的路）：

   | 它报什么             | 现场                                               | 唯一动作                                                   |
   | -------------------- | -------------------------------------------------- | ---------------------------------------------------------- |
   | 工具不在 PATH        | **工具缺席** —— 检索面根本不存在（不是「返回空」） | 装它（`pnpm add -g …`，见下）；`pnpm install` 修不好这一档 |
   | 工具在、索引没建     | 语义查询**返回空而不报错**                         | `pnpm agent:index --init`                                  |
   | 工具在、读数解析不了 | 别的故障                                           | 读它自己那段原话，别按「没装」再装一遍                     |

   前两种都会让这次检索**只能当加速不可用**处理；而**「查不到」不等于「仓库里没有」**。
   要下「没有现成实现」的结论（AGENTS 硬规则 24 的复用优先），必须再用 Grep / Read 复核一遍，
   并**把查过哪些面写下来**（形态见第 5 条）。

4. 二者都是**导航加速**，不作为提交前的独立校验源，也不替代机器判据。

## 输入 / 输出

- 具体参数、工具面与失败语义以各 server 的 `--help` 与 `.mcp.json` 声明为准。
- `codegraph` 维护预建索引（本地 `.codegraph/`，已 gitignore）；`zvec-grep` 维护本地
  索引（`.zvec-grep/`）。索引是缓存：删除对源码零影响；结果新鲜度取决于索引是否跟上
  了工作树，改动后若要最新结果，先确认索引已重建。

## 安装与索引前提（新检出 / 换机器要先知道）

- 这两个 server 是**每台开发机各自的全局工具**，不在 `package.json` / `pnpm-lock.yaml` 里，
  `pnpm install` 不会带上它们。命令不在 PATH 时，`.mcp.json` 里对应的 server 起不来，表现是
  **工具缺席**而不是仓库报错。本机实测版本：`codegraph` 1.6.0、`zvec-grep` 0.2.1。
- 装法（按 AGENTS 硬规则 1 只走 pnpm）：`pnpm add -g @colbymchenry/codegraph`、
  `pnpm add -g @zvec/zvec-grep`。
- 两者都带**本地索引**，没索引时语义查询没有结果，而工具自己会给出下一步：
  `codegraph status` 报 `Not initialized` → `codegraph init`（全量重建 `codegraph index`、
  增量 `codegraph sync`、删索引 `codegraph uninit`）；`zg status` 报
  `Workspace index is not configured` → `zg index`。**读与建都收在一个入口上**：
  `pnpm agent:index`（默认只读诊断，不改任何索引）/ `pnpm agent:index --init`
  （只对明确报「没就绪」的工具动手，随后**重新取一遍**状态再报）。它的退出码
  0 = 两个工具都报就绪、1 = 有工具明确报没就绪、2 = 没取到读数（工具不在 / 输出解析不了，
  这一档不是绿）。
- `zvec-grep` 的语义索引涉及 embedding provider 选择与凭据，要不要配由你选的 embedding
  形态决定（自查入口 `zg config` / `zg auth status`）；不配索引也能用受管 ripgrep：
  `zg query --rg <pattern> <path>` 不依赖索引。
- 索引目录 `.codegraph/`、`.zvec-grep/` 是本机缓存、已 gitignore：删除对源码零影响，
  也别假设它存在于别人的机器或容器里。

## 复用检索的留痕（硬规则 24 的第二道判据）

硬规则 24 要求「动手前先查有没有现成实现」。查完之后的结论过去只活在会话里，于是同一类
重复造轮子一轮一轮重演（`url-scheme.ts` 收了四处、`python-candidates.ts` 收了三条孪生表、
`planPosixKill` 收了两份拷贝 —— 全是「事后才发现要收」）。**最小可行形状**：建单 / 开工时在
单子正文里写一行**检索账**，机械可核的那一半照抄 `pnpm agent:index` 的输出，人的那一半自己写：

```text
复用检索：codegraph（不在 PATH，跳过）· zvec-grep（就绪，索引 1234 文件）· Grep「worktree junction」（0 命中）· Read scripts/devtools/worktree-add.mjs（已有等价实现，直接复用）
```

**这条是纪律、不是闸**（ISSUE #5446 B）：做成机器判据只会收出一串为了闭嘴而补的假话 ——
与 §13.10.9「先立案」同一档，承重处在「看得见」而不是「被拦下」。

同一件事的**事后**那一面（「同一段能力被第二处重写」）有现成执行者，别再新造第二个扫描器：
`pnpm code:dup-candidates` 列出「逐行重合够不到孪生阈值、但标识符整套共用」的候选（2026-11
实测全仓 54 对），**只出候选、恒退 0**，定性归人；硬闸仍是 `check-code-duplication.cjs`
跑在 pre-commit 的那一档（逐行重合 ≥75% 且两边 ≥60 行即阻断）。

## 校验 / 审批边界

- **只读**：这两个 MCP 只做检索，不写文件、不执行变更。任何「据此改代码」仍走正常
  分支 + PR + pre-commit（AGENTS 硬规则 6、7）。
- **工具面按声明收口**：`zvec-grep` 的 MCP 面跑默认的 `agent` 档（只给已建索引的检索），
  与上面那条「只读」是同一件事。受管 rg / index / status 不在 MCP 面上——需要时用 CLI
  一次性动作（`zg query --rg` / `zg index` / `zg status`），因为建索引会牵 embedding
  provider 与凭据，那一步该由人敲，不做成常开面。
- 不把 MCP 输出当作门禁通过的依据；提交门禁判据不变。
- 本文件是这条政策的**唯一出处**：AGENTS.md 只保留「门禁判据只在 `scripts/check-*.cjs` 与
  `.githooks/pre-commit`」那条红线并指向本文件，不再重抄用法。
