# UI 浮层层级与 z-index 刻度

> 本分篇承接 [16-shadcn-ui与表单校验.md](16-shadcn-ui与表单校验.md) 的 §16.2.5：浮层层级刻度表与机器强制口径。

#### 16.2.5 浮层层级是一张刻度表（P2 、 P4，机器强制）

浮层收拢过程中暴露出第二处不一致：**层级各处一套魔数**。同一件事（下拉浮层）
在 `MultiSegmentPopover` 是 `9999`、`WorkflowSeedModeButton` 是 `9999` 配 `9998`
遮罩、节点 JSON 浮层用 `9000`/`9001`，全屏抽屉散落 `10005`/`10020` ——
谁也说不清「它比谁高」，新增一层只能再编一个更大的数。

P2 先把自搓浮层收进 `ui/` 原语、定下两条刻度；**P4 复查时余量里仍有 7 处
自成一档**（`9998` / `z-[ 10000 ]` / `z-[ 10020 ]` / `z-80` / `z-60` / 全屏视图的
`z-50` / `studio/logs` 的 `z-99`+`z-200`）。所以这里不再只定两条，而是**一张成体系
的刻度表** —— 每一档都对得上一类真实存在的浮层关系，不是「把魔数换个名字」。

**数值同时定义在两处**（`src/app/globals.css` 的 `@theme` 供工具类，
`src/lib/shell/overlay-z.ts` 供行内 `zIndex`），两处必须一致 —— 由
`src/lib/shell/overlay-z.test.ts` 逐档钉住。`zClass(tone)` 由档名派生工具类名，
不手抄第二份 `z-*` 字符串表。

| 档            | 值   | 工具类         | 谁在这一档                                                      | 判据                                           |
| ------------- | ---- | -------------- | --------------------------------------------------------------- | ---------------------------------------------- |
| `Z.base`      | 10   | `z-base`       | **局部叠层下限**：画布节点内容 / 子图、卡片内遮罩、节点内浮标   | 参照点是**自己的定位祖先**，比较对象在容器内部 |
| `Z.canvasUi`  | 20   | `z-canvas-ui`  | 画布 chrome：工具栏 / 侧栏 / 面板 / 角标提示                    | 压过节点，但仍在**所处容器**那一层             |
| `Z.canvasMax` | 30   | `z-canvas-max` | 画布最上层：IO 预览 / 底部工具栏 / 固定触发钮                   | 压过 `canvasUi`，仍不越出容器                  |
| `Z.modal`     | 90   | `z-modal`      | **模态遮罩与抽屉**、全屏视图、消息中心                          | 应用内的「顶」（`Z.overlay` 是它的旧名，同值） |
| `Z.popup`     | 100  | `z-popup`      | **挂在 `body` 的浮层**：下拉 / 气泡 / 右键菜单 / 节点 JSON 浮层 | 由模态内的控件打开，**必须压过 `modal`**       |
| `Z.toast`     | 1000 | `z-toast`      | 全局提示、底部状态栏                                            | 任何浮层之上                                   |
| `Z.chrome`    | 2000 | `z-chrome`     | **应用级 chrome**：窗口标题行（页签 + 最小化/最大化/关闭）      | 恒在最上；**可点性由层级保证**（见判据 4）     |

**四条判据（缺一条这张表就会退化回「一串更大的数」）**：

1. **`modal` 刻意不进 1000~1200 区间**：那是 React Flow 给节点选中态（约 1010）
   与悬浮态（1180，见 `globals.css`）留的位，应用模态插进去会和节点争层级。
2. **`popup` 必须高于 `modal`**：`ui/select` / `ui/popover` / `ui/dropdown-menu` /
   `ui/tooltip` 都是 portal 到 `body` 的，而它们常常**由模态内部的控件**打开。
   低于模态 = 点得开、点不中（同 §16.2.4 的日志面板回归）。
   `studio/logs` 的层级契约因此不再自成一档，直接取 `Z.modal` / `Z.popup`。
3. **画布内部的层级属于本表，但只在容器内比较**：它们从 `base` 起排，是为了让
   「同一个容器内部的关系有名字」，而不是「要和模态比高低」。跨容器比高低是
   误用 —— 那些元素压根不在同一个层叠上下文里。
