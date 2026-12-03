---
name: design-review
description: 改 UI / 加界面 / 做视觉评审时用：先读 PRODUCT.md 与 DESIGN.md 定位「这一屏给谁、主操作是哪枚」，再按动词（bolder/quieter/typeset/layout/distill/clarify/harden/polish/audit）落到具体规范章节与门禁，最后按 P0–P3 分级产出可执行清单。它是 03 章 §3.16–§3.17 的人/agent 侧执行入口，不重复判据本身。
---

# 界面设计与评审 playbook（把「好看」变成可执行步骤）

本仓的设计契约分三层：**`docs/PRODUCT.md`（给谁做、一屏完成什么）→
`docs/DESIGN.md`（怎么画：token / 组件 / 形状）→ `docs/standards/03`（规则与判据）**。
这个 Skill 只做一件事：把「让界面更好看」翻译成**先读哪份、改哪里、跑哪条门禁、怎么报级**。

它借的是开源项目 `pbakaus/impeccable` 的动词与分级（Apache-2.0），但**不引入它的
探测器**——本仓已有配色 / 字号 / 间距 / 圆角 / 层级 / 基元六套判据，再叠一层会出现
两套互相打架的结论（口径见 03 §3.16.4）。

## 动手前（缺一步就等于凭感觉改）

1. 读 `docs/PRODUCT.md`：这一屏的**目标**是什么？**主操作**是哪一枚？（写不出来 → 先问，别改）
2. 读 `docs/DESIGN.md` 对应节：颜色 / 字号 / 间距 / 形状 / 组件，**用现成 token 与基元**。
3. 跑一次基线读数（10 秒，零网络）：

```bash
node scripts/gates/check-visual-rhythm.cjs --report   # 离档间距 + 一屏多主按钮
node scripts/gates/check-design-slop.cjs --report     # 渐变文字 + 调色板裸类
node scripts/gates/check-motion-contract.cjs --report # 动效时长/缓动/transition-all
node scripts/gates/check-theme-colors.cjs --report    # 字面色值（豁免清单）
pnpm ui:primitives                                    # 手写 button / 浮层 / 加载态
```

## 九个动词（每个都绑到具体落点，别只说「优化一下」）

| 动词      | 治什么                        | 改哪里                                                                                                   | 判据 / 复算                          |
| --------- | ----------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `bolder`  | 该突出的没突出                | 主操作升到 `primary-solid`（一屏一枚）、标题升一档字阶                                                   | `check-visual-rhythm.cjs` 的强调预算 |
| `quieter` | 满屏都在喊                    | 实心降 `primary`/`outline`，彩色 chip 收敛到四档状态色                                                   | 同上 + §3.16.2 第 4 条               |
| `typeset` | 层级糊、行长难读              | 三档具名字阶 + 微标签三档；正文行长 60–75 字符                                                           | §3.10；字面字号必须登记              |
| `layout`  | 找不着重点、块与块不分家      | 间距走十档挡位；组内 ≤ 组间一半；一条齐边线                                                              | §3.14（机器判挡位，比例靠评审）      |
| `distill` | 卡片套卡片、信息过载          | 容器减到两层；同类项合并成一行                                                                           | §3.16.2 第 1/3 条（评审项）          |
| `clarify` | 用户不知道发生了什么 / 下一步 | 空态四档、错误带出口、按钮动词开头                                                                       | `ui/empty-state`、规范 06            |
| `harden`  | 数据/网络/权限失败时崩        | 加载态用基元（`PageLoading`/`Skeleton`）、错误可重试                                                     | `ui-primitives` P3                   |
| `polish`  | 上线前最后一遍                | hover/active/focus-visible 三态齐全；过渡走六档时长、只动 transform/opacity/颜色；再过下方三条人工评审项 | §3.17（机器判挡位与属性）            |
| `audit`   | 系统性找问题                  | 按 P0–P3 出清单，每条带文件:行 + 复算命令                                                                | §3.16.3                              |

`critique`（评审）与 `audit`（实现质量）的区别：前者回答「什么在拖后腿」，后者回答
「哪条判据/规范被违反」。两者都**必须**给出级别，不给出级别的意见不写进 PR。

## 报级（P0–P3，写进 PR 描述或单子）

- **P0** 挡住完成或不可访问（焦点不可见、关键文字对比度 < 3:1、错误无出口）→ 当次修；
- **P1** 主次错乱（一屏两枚实心、列表条目里放实心）→ 同批修或挂账写 why；
- **P2** 一致性漂移（离档间距、调色板裸类、圆角混档）→ 进棘轮 / 下一批清；
- **P3** 打磨项（1px 偏心、hover 时长不一）→ 排批次，不阻断。

## 三条只能看、不能量的评审项（没有机器判据）

下面三条在 `polish` 与 `audit` 里都要过一遍，但**刻意不做成门禁**——它们的判据要么依赖
「这个交互面到底由哪个基元渲染」，要么依赖「视觉上是否统一」，脚本判只会逼出一批没人维护的
豁免清单（实测：468 份业务 `.tsx` 里 244 份含点击面，只有 53 份显式写 `focus-visible:`，
其余绝大多数走自带 ring 的 `ui/button`、`ui/select-chip` 一族，按文件数判必然误报）。
评审时逐屏走一遍，结论写进 PR 描述的 P 级。

1. **焦点环可见（P0）**——Tab 从头走到尾，每个可交互面都要看得见环；
   手写 `focus-visible:outline-none` 必须同时给替代环（`focus-visible:ring-*` 或边框色变），
   只有一半等于把键盘用户挡在门外。判据口径：WCAG 2.4.7 / 2.4.11（环的面积与对比度）。
2. **触控目标尺寸（P1）**——桌面端底线 24×24 CSS px（WCAG 2.5.8 AA），主操作建议 32 以上；
   图标按钮优先用 `size="icon-sm"` 等基元档，别用 `p-1` 把 16px 图标挤成 24px 以下。
   行内文字链、表格里的「复制」「删除」最常跌破。
3. **图标体系（P2）**——一套库（`lucide-react`）、尺寸档 16 / 20 / 24、线宽统一（1.5 或 2）；
   同一屏里混手写 `<svg>` 或每处各写一遍 `strokeWidth` 就是漂移的开始。

## 收尾（改完必须跑，缺一条 PR 不算完）

```bash
node scripts/gates/check-visual-rhythm.cjs
node scripts/gates/check-design-slop.cjs
node scripts/gates/check-motion-contract.cjs
node scripts/gates/check-theme-colors.cjs
pnpm ui:primitives
pnpm exec tsc --noEmit
```

并在 PR 描述里写两句：**这一屏的目标**、**主操作是哪一枚**；以及任何新增挂账的 `why`。

## 边界（别把它当万能）

- 它不判「美观」：判级只认「会不会让人做错事」与「是不是同一件事的第二种写法」。
- 它不改产品需求：目标本身有问题 → 回 `docs/product/`，不要用视觉手段掩盖。
- 它不替代 `pnpm ship`：提交 / PR / 合并仍走项目既有流程。
