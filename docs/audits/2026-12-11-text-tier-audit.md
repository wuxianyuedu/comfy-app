# 文字层级审计：正文提亮、灰只留辅助（2026-12-11，ISSUE #6459）

> 范围：`src/**` 的 `text-muted-foreground` / `text-ink-*` 用档，逐屏读数由
> `node scripts/gates/screen-audit.cjs --json`（48 屏）派生。
> 结论一句话：**档位够亮（`ink-soft` 最低 6.14:1），缺的是「谁该用哪一档」** —— 正文被写成了
> 辅助灰，于是全屏同一个灰度。本批立了契约与执行者，并按屏推进第一批。

## 1. 结论与判据

| 维度         | 条文                              | 执行者                                      | 读数                                                                | 判定           |
| ------------ | --------------------------------- | ------------------------------------------- | ------------------------------------------------------------------- | -------------- |
| 档位是否够亮 | `DESIGN.md §Typography`「用档」表 | `tests/text-tier-contrast.test.ts`（12 条） | 四档下限全部满足：正文 6.14–12.07 / 辅助 4.57–7.20 / 装饰 2.57–2.77 | 有契约、有人守 |
| 哪一档用在哪 | 同上（三条推论）                  | **无**（判不了「这个位置是不是正文」）      | 首屏 `src` 里 `text-muted-foreground` **549 处 / 149 份文件**       | 靠人逐屏过     |

对比度是拿编译产物真算的（`tests/helpers/theme-tokens.ts` + `contrast.ts`），不是估计：

| 档                     | dark·bg | dark·surface-2 | light·surface-2 |
| ---------------------- | ------- | -------------- | --------------- |
| `ink-soft`（正文）     | 12.07:1 | 8.26:1         | 6.14:1          |
| `ink-muted`（辅助）    | 7.16:1  | 4.90:1         | 5.25:1          |
| `ink-faintest`（装饰） | 4.05:1  | 2.77:1         | 2.57:1          |

**「改别名」是假动作**：`globals.css` 里 `--muted-foreground: var(--color-ink-muted)`，
两个类名渲染同一个灰度。提亮只能换档 —— 这一条被写进用例，免得下次又绕回去。

## 2. 逐屏读数（谁最该先改）

按「该屏文件集里 `text-muted-foreground` 的处数」排序（`screen-audit.cjs --json` 的
`screens[].files` 派生；同一份文件被多屏共用时会重复计入，**读作「集中度」而不是全站账**）：

| #   | 屏                                                        | 处数 | 状态                               |
| --- | --------------------------------------------------------- | ---- | ---------------------------------- |
| 1   | `workflows` 工作流库                                      | 50   | **本批已改**（见 §3）              |
| 2   | `model-test` 测试模型                                     | 36   | **#6537 已改**（正文 2 / 辅助 34） |
| 3   | `mode-contract` 模式契约                                  | 28   | **#6537 已改**（正文 8 / 辅助 20） |
| 4   | `workshop` 工坊                                           | 24   | **#6541 已改**（正文 7 / 辅助 17） |
| 5   | `model-adapters` 模型适配                                 | 20   | **#6541 已改**（正文 8 / 辅助 12） |
| 6   | `style` 风格库                                            | 6    | **#6549 已改**（正文 2 / 辅助 4）  |
| 7   | `settings` 设置                                           | 4    | **#6549 已改**（正文 1 / 辅助 3）  |
| 8   | `effects` 特效库                                          | 3    | **#6549 已改**（正文 0 / 辅助 3）  |
| 9   | `project` 主页                                            | 2    | **#6549 已改**（正文 0 / 辅助 2）  |
| 10  | `queue` 队列                                              | 1    | **#6549 已改**（正文 1 / 辅助 0）  |
| —   | 其余 38 屏（`home` / `canvas` / `models` / `assets` / …） | 0    | 无需动                             |

**48 屏全部归零**（#6459 `workflows` / #6537 `model-test`·`mode-contract` / #6541 `workshop`·`model-adapters` /
#6549 长尾五屏）。

### 2.1 余下存量的真分布（按目录，第六批后 100 处）

「屏」这一维收完之后，`src` 里还剩 100 处，**大头都不在屏上**；前两块已按目录清掉：

| 目录                                                         | 处数 | 状态                                                                                                                         |
| ------------------------------------------------------------ | ---- | ---------------------------------------------------------------------------------------------------------------------------- |
| `src/components/workshop`                                    | 0    | **#6555 已清**（147 处：正文提亮 25 / 辅助换名 122）                                                                         |
| `src/app/(main)/settings/components`                         | 0    | **#6565 已清**（128 处：正文提亮 54 / 辅助换名 74）                                                                          |
| `src/components/ui`                                          | 52   | 待排（**原语，不是机械批**：改默认灰档会一次改到全 App 所有屏的渲染，属设计契约决定 —— 先出 `design:audit:render` 读数再动） |
| `src/components/studio/workflow-library/CustomNodesSettings` | 29   | 待排                                                                                                                         |
| `src/components/studio/research`                             | 9    | 待排                                                                                                                         |
| `src/components/studio/assets`                               | 4    | 待排                                                                                                                         |
| `src/app/error.tsx` · `global-error.tsx` · `not-found.tsx`   | 3    | 待排                                                                                                                         |
| `src/components/studio/logs`                                 | 2    | 待排                                                                                                                         |
| `src/components/data-location`                               | 1    | 待排                                                                                                                         |

