#!/usr/bin/env node
/**
 * `ui-primitives-rules.cjs` 的规则表分片 —— 单条 P91。
 *
 * ── 为什么有这条判据（ISSUE #6235）─────────────────────────────────────
 *
 * `Button` 的纯图标用法可以用「文字档 size + `p-0` + svg 的 `data-icon`」拼出来，
 * 而它必然偏心：文字档（`xs`/`sm`/`default`/`lg`）自带
 * `has-data-[icon=inline-start]:pl-*`，只给左侧塞内边距，`p-0` 压不住带
 * `has-data-` 前缀的条件类。ISSUE #6223 修掉两处现场，但没有判据拦住下一个
 * 调用点。合规出口是 `size="icon-sm"` 等方形档。
 *
 * ── 判据形态 ──────────────────────────────────────────────────────────
 *
 * 三条同时成立才计一处（`countIconOnlyButtonBox`）：
 *   ① `size` 缺省（= default）或静态值属于 `{xs, sm, default, lg}`；
 *   ② `className` 静态串里有 `size-<数字>`（同一个 utility 同时给宽高，盒子被
 *      压成方形）；
 *   ③ `<Button>` **直接子节点**里有带 `data-icon=` 的 icon（`has-data-[icon=*]`
 *      只吃直接子级，与 P81 同一条边界）。
 *
 * 只认静态字面量：`size={expr}` / `className={cn(…)}` 静态判不了，**不计**，
 * 避免把动态拼装误报成违规。命中即阻断；引入时全库实测 0 处（#6223 已清完），
 * 无基线、无 `--update`。
 */
const { countIconOnlyButtonBox } = require("./ui-primitives-engine.cjs");

/**
 * @param {string} source
 * @returns {number}
 */
function countP91(source) {
  return countIconOnlyButtonBox(source);
}

module.exports = {
  P91: {
    label:
      '纯图标 Button 误用文字档 size + 方形盒子（应走 size="icon-sm" 等方形档；文字档的 has-data-[icon=inline-start]:pl-* 只补左侧，icon 必然偏心）',
    count: countP91,
  },
};
