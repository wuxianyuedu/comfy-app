/**
 * log-row-style — 日志行的**纯**渲染样式与分片（无 React、可单测）：可判定逻辑从视图拿出来，
 * 视图只做「分片 → className」。数据来源两类：① 行文本自带 ANSI SGR（子进程原始输出）；
 * ② 无 ANSI 时的语义上色（`[OK]`/`[STEP]`/URL/路径、logrus 的 `level=`）。
 */

import type { LogLevel } from "./log-store";
import {
  colorizeLogrusLine,
  hasSgr,
  parseAnsiSegments,
  type AnsiStyleKey,
} from "~/lib/log/log-ansi";
import { findLogPathTokens } from "~/lib/log/log-path-tokens";

/** 行文本里识别出的词法分片。`style` 为空 = 按级别默认色渲染。 */
export type RowToken = {
  /** 语义样式键（与 ANSI 样式键同一套，视图映射成 className）。 */
  style?: AnsiStyleKey | undefined;
  text: string;
};

/** 日志级别的徽标配色（视图与测试共用同一份表）。级别是**状态语义**，走项目语义 token
 *  （§4.11.1 / P71）：info→`--color-info`、warn→`--color-warning`、error→`--color-danger-strong`
 *  （与 status-badge/alert 同源，消除「log 用 rose、全局用 destructive」的不一致）；debug 走 subtle。
 *  token 内部已含深浅两态，不再写 `dark:`。
 *  视觉稿（Ardot「日志面板 · 重设计」）为**无边框软底**：底色即层级，不再另描一圈边。 */
export const LEVEL_BADGE_STYLES: Record<LogLevel, string> = {
  debug: "bg-subtle text-ink-muted",
  info: "bg-info/15 text-info-strong",
  warn: "bg-warning/15 text-warning-strong",
  error: "bg-destructive/15 text-danger-strong",
};

/** 级别徽标的中文展示名（设计稿以中文级别词替代此前的英文大写）。 */
export const LEVEL_BADGE_LABELS: Record<LogLevel, string> = {
  debug: "调试",
  info: "信息",
  warn: "警告",
  error: "错误",
};

/**
 * 级别按钮**选中态**的样式（用户反馈「浅色主题看不到选中的是哪一项」）。此前只有 `bg-subtle`，
 * 浅色下 `--color-subtle` 与行头底色 `--color-surface-1` 同值（#f7f8fa），选中完全不可见。
 * 现在底色 `bg-primary/12` + 描边 `ring-primary/45` + 字重 `font-semibold` 三层表达；级别色不参与选中判定。
 */
export const FILTER_SELECTED_STYLES = "bg-primary/12 ring-1 ring-primary/45 font-semibold";

/**
 * `ToggleGroupItem` 那一档的选中样式（设计稿的分段控件语言）：轨道是 `bg-subtle`，
 * 选中段**浮起**——底色换成面板色 + 一层小投影 + 字重。底色要加 `!`：基元 `ui/toggle`
 * 的选中档 `data-pressed:bg-muted` 特异性高于裸 utility，不压一层就永远轮到它。
 * 深色下面板比轨道深一档，与 shadcn Tabs 的 `data-active:bg-background` 同族，
 * 靠投影与字重把「选中的是哪一项」读出来（ISSUE #609 的判据由测试按 token 断言）。
 */
export const FILTER_SELECTED_ITEM_STYLES = "bg-panel! shadow-sm font-semibold";

/** 日志级别的正文配色（视图与测试共用同一份表）。级别是状态语义，走语义
 *  token（§4.11.1 / P71）：warn→`text-warning-strong`、error→
 *  `text-destructive`（与徽标同源）；info/debug 本就是 ink 系中性档。 */
export const LEVEL_TEXT_STYLES: Record<LogLevel, string> = {
  debug: "text-ink-soft",
  info: "text-ink-field",
  warn: "text-warning-strong",
  error: "text-danger-strong",
};

