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

4. **过一遍「这一屏」的读数**（ISSUE #6085）：

```bash
pnpm design:audit                    # 全部界面：逐屏读数 + 评审项候选
pnpm design:audit --screen assets    # 只看某一屏（视图 id 或中文名）
pnpm design:audit --json             # 结构化输出（给别处消费）
```

它把上面那几把尺按**屏**归并，并给 §3.16.2 第 7–11 条各一条逐处探针；
第 12 条（文案一致性）按 `docs/PRODUCT.md` 的「界面文案词表」扫全仓生产 `.tsx`，
命中禁用变体（如「新建画布项目」/「新建创作」）即给候选。
**候选不是判决**：命中项必须逐条读代码确认后才写进单子 —— 探针给的是
「这一处值得人看一眼」，不是「这一处错了」。

5. **要实测值时，加跑渲染态那一层**（ISSUE #6134）：

```bash
pnpm design:audit:render                  # 全部界面：起应用 → 真浏览器里逐屏量 → 明暗截图落 log/design-audit/shots/
pnpm design:audit:render --screen assets  # 只量某一屏（视图 id 或中文名）
pnpm design:audit:render --no-shots       # 只出读数
pnpm design:audit:render --forced-colors  # 加跑 Windows 高对比度档：同色不可辨的图标 / 文字、纯色块
pnpm design:audit:render --reduced-motion # 加跑减少动效档：仍在跑的动画 / 过渡、非零时长声明
pnpm design:audit:render --matrix         # 视口矩阵档：1024×700 / 1280×800 / 1440×900 / 1920×1080 逐档只读溢出 / 截断
```

静态读数只说明「写了什么类名」。单子里要写**实测值** —— 命中区几像素、对比度几比几、
Tab 走过去看不看得见焦点环、文字截没截、页面横没横向溢出、高对比度下哪些图标看不见、
减少动效后还有哪些动画在跑、缩到哪一档开始溢出 / 截断、哪一处与同排差 1–4px 没对齐 —— 时跑它。
它**同样只出候选**：跑一遍是分钟级（要起应用与浏览器），不进门禁；读数与截图落本机、不进库。

## 九个动词（每个都绑到具体落点，别只说「优化一下」）

| 动词      | 治什么                        | 改哪里                                                                                                                                  | 判据 / 复算                                                                      |
| --------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `bolder`  | 该突出的没突出                | 主操作升到 `primary-solid`（一屏一枚）、标题升一档字阶                                                                                  | `check-visual-rhythm.cjs` 的强调预算                                             |
| `quieter` | 满屏都在喊                    | 实心降 `primary`/`outline`，彩色 chip 收敛到四档状态色                                                                                  | 同上 + §3.16.2 第 4 条                                                           |
| `typeset` | 层级糊、行长难读              | 三档具名字阶 + 微标签三档；正文行长 60–75 字符                                                                                          | §3.10；字面字号必须登记                                                          |
| `layout`  | 找不着重点、块与块不分家      | 间距走十档挡位；组内 ≤ 组间一半；一条齐边线                                                                                             | §3.14（机器判挡位；间距聚类 / 近似对齐看 `pnpm design:audit:render` 的几何读数） |
| `distill` | 卡片套卡片、信息过载          | 容器减到两层；同类项合并成一行                                                                                                          | §3.16.2 第 1/3 条（评审项）                                                      |
| `clarify` | 用户不知道发生了什么 / 下一步 | 空态四档、错误带出口、按钮动词开头                                                                                                      | §3.16.2 第 7/8 条、`ui/empty-state`                                              |
| `harden`  | 数据/网络/权限失败时崩        | 加载态用与真实内容同形的 `Skeleton`（行列/尺寸档与真实内容同一处定义，不用居中转圈替代列表布局；加载期不出空态/成品态文案）、错误可重试 | `ui-primitives` P3                                                               |
| `polish`  | 上线前最后一遍                | hover/active/focus-visible 三态齐全；过渡走六档时长、只动 transform/opacity/颜色；再过 §3.16.2 第 7–11 条                               | §3.17（机器判挡位与属性）                                                        |
| `audit`   | 系统性找问题                  | 按 P0–P3 出清单，每条带文件:行 + 复算命令                                                                                               | §3.16.3                                                                          |

`critique`（评审）与 `audit`（实现质量）的区别：前者回答「什么在拖后腿」，后者回答
「哪条判据/规范被违反」。两者都**必须**给出级别，不给出级别的意见不写进 PR。

## 报级（P0–P3，写进 PR 描述或单子）

- **P0** 挡住完成或不可访问（焦点不可见、关键文字对比度 < 3:1、错误无出口）→ 当次修；
- **P1** 主次错乱（一屏两枚实心、列表条目里放实心）→ 同批修或挂账写 why；
- **P2** 一致性漂移（离档间距、调色板裸类、圆角混档）→ 进棘轮 / 下一批清；
- **P3** 打磨项（1px 偏心、hover 时长不一）→ 排批次，不阻断。

## 没有机器判据的那几条（规范本体在 03 §3.16.2）

`polish` 与 `audit` 里都要过一遍、但**刻意不做成门禁**的是 §3.16.2 的第 7–12 条：
长文本看全途径、空/错/载三句话、焦点环可见、触控目标尺寸、图标体系、文案一致性。判据口径与
「为什么按文件数判必然误报」的实测读数写在那几条里，这里不另立第二份口径 ——
评审时逐屏走一遍，结论按 §3.16.3 的 P 级写进 PR 描述。

## 收尾（改完必须跑，缺一条 PR 不算完）

```bash
node scripts/gates/check-visual-rhythm.cjs
node scripts/gates/check-design-slop.cjs
node scripts/gates/check-motion-contract.cjs
node scripts/gates/check-theme-colors.cjs
pnpm design:audit              # 改过界面文案时：按 PRODUCT.md 词表看同义变体候选
pnpm ui:primitives
pnpm exec tsc --noEmit
```

并在 PR 描述里写两句：**这一屏的目标**、**主操作是哪一枚**；以及任何新增挂账的 `why`。

## 边界（别把它当万能）

- 它不判「美观」：判级只认「会不会让人做错事」与「是不是同一件事的第二种写法」。
- 它不改产品需求：目标本身有问题 → 回 `docs/product/`，不要用视觉手段掩盖。
- 它不替代 `pnpm ship`：提交 / PR / 合并仍走项目既有流程。
