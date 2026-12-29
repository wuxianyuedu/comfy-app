/**
 * log-virtual — 日志面板的**虚拟滚动窗口**（纯逻辑，无 React、无 DOM）。规范 02 §2.6 要求大列表虚拟滚动：只渲染视口内几十行（满页 2000 行含行内 span 约 1.5 万节点，布局成本就是「切到 1000+ 页签明显卡顿」，ISSUE #609）。
 * 行高用**常量**而非 `measureElement`（动态测高在 2s 一轮刷新里会打断滚动）：单行 29px、多行每行 +20px，视图 class 必须与常量对齐，改字号行距要同步改这里。
 * 误差由 `overscan` 与总高钳位兜住；贴底「滚到哪行」的纯算术也在这里（ISSUE #637），视图只问 DOM 拿目标几何。
 */

/**
 * 一行（未换行）的像素高度：`text-sm` + `leading-5` + `py-1` + 1px 下边框。
 * 必须与 `LogRow` 的 class 对齐。
 */
import { clamp } from "~/lib/clamp";
import { ceilDiv } from "~/lib/page-window";

import type { LogFontSize } from "./log-display-prefs";

/** 行密度档（与 `log-display-prefs` 的偏好同一套值；ISSUE #4567 的「日志项间隔大小配置」）。
 *  档位只改行的上下内边距，正文行高不变。 */
export type LogDensity = "compact" | "standard" | "relaxed";

/** 各档的**单侧**内边距像素（与 `LogRow` 的 `py-*` class 对齐：compact=py-0.5、standard=py-1、relaxed=py-3）。
 *  三档整体下调一档（ISSUE #4716）：标准档 4（行高 29）即下调前的「紧凑」，宽松档 12（行高 45）
 *  即下调前的「标准」；新紧凑档 2（py-0.5）比原最窄档再收一档。 */
const DENSITY_PADDING: Record<LogDensity, number> = { compact: 2, standard: 4, relaxed: 12 };

/** 字号档的正文像素（`text-xs` / `text-sm` / `text-base`）。行是 `font-mono`：
 *  字符宽与字号严格成正比，折行容量的宽度折算按这个比例走（`layoutRows`）。 */
export const FONT_PX: Record<LogFontSize, number> = { small: 12, standard: 14, large: 16 };

/** 字号档的**行盒**高度（与 `LogRow` 的 leading class 同口径）：小档字更小但行盒仍是
 *  20px（与级别徽标 `h-5` 同高，行高不变）；大档 24px 由正文行决定（徽标 20 不撑行）。
 *  三档都满足 #4744 的判据：行内没有比正文行盒更高的子项，上下留白对称。 */
export const LOG_LINE_BOX: Record<LogFontSize, number> = { small: 20, standard: 20, large: 24 };

/** 正文一行的像素高度（`text-sm` + `leading-5` = 20px 行盒，与级别徽标 `h-5` 同高），
 *  不含行内边距与分隔线。行内所有子项都不得超过这个高度，否则单行行的
 *  「文字上方 / 下方」空隙不等（ISSUE #4744）。 */
export const LOG_ROW_CONTENT = 20;

/**
 * 标准档的行高（正文 20 + `py-1` 上下 8 + 下边框 1 = 29，与 {@link LOG_ROW_SINGLE} 同值）。
 * 密度档的行高走 {@link rowHeightFor}；本常量保留给「不关心密度」的既有消费方
 * （stories / VirtualLogList 的兜底）。
 */
export const LOG_ROW_SINGLE = 29;

/** 按密度与字号给**普通日志行**的估算高度（虚拟化行盒高度；估算 ≥ 实际，不足会裁内容）。 */
export function rowHeightFor(density: LogDensity, fontSize: LogFontSize = "standard"): number {
  return LOG_LINE_BOX[fontSize] + DENSITY_PADDING[density] * 2 + 1;
}