所以推进单位已经从「屏」换成了**目录**（#6555 清 `components/workshop`、#6565 清
`settings/components`），判断口径不变（正文提亮 / 辅助换名 / 装饰与播报位不动），只是按目录切。

**这张表别用粗桶读**：上一版写的是 `src/app/(main)` 128 处，实测那 128 处**全部**落在
`settings/components` 一个目录里 —— 按粗桶排会把它误读成「分散在整片 app 目录」，从而把它
排到 `components/ui` 后面去。目录批的清单要按**最深一层目录**数，不是按顶层分叉。

`< 12px` 的说明句（`text-2xs` / `text-3xs`）本批**按内容角色判**，没有按字号一刀切：
颜色档与字号档正交（既有 `text-ink-soft` 与这两档共现 78 处），所以要提亮的是「给用户读的
整句」，不是「所有 2xs」；反过来，2xs 的计数/时间戳/状态播报仍然留辅助。

## 3. 本批落地：`workflows` 屏

两条规则（口径照 #6456，写进 `DESIGN.md` 那张表）：

1. **承载说明句子的节点**（`<p>` / `<ul>` / `<li>`，不带 `/70`、`/60` 削档）→ `text-ink-soft`；
2. **其余辅助位**（计数、表头副标、按钮、弱提示、`aria-hidden` 装饰）→ `text-ink-muted`
   （与 `text-muted-foreground` **逐字同值**，肉眼无变化，只是收成规范名）。

| 文件                                                 | 处数   | 其中提亮为 `ink-soft`                          |
| ---------------------------------------------------- | ------ | ---------------------------------------------- |
| `reference-loader/ReferenceLoaderPresetModal.tsx`    | 14     | 3（标题下说明段 / 空态引导 / 装载链小节引导）  |
| `reference-loader/ReferenceLoaderBindingSection.tsx` | 7      | 0（全是 `/70` 弱提示与字段 hint）              |
| `sections/LocalConflictDialog.tsx`                   | 7      | 0（含「共 N 处差异」那类计数）                 |
| `sections/AnimeWorkflowPackPanel.tsx`                | 6      | 1（扫描口径说明段）                            |
| `sections/WorkflowNotesTab.tsx`                      | 4      | 3（说明段 +「原文」/「中文译文」两个内容标签） |
| `sections/OnlineCopyConfirmDialog.tsx`               | 3      | 2（节点变更清单的 `+`/`−` 两行）               |
| `UpdateJsonModal.tsx`                                | 2      | 2（整段说明 + 断开连线清单）                   |
| `WorkflowListStates.tsx`                             | 2      | 0（空态里的动作按钮）                          |
| `WorkflowLibraryList.tsx`                            | 1      | 0（`aria-hidden` 折叠箭头）                    |
| `WorkflowListHeader.tsx`                             | 1      | 0（「共 N 个」计数）                           |
| `sections/WorkflowVersionsTab.tsx`                   | 2      | 1（说明段）                                    |
| `sections/ReferenceLoaderTab.tsx`                    | 1      | 0（`/70` 提示）                                |
| **合计**                                             | **50** | **12**                                         |

结果：该屏 `text-muted-foreground` **50 → 0**（`src` 全仓 549 → 499）。这 12 处正文的对比度从
`4.90–7.16:1`（辅助档）抬到 `6.14–12.07:1`（正文档），同时 38 处辅助位**一个像素都没变**。

## 4. 复算（任何人可以照跑）

```bash
pnpm exec vitest run tests/text-tier-contrast.test.ts      # 四档下限 + 别名同值
node scripts/gates/screen-audit.cjs --json                 # 48 屏清单与逐屏读数
pnpm design:audit:render --screen workflows --theme dark    # 真浏览器 + axe（含 color-contrast 比值）
grep -rc "text-muted-foreground" src | awk -F: '{s+=$2} END{print s}'   # 别名存量（本批后 100）
```

目录维要**按最深一层目录**数（`grep` 只给到文件，`awk` 那行会丢目录）：

```bash
grep -rl "text-muted-foreground" src | xargs -n1 dirname | sort | uniq -c | sort -rn
```

## 5. 仍然靠人（如实记账，别读成「都管了」）

- **「这一处是不是正文」判不了机器**：`<p>` 里也可能是时间戳。本批的 128 处是逐处看过上下文的
  （54 处提亮、74 处换名）；静态计数只能排优先级。