4. **`chrome` 严格高于其余每一档 —— 标题行的可点性由层级保证**（第三次
   回归）。这是与 §12.8.1「几何让位」**互补的另一半**：`top-title-bar` 让位只保证
   标题行「不被盖住、不被压暗」，**不保证可点**。标题行自身是流内元素
   （`z-index: auto`），任何**后出现在 DOM 里**的定位元素都会在命中测试里压过它，
   而**第三方浮层不受本仓库让位规则约束**：base-ui 的 Dialog 在 modal 打开时往
   `body` 注入 `InternalBackdrop`（`div[data-base-ui-inert]`，
   `position: fixed; inset: 0; z-index: auto; pointer-events: auto`），它铺满整个
   视口（含标题行）。实测现场：「启动日志（comfyui-runtime.log）」点全屏后，
   页签与右上角的最小化/最大化/关闭**整排点不动**（遮罩在 `elementFromPoint`
   里赢下了顶部 36px）。
   取层级一律走 `TITLE_BAR_CHROME_CLASS`（`~/lib/full-screen-layer`，= `relative
   z-chrome`）；`relative` 不能省 —— `z-index` 对 `position: static` 的元素不生效
   （flex item 是特例，但依赖「父容器恰好是 flex」会让层级在布局重构后静默失效）。
   底部状态栏不在此列：它已经是 `fixed` + `z-toast`（正数层级），不会被 `z-index:
   auto` 的遮罩压过。

**两条硬约束（不在表里的写法一律阻断）**：

- 行内数字 `zIndex: 7` 与任意值写法 `z-[ 10000 ]`（规范 03 §3.2 已禁 arbitrary）
  **全库清零**，属硬闸；
- 刻度之外的**裸数字具名档**（`z-9999` / `z-80` / `z-99` …）—— 写得出来就说明
  又编了一档，**存量已清零、同为硬闸**（收尾时从棘轮翻上来：
  棘轮车道没有成员之后，留着那份基线只剩「手改 JSON 就能把新违规登记成存量」
  这一条通道，而那是硬闸类本来没有的中间态，见 §13.6.2 的两类对照）。

```bash
pnpm ui:overlay-z            # 检查（Z1/Z2/Z3 三条硬闸，pre-commit D 组「浮层层级刻度棘轮」）
pnpm ui:overlay-z:report     # 只出清单（排批次用，不判失败；清零后的自证靠它）
```

**范围与豁免**（`scripts/gates/check-overlay-z.cjs` 的 `SCAN_DIRS` / `EXEMPT_DIRS`，
与本节同源）：扫 `src/components/**` + `src/app/**`；豁免
`src/components/ui/**`（shadcn **工具生成、尽量不手改**的目录，§16.1 ——
基元内部的 `z-50` 改成项目档会在下一次 `shadcn add` 被改回去，而机械换算
只会算错：`z-50` 在工具生成的语义里是「弹层」，在刻度表里对应的是 `popup`，
不是它数值上靠近的 `modal`）、`<feature>/hooks/**`（§16.2.1 第②层是逻辑层）、
`*.test.*` / `__tests__/**`。

**为什么豁免不是「灰区」**：`ui/` 里真正需要**语义正确**的那几处（`dialog` /
`sheet` 是模态档，`popover` / `dropdown-menu` / `select` / `tooltip` 是弹层档，
`dialog-overlay` 的遮罩是模态档）已经显式改成 `z-modal` / `z-popup`；剩下未改的
`z-50` 是工具生成的形态，判据够不着它们，而**改了反而更危险**（会被重新生成覆盖）。

**内容层的遮罩不在此列**：浮层遮罩的 class 串统一由
`src/components/ui/dialog-overlay.ts` 的 `dialogBackdropClass()` 产出，
`ui/dialog` 的 `DialogContent` 与 `ui/sheet` 的 `SheetContent` **默认各铺一份**，
它同时承载「顶部让出标题行」的硬规则（：遮罩曾铺满视口，把页签与
窗口按钮一起盖住）。

**模态弹窗默认带遮罩是一条规定，不是一个可选项**：base-ui 的
`DialogPortal` 只自动注入一层 `InternalBackdrop`（`role="presentation"`、
`pointer-events` 兜底 + 外部点击判定），它是**透明**的 —— 只负责「点弹窗外关掉」，
**不负责好看**。此前 `DialogContent` 就停在这里：弹窗背后又亮又像能点，用户分不清
哪块是活的（实测现场：数据库过期确认弹窗背后整块首页照常发光）。现在
`DialogContent` 默认渲染 `DialogOverlay`，`showOverlay={false}` 是唯一的退出阀
（只给「本就要贴宿主、不该压暗背后」的极少数内嵌场景）。**别在调用处再铺一份** ——
那会与它叠成两层。遮罩底色是语义 token `--color-scrim`（浅 / 深两态各自取值），
「压暗了多少」由 `tests/dialog-backdrop-contrast.test.ts` 从编译产物真量。

**为什么 `lib/full-screen-layer.ts` 的 `overlayClass` 参数不变**：它是**定位**
判据（顶部让出标题行），层级由调用方经 `zClass` 参数给 —— 两件事分开，才让
「让位」这条硬规则（`check-title-bar-clearance.cjs`）不被层级改名牵动。
P4 之后所有调用方传的都是 `zClass("modal")` / `zClass("canvasMax")`。