/**
 * 估算行高时从面板总宽扣掉「非正文列」的固定开销（时刻 + 级别徽标 + 来源 + 复制按钮 + 内边距 + 列间距，
 * 约 260px）。`countLines` 算软换行用的是**正文列**可用宽度：此前直接拿整宽估算会低估行数，正文被
 * `overflow-hidden` 裁掉（「超出边框看不全」）。取偏保守值——宁可多留空白，也不让内容跑到视口外。
 */
export const LOG_MESSAGE_OVERHEAD = 260;

/** 换行显示时，**每一行文字**的像素高度（`leading-5` 下的 14px 行盒 = 20）。 */
export const LOG_ROW_LINE = 20;

/**
 * **展开**的日志行高度（常量，不是量出来的）。展开内容交给 `JsonViewer`（自带工具栏 / 搜索与内部滚动），
 * 树的展开与搜索跳转都不改变**行**高，行高只由这个常量决定——这正是虚拟滚动的「可枚举」：`layoutRows`
 * 不必测 DOM 就能给位置，滚动位置与内容不会错开。取 360 ≈ 单行(29) + 一份够用的 JSON 视口。
 */
export const LOG_ROW_EXPANDED = 360;

/** 上下各多渲染几行：常量行高的小误差与快速滚动都不会露出空白。 */
export const LOG_VIRTUAL_OVERSCAN = 12;

/**
 * 视口**尚未量到**时（打开面板的首帧；jsdom 也在此）渲染的行数上限（#4361）。
 * 此前这一档整页渲染：2000 行 ≈ 1.5 万 DOM 节点一次性挂载，真机打开冻结数秒
 * （量测靠挂载后的 ResizeObserver，首帧必然未量到）。改为只渲染**贴底的最后
 * 一段**——页 1 贴底语义下用户看到的就是这段，量测到位后虚拟窗口接管。
 */
export const UNMEASURED_WINDOW_ROWS = 120;

/**
 * 估算出的总高度上限。浏览器对 `scrollHeight` 有精度上限（约 33,554,400px），超过后滚动位置会失真；
 * 这里取更保守的值并**按比例压缩映射**（§2.1.1 第 3 条），牺牲极端情况下的物理精度换整体稳定。
 * 一整页（`LOG_PAGE_SIZE` 行 × `LOG_ROW_SINGLE`）只有几万像素，它只对「超长单行堆满一整页」生效。
 */
export const LOG_SCROLL_MAX = 8_000_000;

/**
 * 一条日志在页面里的高度：`wrap` 为假时行不换行（`truncate`），恒为 {@link LOG_ROW_SINGLE}；为真时按显式
 * 换行符与软换行估算（软换行数由字符数除以每行容量，而容量取决于面板宽度）。这里只求「不低估」：低估会让
 * 下面几行被推到视口外，高估只是多留一点空白。
 */
export function estimateRowHeight(
  message: string,
  wrap: boolean,
  density: LogDensity = "standard",
  fontSize: LogFontSize = "standard",
): number {
  if (!wrap) {
    return rowHeightFor(density, fontSize);
  }
  const lines = Math.max(1, countLines(message));
  return rowHeightFor(density, fontSize) + (lines - 1) * LOG_LINE_BOX[fontSize];
}

/**
 * 消息在面板里**至少**占几行。显式换行（`\n`，多行 JSON payload）逐段数；每段再按宽度拆软换行——容量按
 * **最窄的字**算。宽度按**码点求和**而不是「字符数 × 单一系数」：此前 13px 的单一系数对纯 ASCII 长行
 * （实际 ≈8.4px/字符）会高估近一半行数，行盒被撑出成片空白——正是「内容一行、占了两行空间」的来源
 * （ISSUE #4567）。系数取 ASCII 9 / 宽字符（CJK 等）15：仍略高于真实均值（估算不许低于实际，否则
 * `overflow-hidden` 会裁内容），但不再成倍高估。
 */