- **`text-muted-foreground` 还有 100 处**：`components/ui` 52（共享原语，属设计契约决定）·
  `studio` 44（`CustomNodesSettings` 29 / `research` 9 / `assets` 4 / `logs` 2）· 三个错误页 3 ·
  `data-location` 1。按 §2.1 的目录表逐批推进，每批同样遵守「正文提亮、辅助换名、装饰不参与」。
- **目录批没有重跑 `design:audit:render`**：#6555 / #6565 这两批里绝大多数是与别名**逐字同值**的
  换名（渲染零变化），真实视觉增量只有提亮的那 25 + 54 处 —— 那部分由
  `tests/text-tier-contrast.test.ts` 的绝对下限守着，**不是逐屏 axe 读数**。`design:audit:render`
  要起应用 + Playwright、不进 CI（成本档位见规范 §13.5.30），所以「提亮后 axe 仍 0 违规」这类
  读数只能人跑；#6459 那一批跑过（`workflows` 50 站 / axe 0），后三批没跑。
- **light 态的层级差比 dark 窄**（`ink-soft` 与 `ink-muted` 只差 1.17×）：那里的「主次」更多靠
  字号与字重表达，别指望一档灰拉开差距 —— 这也是为什么判据写成绝对下限而不是倍率。

## 6. 原语层（`src/components/ui`）：52 处收口 + 描述件提亮（ISSUE #6590）

这是唯一一批**改的是默认档**的：`src/components/ui` 的 `className` 会被每一处调用点继承，
所以它不属于「逐处判」那一类，而是**为角色定默认**。实测 52 处按角色切开：

| 角色                                                                  | 处数 | 处置                                                       |
| --------------------------------------------------------------------- | ---- | ---------------------------------------------------------- |
| 描述件（10 个 `*Description` + `TableCaption` + `SectionLabel.hint`） | 11   | `text-ink-soft`（说明段 ≥6:1）                             |
| 占位 / 图标 / 键帽 / 分组标题 / 快捷键提示 / chip 未选中态 / 读数     | 34   | `text-ink-muted`（辅助 ≥4.5:1）                            |
| stories 里的说明文字（3 份 story）                                    | 6    | `text-ink-muted`                                           |
| 面包屑整套（`BreadcrumbList`）                                        | 1    | `text-ink-muted`（**导航标签，不是说明段** —— 刻意不提亮） |

改完 `src/components/ui` 归零；全仓 `text-muted-foreground` 为 **0**（本分支基线不含 #6565 的
128 处，那批合并后才是真 0）。

### 6.1 改前 / 改后的真机读数（`design:audit:render`，两主题）

`muted → soft` 只会**抬高**对比度，不可能产生新的 `color-contrast` 违规 —— 所以 axe 这一维
预期就是「原样 0」，它证明的是**没引入**，不是「变好了」。真正会动的是**层级**：把辅助灰
换成说明段灰以后，一屏里还分不分得出主次。用两个可比数看：`style.colors`（该屏实测文字色
种数）与 axe 各规则命中数。

| 屏          | 文字色种数 | axe `color-contrast` | axe 总数 | 读数有效性                                                                                                    |
| ----------- | ---------- | -------------------- | -------- | ------------------------------------------------------------------------------------------------------------- |
| `settings`  | 13 → 13    | 0 → 0                | 75 → 75  | **有效**（明暗两张截图都是真内容）                                                                            |
| `workflows` | 9 → 9      | 0 → 0                | 7 → 6    | **有效**（截图真内容；那 1 减是 `label-content-name-mismatch`，与颜色无关，按虚拟列表渲染差异记账，不当改进） |
| `assets`    | 9 → 10     | 0 → 0                | 4 → 4    | **不作结论**：两态都拍到了骨架                                                                                |
| `queue`     | 10 → 10    | 0 → 0                | 3 → 3    | **不作结论**：同上                                                                                            |

**没有任何一屏的「文字色种数」下降** ⇒ 没有哪一档灰被吃掉（`assets` 升 1 正是「多出 soft 一档」
的签名）。`settings` 的截图肉眼可判：小标题仍是 semibold 的强档，说明段变亮但没越过标题 ——
主次还在。

### 6.2 一条踩坑：量具会拍到骨架，读成「变好了」

第一次的改后读数里 `settings` 是 13 → **8**、axe 75 → **1**，看着像大幅改善，实际是**改完 34
份文件触发 dev 重编译**，量具在内容回来之前就拍了骨架（截图左下角写着 `Compiling…`）。
`assets` 更隐蔽：两态**都**拍到骨架，于是表格里那些 9 → 10 是「骨架对骨架」。
**结论：这一格的读数必须同时看截图，不能只看数**。重取的做法是把同一屏连跑两次、或先暂存
改动把服务器焐热再取基线。