export function hasAnsi(text: string): boolean {
  /* 判据走 `~/lib/log/log-ansi` 的 `hasSgr`（规范 16 §16.2.4.58）——
   * 转义符字面量只有那个模块写，这里不再自己持一份正则。 */
  return hasSgr(text);
}

/**
 * 无 ANSI 时的词法上色：`Write-Host` 的颜色不会进文件，面板按 token 复原终端观感（时间戳调暗、`[OK]` 绿、URL 蓝、路径紫）。
 * **路径区间不在这条正则里**：取自 `findLogPathTokens`，与「点一下定位」同判据；两份判据漂移会把 `C:\Program Files\…\pwsh.EXE` 切成两段假路径，现在一条路径恒在一个分片里完整落地（判据见 `log-row-style.test.ts`）。
 * 类别前缀（模块 / 组件 / 会话短 id / 阶段标记）也在这里收口：它们是「这条日志从哪来」的
 * 元信息，不是正文——全部按正文色渲染时，一行里前缀比内容还长、喧宾夺主（ISSUE #4567：
 * 类别保留，但退到背景层）。 */
const TOKEN_RE =
  /(?:\[\d{2}:\d{2}:\d{2}\]|\[OK\]|\[STEP\]|\[WARN\]|\[ERROR\]|\[INFO\]|\[DEBUG\]|PID\s*[:：]\s*\d+|https?:\/\/[^\s]+|>>>|\[orchestrator\]|\[launcher\]|\[dev-launcher\]|\[tauri\]|\[ComfyAPP\]|\[app_lib(?:::[a-z_]+)?\]|\[[0-9a-f]{5,8}\])/gi;