export function countLines(message: string, availableWidth = 0): number {
  const segments = message.split("\n");
  /* 行尾换行符产生的**末尾空段**不算独立的一行：一条以 `\n` 结尾的消息会被拆出
   * 一个空末段，若按它计数就会多估一整行空白（「只显示一行却占了两行空间」）。
   * 段中间的空段（空行）仍保留——它确实是一行。 */
  while (segments.length > 1 && segments.at(-1) === "") {
    segments.pop();
  }
  if (availableWidth <= 0) {
    return segments.length;
  }
  let total = 0;
  for (const segment of segments) {
    let widthUnits = 0;
    for (const ch of segment) {
      /* 界限 = CJK 部首扩展区起点（U+2E80）：之后的字符按宽字符计。字符串比较
       * 对 BMP 字符与码点序一致——这里刻意不用数字字面量（数字分组分隔符的
       * lint 档对 4~5 位数字给不出合法形态）。 */
      widthUnits += ch >= "⺀" ? 15 : 9;
    }
    total += Math.max(1, ceilDiv(widthUnits, availableWidth));
  }
  return Math.max(1, total);
}

/** 一条日志在列表里的位置与高度（见 {@link layoutRows}）。 */
export type RowLayout = {
  /** 该行的估算高度（像素）。 */
  size: number;
  /** 该行上边缘距列表顶部（不含顶部留白）的像素数。 */
  start: number;
};

/** {@link layoutRows} 的两类**按 id 点名**的行（见下方说明）。 */
export type LogLayoutOptions = {
  /** 行密度（ISSUE #4567 的间隔配置）：普通行与折叠行的高度随它走。 */
  density?: LogDensity;
  /** 已展开的行 id：固定为 {@link LOG_ROW_EXPANDED}。 */
  expandedIds?: ReadonlySet<string>;
  /** 字号档（ISSUE #4746）：行盒高度与折行容量（字符宽 ∝ 字号）随它走。 */
  fontSize?: LogFontSize;
  /**
   * **实测高度出口**（按消息原文查询）：估算的字符宽度系数只能取均值，与实际渲染高度会有出入 ——
   * 行盒用 minHeight 渲染、内容实测后经这里回填，位置表以实测值为准：比估算高时撑开（不再被固定
   * 行高截断、与后一行重叠，ISSUE #4618），比估算矮时收窄（估高偏保守多出的空行不再显示，
   * ISSUE #4715）。键用消息原文而不是下标：尾窗滑动时下标会移，消息与高度一一对应（同文同高）。
   */
  heightOf?: (message: string) => number | undefined;
  /**
   * 折叠态**强制单行**的行 id（comfy-cli 原始 JSON 行）。这类行的完整原文（可能几十 KB、不含换行符）在
   * `wrap` 下会被 `countLines` 按宽度估成几百行——既是错的显示（原文本该折起）也是错的滚动长度。
   * 折叠态恒为一行摘要，完整内容交给展开态，因此不参与换行估高。
   */
  singleLineIds?: ReadonlySet<string>;
};

/**
 * 估算整页每一行的位置与高度。**整页算一遍**而不是按需累加：位置是单调前缀和，`start[i]` 必须对得上
 * `sum(size[0..i-1])`，否则 `translateY` 与滚动条各说各话；整页 2000 次乘法远低于一帧预算（实测 < 1ms）。
 * `options` 的两类行按 **id** 点名（不用下标）：分页窗口随新日志前移，下标不稳定，而 id 与日志一一对应。
 * 实测出口（`heightOf`）按**消息原文**查询，同理不受下标滑动影响。
 */
