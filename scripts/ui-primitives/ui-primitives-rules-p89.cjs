#!/usr/bin/env node
// @ts-nocheck -- UI 基元判据的规则表分片：P89（字面字号 text-[<数字>px]）
/**
 * `ui-primitives-rules.cjs` 的规则表分片 —— 单条 P89（ISSUE #6110）。
 *
 * ── 为什么有这条判据 ──────────────────────────────────────────────────
 *
 * 字面字号 `text-[12.5px]` / `text-[15px]` 是「档位缺了就长出字面量」的典型：
 * 同一屏里同一角色的标题各写各的 px，改主题 / 字号档时这一块不跟手；同一个值
 * 在多个文件各写一遍，改一处不同步就是两种字号。治理前实测 55 处 / 32 文件 /
 * 11 个不同值（12.5 有 17 处、15 有 12 处）—— 这些值早已是事实上的档位。
 *
 * 出口是 globals.css 的字号档（`text-2xs` / `text-3xs` / `text-4xs` / `text-xs`
 * / `text-sm` / `.u-title` …）。要新档就先加命名 token，不要在调用点写 px。
 *
 * ── 判据形态 ─────────────────────────────────────────────────────────
 *
 * 先剥注释（`stripComments`，与 P82/P88 同一台引擎），再数
 * `text-[<数字>px]` 的字面量。注释里记录历史的写法（如 `TypeChip` 的
 * 「原先写 text-[12px]」）不算违规。
 *
 * 豁免：无（`ui/` 也扫 —— 档位是全库的事；`UI_ALSO_SCANNED` 里登记了 P89）。
 *
 * ── 档位：硬闸 ───────────────────────────────────────────────────────
 *
 * 引入时同批清零（55 处全部归一到既有档位），因此直接进 `HARD_GATE_RULES`，
 * 不进棘轮基线。
 */
const { stripCommentsCached } = require("./ui-primitives-engine.cjs");

/** 字面字号：`text-[12.5px]` 这类任意值（不含 `text-[length:…]` 之外的花样）。 */
const LITERAL_FONT_SIZE = /\btext-\[\d+(?:\.\d+)?px\]/g;

module.exports = {
  P89: {
    label:
      "字面字号 text-[<数字>px]（应改用 globals.css 的字号档：text-4xs / text-3xs / text-2xs / text-xs / text-sm / .u-title）",
    count: (t) => (stripCommentsCached(t).match(LITERAL_FONT_SIZE) ?? []).length,
  },
};
