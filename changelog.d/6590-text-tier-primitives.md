## Changed

- **灰字用档第八批（原语层）：`src/components/ui` 52 处收口 + 11 处描述件提亮（ISSUE #6590，续 #6459 … #6574）**。这一批与前七批不同：改的是**默认档**，每个调用点都继承，所以不复用「逐处判」，而是**为角色定默认**。
  - **提亮 11 处 → `text-ink-soft`**（说明段 ≥6:1）：`AlertDescription` / `CardDescription` / `DialogDescription` / `SheetDescription` / `EmptyDescription` / `ItemDescription` / `FieldDescription` / `FormDescription` / `TableCaption` / `PopoverDescription` / `SectionLabel` 的 `hint`。
  - **换名 41 处 → `text-ink-muted`**（与 `text-muted-foreground` 逐字同值 ⇒ 渲染零变化）：`placeholder:` 与 `data-placeholder:`、下拉箭头、`accordion` 图标、`avatar` 兜底字、`kbd` 键帽、`stepper-input` 加减钮、菜单族分组标题与快捷键提示、`badge` outline/ghost hover、`tabs` 未选中、`select-chip` 未选中态、`input-group`、`progress` 读数、`lazy-json-viewer` 的「展开中…」、3 份 story 里的说明文字。
  - **`BreadcrumbList` 刻意不提亮**：面包屑整套是导航标签，不是说明段。
  - `src/components/ui` 归零；本分支基线上全仓 `text-muted-foreground` 只剩尚未合并的 #6565 那 128 处，两批都落地后为 **0**。
- **契约同步**：`docs/DESIGN.md §Typography` 的推论加了第 4 条 —— 原语层的默认档就是它那个角色的档（描述件 → `soft`；导航/占位/图标/分组标题 → `muted`），**调用点要另一种亮度就覆盖 `className`**，别指望原语猜「这一处是不是正文」。
- **真机读数（改前 / 改后，两主题，`design:audit:render`）**：`settings` 文字色种数 13 → 13、axe 75 → 75；`workflows` 9 → 9、axe 7 → 6（那 1 减是 `label-content-name-mismatch`，与颜色无关，不当改进）。**没有任何一屏的色种数下降** ⇒ 没有哪一档灰被吃掉（`assets` 9 → 10 正是「多出 soft 一档」）。`assets` / `queue` 两屏**不作结论**：两态都拍到了骨架。
- **一条踩坑记进审计报告 §6.2**：第一次的改后读数出现过 `settings` 13 → 8、axe 75 → 1 的「大幅改善」，实际是改完 34 份文件触发 dev 重编译、量具拍到了骨架（截图左下角 `Compiling…`）。**这一格的读数必须同时看截图。**
- 判据未新立：四档下限仍由 `tests/text-tier-contrast.test.ts` 守着；「提亮只会抬高对比度、不可能引入对比度违规」是可证的，axe 那一维的 0 → 0 只用来证明「没引入」。
- **契约判据的标记跟上新档**：`tests/design-md-contract-sync.test.ts` 的 `SECTION_LABEL_MARKS` 第三枚原写 `/text-muted-foreground text-xs/`（那一族由 #1751 引入时 hint 还是旧色名）。这批把 hint 的颜色提到 `text-ink-soft`（字号仍是 `text-xs`）之后，标记在实现文件里一枚都扫不到 —— 那一族于是对着空集判绿。同批把标记与它的手抄样本一起改到新色档，并留一行注释说明「字号没变、变的只有色档」。