export function layoutRows(
  entries: ReadonlyArray<{ id?: string | undefined; message: string }>,
  wrap: boolean,
  availableWidth = 0,
  options: LogLayoutOptions = {},
): { rows: Array<RowLayout>; totalSize: number } {
  const {
    expandedIds,
    singleLineIds,
    heightOf,
    density = "standard",
    fontSize = "standard",
  } = options;
  const base = rowHeightFor(density, fontSize);
  /* 字号档的每行增量（小 / 标准 = 20，大 = 24，见 {@link LOG_LINE_BOX}）。 */
  const lineHeight = LOG_LINE_BOX[fontSize];
  /* 折行容量按字号折算：行是 `font-mono`，字符宽 ∝ 字号——大字号下同样的正文列宽
   * 装得下的字更少（估少了会裁字），小字号反之。宽度按 `FONT_PX` 比例折算后再数行，
   * 9/15 的保守系数在折算后仍保守。 */
  const tierWidth = Math.round(availableWidth * (FONT_PX.standard / FONT_PX[fontSize]));
  /* `Array.from` 而不是 `new Array(n)`：后者在 lint 下是 `any[]`，会一路传染到
     下面的 `rows[i]` 赋值上。 */
  const rows: Array<RowLayout> = Array.from({ length: entries.length }, () => ({
    start: 0,
    size: base,
  }));
  let start = 0;
  for (const [i, entry] of entries.entries()) {
    const id = entry.id;
    let size: number;
    if (id !== undefined && id !== "" && expandedIds?.has(id) === true) {
      size = LOG_ROW_EXPANDED;
    } else if (id !== undefined && id !== "" && singleLineIds?.has(id) === true) {
      size = base;
    } else {
      /* 每行的行数只数一次：estimateRowHeight 与 countLines 都靠它推高度。 */
      const lines = wrap ? countLines(entry.message, tierWidth) : 1;
      size = base + (lines - 1) * lineHeight;
      /* 实测校正**双向**采纳（ISSUE #4715）：内容比估算矮（估高系数偏保守、
       * 多估出一行）时按实测收窄，行内不再留出成片空白；比估算高时照旧撑开，
       * 不裁字。下限钳在单行档（内容至少一行）。展开行 / 强制单行的口径另有
       * 出处，不随实测变。同文同高。 */
      const measured = heightOf?.(entry.message);
      if (measured !== undefined) {
        size = Math.max(base, measured);
      }
    }
    rows[i] = { start, size };
    start += size;
  }
  return { rows, totalSize: start };
}

/**
 * 滚动位置 → 要渲染的行区间（左闭右开）。四条边界缺一不可：`overscan` 上下各留几行（快速滚动 / 估高
 * 小误差不露空白）；**空列表返回空区间**（`end` 不得为负）；行数不足一屏时给全量（`end` 不超过
 * `rows.length`）；`scrollTop` 为负 / `NaN`（jsdom 与初次布局）当 0 处理。
 */
export function visibleRange(
  rows: ReadonlyArray<RowLayout>,
  scrollTop: number,
  viewportHeight: number,
  overscan = LOG_VIRTUAL_OVERSCAN,
): { end: number; start: number } {
  const count = rows.length;
  if (count === 0) {
    return { start: 0, end: 0 };
  }
  const top = Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : 0;
  const height = Number.isFinite(viewportHeight) ? Math.max(0, viewportHeight) : 0;
  const pad = Math.max(0, overscan);

  const first = firstVisibleRow(rows, top);
  const last = firstVisibleRow(rows, top + height);
  const start = Math.max(0, first - pad);
  const end = Math.min(count, last + 1 + pad);
  return { start, end: Math.max(start, end) };
}

/**
 * 位置 `offset` 落在哪一行的**下标**（二分）。二分而不是线性扫描：滚动事件每帧都要一次，线性扫 2000 行
 * 在慢速设备上会直接体现为掉帧；`rows` 的 `start` 单调递增，因此二分成立。
 */
export function firstVisibleRow(rows: ReadonlyArray<RowLayout>, offset: number): number {
  if (rows.length === 0) {
    return 0;
  }
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((rows.at(mid)?.start ?? Number.POSITIVE_INFINITY) <= offset) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low;
}

