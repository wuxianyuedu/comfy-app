#!/usr/bin/env node
// @ts-nocheck -- UI 基元判据的规则表分片：P89（本仓基元组件用原生 `title=`）
/**
 * `ui-primitives-rules.cjs` 的规则表分片 —— 单条 P89。
 *
 * ── 为什么有这条判据（ISSUE #6117）─────────────────────────────────────
 *
 * 同一个「原生 `title=`」治理线此前有两个锚点，都在源码表面：
 *   · **P82** 只认 `<Button`；
 *   · **P88** 只认小写 host 标签（`<span>` / `<div>` …）。
 *
 * 两者之间留下一个没人管的**基元组件层**：`<Toggle>` / `<Checkbox>` /
 * `<Badge>` / `<PopoverTrigger>` / `<FieldLabel>` / `<Textarea>` 这些组件把
 * `...props` 原样铺到 DOM 上，`title=` 照样变成浏览器画的 tooltip —— 只有鼠标
 * 悬浮才看得到，键盘 Tab 与读屏都拿不到。P88 整体跳过 capitalized 组件是
 * 有意的（静态判据分不清组件自有 `title` prop 与透传到 DOM 的原生 `title`），
 * 代价就是这一层全在盲区里。
 *
 * 出口与 P82 / P88 同一件东西：`~/components/ui/hint` 的 `<Hint label=…>`。
 * 需要包一层时把 `<Hint>` 放在**外层**（别的 trigger 在内、Hint 在外），不要
 * 拿它当别的触发器的 `render` 承载体（见 `hint.tsx` 的接缝说明）。
 *
 * ── 判据形态 ──────────────────────────────────────────────────────────
 *
 * 锚点是 `ui-primitives-engine.cjs` 的 `TITLE_PRIMITIVE_TAGS` —— **逐个列出的
 * 基元组件名单**，不是按 capitalization 前缀猜。这样：
 *   · `<Toggle title="…">` 命中；
 *   · `<EmptyState title="…">` / `<ConfirmDialog title="…">` 不命中（自有 prop）；
 *   · `<ListBadge title="…">` 命中（它曾经把 `title` 透传给 `<Badge>`，本批改成
 *     调用点用 `<Hint>` 包住，并删掉了这个 prop）。
 *
 * 五档与 P82/P88 逐条同口径（`countPrimitiveTitle`）：只有 static / dynamic 计
 * 违规；empty 等同没写；`{...props}` 展开的 unknown 单列人工抽查。
 *
 * 本批引入时实测 **21 处 / 20 文件**（`src/**` 全扫描面，含 `ui/` 自身），一次
 * 治理清零后直接进 `HARD_GATE_RULES` —— 存量本就只有这一批，不走棘轮那条路径。
 */
const { countPrimitiveTitle } = require("./ui-primitives-engine.cjs");

module.exports = {
  P89: {
    label:
      "本仓基元组件用原生 title=（应走 ~/components/ui/hint 的 <Hint label=…>；与 P82 <Button> / P88 host 标签同一条治理线）",
    count: (t) => countPrimitiveTitle(t).violations,
  },
};