const TOKEN_STYLES: Array<{ pattern: RegExp; style: AnsiStyleKey }> = [
  { pattern: /^\[\d{2}:\d{2}:\d{2}\]$/, style: "gray" },
  { pattern: /^\[OK\]$/, style: "green-bright" },
  { pattern: /^\[STEP\]$/, style: "cyan-bright" },
  { pattern: /^\[WARN\]$/, style: "yellow-bright" },
  { pattern: /^\[ERROR\]$/, style: "red" },
  { pattern: /^\[INFO\]$/, style: "gray" },
  { pattern: /^\[DEBUG\]$/, style: "gray" },
  { pattern: /^PID\s*[:：]/i, style: "magenta" },
  { pattern: /^https?:\/\//i, style: "blue-bright" },
  /* 类别前缀一律 gray（与正文拉开层次）；会话短 id（如 `[d617a7]`）取 5–8 位
   * 十六进制——4 位以下（`[3797]` 这类端口号）不收，避免把普通数字括号调暗。 */
  {
    pattern: /^\[(?:orchestrator|launcher|dev-launcher|tauri|ComfyAPP|app_lib(?:::[a-z_]+)?)\]$/i,
    style: "gray",
  },
  { pattern: /^\[[0-9a-f]{5,8}\]$/, style: "gray" },
  { pattern: /^>>>$/, style: "gray" },
];

/** 路径那一档的样式键（与 `LogRow` 里那个可点按钮的常态色同源，见那里的说明）。 */
const PATH_STYLE: AnsiStyleKey = "magenta-bright";

/**
 * 精简列档（隐藏时刻 / 级别 / 来源）下要从行首剥掉的「类别前缀」。词表与上面
 * TOKEN_STYLES 的类别档同源（orchestrator / launcher / dev-launcher / tauri /
 * ComfyAPP / app_lib[::子模块] / 5–8 位会话短 id），另加 `app`（应用运行日志
 * 自己的来源标记，与前面几枚同族）：这一档用户要的是最简洁的正文，连这些
 * 「这条日志从哪来」的标记一并隐藏（ISSUE #4717）。
 * 刻意只认这份词表、且只剥**行首连续**的若干个：正文里合法的 `[...]`（`[OK]`、
 * 时间戳、JSON 数组、四位以内的端口括号等）都不是类别标记，原样保留。
 */
const CATEGORY_PREFIX_RE =
  /^\s*(?:\[(?:app|orchestrator|launcher|dev-launcher|tauri|ComfyAPP|app_lib(?:::[a-z_]+)?|[0-9a-f]{5,8})\]\s*)+/i;

/** 剥掉行首连续的类别前缀，返回剩余正文（无前缀时原样返回）。 */
export function stripCategoryPrefixes(message: string): string {
  return message.replace(CATEGORY_PREFIX_RE, "");
}

/** 行里被命中的一段（半开区间 `[start, end)`）。 */
type StyledSpan = {
  end: number;
  start: number;
  style: AnsiStyleKey;
};

/** 一段命中文本 → 它的语义样式键；不命中任何一档回 `undefined`（按级别默认色渲染）。 */
function styleOfToken(text: string): AnsiStyleKey | undefined {
  for (const token of TOKEN_STYLES) {
    if (token.pattern.test(text)) {
      return token.style;
    }
  }
  return undefined;
}

/**
 * 一行里所有该上色的区间（按起点排序、互不重叠）。
 * 顺序是「**路径先占位**」：路径区间最长且是用户要点的对象，其余 token 落在路径内就让位
 * （`C:\a\[OK]\b` 不该被切成三段）；让位判据是区间相交，不依赖 TOKEN_RE 的分支顺序。
 */
function styledSpans(text: string): Array<StyledSpan> {
  const spans: Array<StyledSpan> = findLogPathTokens(text).map((token) => ({
    start: token.start,
    end: token.end,
    style: PATH_STYLE,
  }));
  for (const match of text.matchAll(TOKEN_RE)) {
    const start = match.index;
    const end = start + match[0].length;
    const style = styleOfToken(match[0]);
    if (style === undefined) {
      continue;
    }
    const inside = spans.some((span) => start < span.end && end > span.start);
    if (inside) {
      continue;
    }
    spans.push({ start, end, style });
  }
  return spans.sort((a, b) => a.start - b.start);
}

/**
 * 把一行切成若干分片，命中的分片带上语义样式。
 * 切点全部来自 `styledSpans`（一份区间表），不再「按正则 split 再逐段试样式」——
 * 那样切点与样式是两件事，新增路径形态时最容易漏掉切点（颜色断在半截、下层认不出路径）。
 */
export function tokenizeRow(text: string): Array<RowToken> {
  const parts: Array<RowToken> = [];
  let cursor = 0;
  for (const span of styledSpans(text)) {
    /* 同一段文本可能被两档同时命中（路径里带 `[OK]` 之类）；已消费的区间跳过，
     * 不把同一段文字画两遍。 */
    if (span.start < cursor) {
      continue;
    }
    if (span.start > cursor) {
      parts.push({ text: text.slice(cursor, span.start) });
    }
    parts.push({ text: text.slice(span.start, span.end), style: span.style });
    cursor = span.end;
  }
  if (cursor < text.length) {
    parts.push({ text: text.slice(cursor) });
  }
  return parts;
}

/**
 * 一行日志 → 渲染分片。选择顺序：
 *   logrus `level=` 行 → 语义上色（ollama 等重定向后没有 ANSI）→ 含 ANSI 的行按 SGR 分片
 *   → 其余 → 词法分片。
 */
export function rowFragments(text: string): Array<RowToken> {
  const logrus = colorizeLogrusLine(text);
  if (logrus) {
    return logrus.map((seg) => ({
      text: seg.text,
      style: seg.styles?.[0],
    }));
  }
  if (hasAnsi(text)) {
    return parseAnsiSegments(text).map((seg) => ({
      text: seg.text,
      style: seg.styles?.[0],
    }));
  }
  return tokenizeRow(text);
}

/** 语义样式键 → Tailwind className（Design Token 之外的少量终端色，集中在此）。
 *  下面 `red/green/yellow/blue/magenta/cyan` + 各自 bright 变体的 palette 字面量
 *  代表 **ANSI SGR 终端颜色身份**、不是主题状态色（§3.6.1 文档化例外），没有
 *  对应语义 token，也不应被 token 化——所以整块走 P71 的 allow 标记。 */
// p71-allow:start  ANSI SGR 终端 8 色是 §3.6.1 例外：颜色代表 terminal color identity、不是主题状态色
export const TOKEN_CLASS: Record<AnsiStyleKey, string> = {
  bold: "font-semibold",
  dim: "opacity-60",
  italic: "italic",
  underline: "underline",
  red: "text-red-600 dark:text-red-400",
  green: "text-success-strong",
  yellow: "text-amber-600 dark:text-amber-400",
  blue: "text-blue-600 dark:text-blue-400",
  magenta: "text-purple-600 dark:text-purple-400",
  cyan: "text-cyan-600 dark:text-cyan-400",
  white: "text-ink-bright",
  gray: "text-ink-muted",
  "red-bright": "text-red-700 font-semibold dark:text-red-300",
  "green-bright": "text-green-700 font-semibold dark:text-green-300",
  "yellow-bright": "text-amber-700 font-semibold dark:text-amber-300",
  "blue-bright": "text-blue-700 dark:text-blue-300",
  "magenta-bright": "text-purple-700 dark:text-purple-300",
  "cyan-bright": "text-cyan-700 font-semibold dark:text-cyan-300",
  "white-bright": "text-ink-bright",
  "red-bg": "bg-red-500/20",
  "green-bg": "bg-green-500/20",
  "yellow-bg": "bg-amber-500/20",
  "blue-bg": "bg-blue-500/20",
  "magenta-bg": "bg-purple-500/20",
  "cyan-bg": "bg-cyan-500/20",
  "white-bg": "bg-subtle",
};
// p71-allow:end

/* ── 行内文本选区判定（「日志一直在动、选不中想复制的行」的另一半）────── */

/** 选区判定需要的最小 DOM 视图（真实 `Selection` / `window` 都满足它）。 */
export type SelectionLike = {
  readonly anchorNode: Node | null;
  readonly focusNode: Node | null;
  isCollapsed: boolean;
  readonly rangeCount: number;
};

/**
 * 日志行的文本容器标记。视图在每个 `LogRow` 的消息元素上打这个属性，
 * 选区判定据此确认「用户框选的是日志内容」而不是页面里别的文本。
 */
export const LOG_ROW_TEXT_ATTRIBUTE = "data-log-text";

/**
 * 选区容器（消息文本）→ 它所属的日志行标记属性。
 * 复制一行时选区端点常落在**文本节点**上，因此这里既认元素本身，也认它的父元素。
 */
export const LOG_ROW_ATTRIBUTE = "data-log-row";

/**
 * 用户当前是否正在日志正文里框选文本。贴底基线已让内容不再整体上移，但框选途中的新日志仍需保护：
 * 拖动中浏览器随滚动改锚点，滚动会打断框选（ISSUE #262 复审）。传 null（jsdom / 无选区 API）
 * 返回 false：取不到就说「没有选区」，不会把贴底整体关掉。
 */
export function selectionInsideLogs(selection: SelectionLike | null): boolean {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return false;
  }
  try {
    return [selection.anchorNode, selection.focusNode].some(
      (node) => node !== null && nodeIsLogText(node),
    );
  } catch {
    /* 极端情况下（节点已脱离文档）取父节点会抛，按「不在日志里」处理 */
    return false;
  }
}

function isElementNode(node: Node): node is Element {
  return node.nodeType === 1;
}

function nodeIsLogText(node: Node): boolean {
  const element = isElementNode(node) ? node : (node.parentElement ?? null);
  return Boolean(
    element?.closest(`[${LOG_ROW_TEXT_ATTRIBUTE}]`) ??
    element?.parentElement?.closest(`[${LOG_ROW_TEXT_ATTRIBUTE}]`),
  );
}