/**
 * 估算总高 → 撑开滚动条的实际高度（超限时按比例压缩，见 {@link LOG_SCROLL_MAX}）。同时给出 `ratio`：
 * 滚动位置要跟着这个比例反向换算，否则「压缩后的列表」里滚一半对应的是真实高度里的另一处。
 */
export function scrollHeightOf(estimated: number): {
  compressed: boolean;
  height: number;
} {
  /* 取不到 / 负数一律当 0：`Math.max(0, NaN)` 是 NaN，直接交给 style 会得到
   * 一个非法的 `height: NaNpx`（浏览器静默忽略，滚动条长度就与内容对不上了）。 */
  if (!Number.isFinite(estimated) || estimated <= 0) {
    return { height: 0, compressed: false };
  }
  if (estimated <= LOG_SCROLL_MAX) {
    return { height: estimated, compressed: false };
  }
  return { height: LOG_SCROLL_MAX, compressed: true };
}

/* ── 贴底（pin）：新日志到达时把「已读水位」钉住 ────────────────────────
 * 面板贴底时不追最新，只把**基线**（用户读到的最后一条）钉在原地，新行在它下面累积（见 `LogPanel`
 * 的贴底 effect，ISSUE #262 复审）。三个判据抽成纯函数：位置算得对是可见结果的前提（「滚不到底」正是
 * 这里算歪的），DOM 只提供「目标行有没有渲染 / 它的几何」，算术不留在视图里。 */

/**
 * 贴底目标行的**页内序号**：`max(基线, 已追到哪)`，并钳到本页最后一条。取 max 是为了「新行一条条露出来」
 * （不跳空），钳到末条是为了不被后面的新行无限拖走。
 */
export function pinTargetIndex(baseline: number, applied: number, bottomIndex: number): number {
  return Math.max(clamp(baseline, 0, bottomIndex), clamp(applied, 0, bottomIndex));
}

/**
 * 贴底要写入的 `scrollTop`：让目标行**贴住视口底边**。几何**只取自位置表** `rows[...]`：① 它是
 * `translateY`（渲染）与滚动条（总高）共用的同一份口径，真实节点的 `offsetTop + offsetHeight` 是第二套
 * 坐标、会在窗口边界分叉；② 虚拟化后 offsetParent 是 `translateY` 内层容器，`offsetTop` 回答「它在当前
 * 窗口里的位置」，拿它算会把视口拉回窗口起点（e2e 的「滚不到底」）。窗口外的目标行也走同一张表，两轮同解。 */
export function pinScrollTop(
  geometry: { size: number; start: number },
  viewportHeight: number,
): number {
  const viewport = Number.isFinite(viewportHeight) ? Math.max(0, viewportHeight) : 0;
  const next = geometry.start + geometry.size - viewport;
  return Number.isFinite(next) ? Math.max(0, next) : 0;
}

/**
 * 贴底这一轮**该不该动、动到哪一行**：返回目标行序号，`null` 表示本轮不动。两层判据：
 * ① 目标 = {@link pinTargetIndex}（基线/已追到哪取大，钳到末条）；② **用户接管了滚动就不动**——
 * 当前位置 `scrollTop` 已不是本 effect 上次写入的 `appliedTop`，说明用户滚到了别处；贴底只负责钉住
 * 已读水位、不把用户按回水位（覆盖会把「滚不到底」做成常态）。容差 1px 吸收浏览器的小数取整。 */
export function pinPlan(input: {
  applied: number;
  appliedTop: number;
  baseline: number;
  bottomIndex: number;
  scrollTop: number;
}): number | null {
  const targetIndex = pinTargetIndex(input.baseline, input.applied, input.bottomIndex);
  const userTookOver =
    input.applied === targetIndex && Math.abs(input.scrollTop - input.appliedTop) > 1;
  return userTookOver ? null : targetIndex;
}
