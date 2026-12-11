## Changed

- **灰字用档第七批（按目录）：`src/components/studio` 三目录 + 三个错误页 + `data-location` 共 48 处清零（ISSUE #6574，续 #6459 / #6537 / #6541 / #6549 / #6555 / #6565）**。口径一字不改：说明句与空态**引导**提亮到 `text-ink-soft`（≥6:1），其余辅助位收成规范名 `text-ink-muted`（与 `text-muted-foreground` 逐字同值 ⇒ 渲染零变化）。
  - **正文提亮 15 处**：`CustomNodesSettings` 的「节点目录自动取自…」与两处空态引导（「配置 ComfyUI 安装路径后，会自动发现其下的节点包。」「这个目录下没有发现包含 NODE_CLASS_MAPPINGS 的子包」）、解析日志的空态引导、「清单中未找到该节点（可能解析后未重导入此包）」、`research` 的预设 / 步骤描述与脚注、`RuntimeLogBox` 的空态提示、`data-location` 的说明段、三个错误页那句人话（`error` / `global-error` / `not-found`）。
  - **辅助换名 33 处**：计数（「共 N 个子包」「已选 N / M 种」）、状态播报（加载中… / 生成中… / 取消中… / 已取消）、按钮与小节标题（「解析日志」「节点类型」）、mono 路径与哈希、chip 与 `text-3xs` 的 italic 占位（「无输入 / 输出参数」「此包的清单中没有列出节点类型」）、禁用态按钮。
  - `src` 全仓 `text-muted-foreground`：**180 → 132**（本分支基于的 master 尚未含 #6565 的 128 处；两批都落地后为 **228 → 52**）。
- **`NodesTab.tsx` 顺带过「改动即收缩」闸**：它基线 510 行已越过推荐上限，动它就必须降到 ≤500 —— 于是把 `CardRow` 与窗口化容器 `NodeCardList`（连同三个行高常量）**原样**搬进 `NodePreviewCard.tsx`（卡片与它的列表同住），`NodesTab.tsx` 510 → 389 行，行为一字未改。搬移后两条命名判据才对齐：R1 要求组件文件 PascalCase，而 `unicorn/filename-case` 只接受新建文件的 kebab-case —— 所以**不新建文件**，免得两条判据互斥。
- 判据未新立：四档下限仍由 `tests/text-tier-contrast.test.ts` 守着；本批相关用例 71 条全绿（含窗口化列表的 200 张卡兜底用例）。
- 审计报告的目录表**本批不动**：#6565 正改同一张表，两批又同时卡在平台侧回读，等两边都落地后由「`components/ui` 那批」一次改写到终态（余量只剩 52 处、全在原语里），避免两张表互相打架。
