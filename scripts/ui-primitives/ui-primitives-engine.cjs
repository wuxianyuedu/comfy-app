#!/usr/bin/env node

const {
  stripComments,
  stripP71AllowBlocks,
  countNestedMinMax,
  skipJsxString,
  skipJsxBraceExpr,
  parseJsxProps,
  isBusySlotName,
} = require("./ui-primitives-engine-parts.cjs");

/** `stripComments` 的按文本缓存键 —— 见下方「分层」一节。 */
const STRIP_CACHE = new Map();

/**
 * 取「这一份文本剥完注释之后的样子」，**同一份文本只算一次**。
 *
 * 这是本判据唯一的算法级白付：85 条规则里 84 条以 `stripCommentsCached(t)` 开头，
 * 而 `collect()` 对每个文件跑全部规则 —— 于是同一份文本被剥 84 遍。
 * 实测（1070 份源文件 · 8 核）：逐条现剥 **8.6s**，按文本缓存后 **0.4s**。
 *
 * **为什么缓存的是 `stripComments` 而不是「规则结果」**：剥注释是纯函数、
 * 输入是文本本身，缓存命中与否与「哪条规则在问」无关，语义上零风险；
 * 而缓存「某条规则在某份文件上的计数」会把判据的实现细节（正则、豁免、
 * 上下文窗口）一起钉进缓存键 —— 改了规则却忘了失效缓存，红会静默变成绿。
 *
 * 键是**文本自身**（不是路径）：临时工作区的用例会把同一路径写成不同内容，
 * 按路径缓存会让第二条用例读到第一条的结论。文本作为键天然免疫这件事，
 * 代价只是多占一份内存（实测源文件全量文本约 7.6MB）。
 */
function stripCommentsCached(/** @type {string} */ text) {
  let hit = STRIP_CACHE.get(text);
  if (hit === undefined) {
    hit = stripComments(text);
    STRIP_CACHE.set(text, hit);
  }
  return hit;
}

/**
 * 数「把 `path.relative` 的结果当**展示文本**用」的处数。
 *
 * `path.relative` 有两种用途：展示（本条账）与**包含判据**
 *（`const rel = path.relative(root, p); if (rel.startsWith("..") || …)` ——
 * 判断「这个路径在不在 root 里」的标准写法）。只数前者：锚点取每次
 * `path.relative(` 之后的 200 字符窗口里**没有** `startsWith("..")` / `isAbsolute`。
 */
function countNonContainment(/** @type {string} */ text) {
  const re = /\bpath\.relative\s*\(/g;
  let n = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    const window = text.slice(m.index, m.index + 200);
    if (/startsWith\s*\(\s*"\.\."/.test(window)) {
      continue;
    }
    if (/isAbsolute/.test(window)) {
      continue;
    }
    n++;
  }
  return n;
}

/** 从属性段起点 `from` 扫到收尾 `>`，返回 { attrs, end } 或 null（取不到收尾）。 */
function scanJsxAttrs(/** @type {string} */ src, /** @type {number} */ from) {
  let i = from;
  let depth = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      i = skipJsxString(src, i);
      continue;
    }
    if (c === "{") {
      depth++;
      i++;
      continue;
    }
    if (c === "}") {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    /* 只有 depth === 0 且不在字符串里时的 `>` 才算标签结束。 */
    if (depth === 0 && c === ">") {
      return { attrs: src.slice(from, i), end: i + 1 };
    }
    i++;
  }
  return null;
}

/** 属性段文本（`scanJsxAttrs` 的只取 attrs 版本）：取不到收尾 `>` 返回 `null`。
 *  P83（屏级标题 `<h1>`）等处只关心属性段内容、不关心收尾下标，用这个更直白。 */
function readJsxAttrsPastTag(/** @type {string} */ src, /** @type {number} */ from) {
  const scanned = scanJsxAttrs(src, from);
  return scanned ? scanned.attrs : null;
}

/** 扫视图层每个 `<Button>` 开标签，按「有没有原生 `title=`」判 P82 违规。
 *
 *  **注意 polarity**：P82 是「不许用原生 `title=`」（该走 `<Hint>`），不是
 *  「必须给 title」。所以计违规的是 `title=` 的**出现**，不是缺席。
 *
 *  五档取名的方向沿用「这一处该怎么处置」：
 *    · clean   —— 没有 title 属性、也没有 spread          → 合规，不计
 *    · empty   —— `title=""` / `title={undefined|null}`    → 空值不产生原生
 *                 tooltip，等同于没写，不计违规（**旧判据把这一档也当违规，
 *                 是误报**）
 *    · static  —— `title="有内容"`                       → 真·原生 tooltip，违规
 *    · dynamic —— `title={expr}`                          → 运行时才知值，默认
 *                 当违规（`<Hint label={expr}>` 才是出口）
 *    · unknown —— 有 `{...props}` 展开且无显式 title       → 静态判不了 title
 *                 会不会被带进来，单列人工抽查、不计违规（**旧判据漏计**）
 *  返回值里 `violations = static + dynamic`，P82 只把它计入硬闸。 */
function countButtonTitle(/** @type {string} */ text) {
  const t = stripCommentsCached(text);
  const res = {
    clean: 0,
    empty: 0,
    static: 0,
    dynamic: 0,
    unknown: 0,
    violations: 0,
    unknownHits: /** @type {number[]} */ ([]),
  };
  const re = /<Button(?=[\s/>])/g;
  let m;
  while ((m = re.exec(t)) !== null) {
    const scanned = scanJsxAttrs(t, re.lastIndex);
    if (!scanned) {
      continue;
    }
    const props = parseJsxProps(scanned.attrs);
    const titles = props.filter((p) => p.name === "title");
    if (titles.length) {
      /* 同名重复时取最后一个（JSX 后者覆盖前者）。 */
      const tier = classifyTitleValue(titles.at(-1));
      res[tier]++;
      if (tier === "static" || tier === "dynamic") {
        res.violations++;
      }
    } else if (props.some((p) => p.kind === "spread")) {
      res.unknown++;
      res.unknownHits.push(m.index);
    } else {
      res.clean++;
    }
  }
  return res;
}

/** 单条 `title=` 取值分档：空串 / `{undefined}` / `{null}` / `{void 0}` → empty；
 *  引号串（含空模板串）按内容判；`{…}` 表达式有非空内容 → dynamic。 */
function classifyTitleValue(/** @type {{raw?: string} | undefined} */ prop) {
  const raw = (prop?.raw ?? "").trim();
  if (!raw) {
    return "empty";
  }
  if (raw.startsWith("{")) {
    const expr = raw.slice(1).replace(/}$/, "").trim();
    if (/^(?:undefined|null|void\s+0|)$/.test(expr)) {
      return "empty";
    }
    return "dynamic";
  }
  const unquoted = raw.replace(/^["'`]/, "").replace(/["'`]$/, "");
  return unquoted ? "static" : "empty";
}

/** 扫视图层每个 host 元素（小写原生标签）开标签，按「有没有原生 `title=`」判 P88 违规。
 *
 * 与 `countButtonTitle` 同一口径（先剥注释、再按开标签扫属性段、五档判定、
 * `violations = static + dynamic`）：host 元素写原生 `title=` 出来的气泡**由浏览器画**，
 * 样式 / 延迟 / 主题全部不归设计 token 管 —— 与 P82 盯 `<Button>` 是同一条治理线的
 * 另一面（shadcn `composition.md`：icon-only 与悬浮说明走 Tooltip，不走原生 `title=`）。
 *
 * 分片锚点与 P82 的差异**只有一处**：匹配的标签
 *   · P82  锚 `<Button`（字面开标签 + 后随 `[\s/>]`）；
 *   · P88 锚**小写 host 标签**（`<[a-z][a-z0-9-]*` + 后随 `[\s/>]`）——
 *     value 直接决定不计 capitalized 组件（`<EmptyState title=…>` 是组件 prop，
 *     不是 native tooltip）、不计 `<title>` 子元素（SVG 里合法的无障碍落点）。
 *   · 其余（multiline 属性段、spread、empty 不计、unknown 单列）逐字同 P82。
 *
 * 豁免：`iframe` / `object` / `embed` —— 这三个 host 元素的 `title` 属性是
 * **无障碍强制项**（`react/jsx-a11y` 的 `iframe-has-title` 等规则强制要求），
 * 不是浏览器画的 tooltip，换成 `<Hint>` 反而把无障碍名抹掉了。
 */
function countHostTitle(/** @type {string} */ text) {
  const t = stripCommentsCached(text);
  const res = {
    clean: 0,
    empty: 0,
    static: 0,
    dynamic: 0,
    unknown: 0,
    violations: 0,
    unknownHits: /** @type {number[]} */ ([]),
  };
  const re = /<(?<tag>[a-z][a-z0-9-]*)(?=[\s/>])/g;
  let m;
  while ((m = re.exec(t)) !== null) {
    const tag = m.groups?.["tag"];
    if (tag === "title" || tag === "iframe" || tag === "object" || tag === "embed") {
      continue;
    }
    const scanned = scanJsxAttrs(t, re.lastIndex);
    if (!scanned) {
      continue;
    }
    const props = parseJsxProps(scanned.attrs);
    const titles = props.filter((p) => p.name === "title");
    if (titles.length) {
      /* 同名重复时取最后一个（JSX 后者覆盖前者）。 */
      const tier = classifyTitleValue(titles.at(-1));
      res[tier]++;
      if (tier === "static" || tier === "dynamic") {
        res.violations++;
      }
    } else if (props.some((p) => p.kind === "spread")) {
      res.unknown++;
      res.unknownHits.push(m.index);
    } else {
      res.clean++;
    }
  }
  return res;
}

/** P90 的锚点：本仓基元组件里会**把 `title` 透传到 DOM** 的那批。
 *
 * 必须**逐个列出**，不能按前缀 / 目录猜：`EmptyState title=` / `ConfirmDialog title=`
 * / `GroupHeading title=` 这些是组件自有 prop（渲染成可见标题或结构），不是原生
 * tooltip —— 按 `<[A-Z]` 猜会把它们一起误伤。
 *
 * 新增基元时若它把 `...props` 原样铺到 DOM 上，要在这里补一行；反之组件把 `title`
 * 当自有 prop 消费的，不要加。名单越短越好：这里每多一个名字，就多一片「悬停说明
 * 必须走 Hint」的强制面。
 */
const TITLE_PRIMITIVE_TAGS = [
  "Badge",
  "Checkbox",
  "FieldLabel",
  "ListBadge",
  "PopoverTrigger",
  "SelectPrimitive.Trigger",
  "SelectTrigger",
  "Textarea",
  "Toggle",
  "ToggleGroupItem",
];

/** 把名单编成一条 alternation：按长度倒序，`SelectPrimitive.Trigger` 先于
 *  `SelectTrigger`（避免短名把长名截断），`.` 按字面量转义。 */
const TITLE_PRIMITIVE_RE = new RegExp(
  `<(${[...TITLE_PRIMITIVE_TAGS]
    .sort((a, b) => b.length - a.length)
    .map((tag) => tag.replaceAll(".", String.raw`\.`))
    .join("|")})(?=[\\s/>])`,
  "g",
);

/** 扫本仓基元组件（`TITLE_PRIMITIVE_TAGS`）上的原生 `title=`（P90）。
 *
 * 与 `countButtonTitle` / `countHostTitle` 同一口径（剥注释 → 平衡扫描属性段 →
 * 整名匹配 → 五档判定，`violations = static + dynamic`）。P82 只认 `<Button>`、
 * P88 只认小写 host 标签，两者之间的**基元组件层**（`<Toggle>` / `<Badge>` /
 * `<PopoverTrigger>` / `<FieldLabel>` / `<Textarea>` …）此前没有任何判据认识 ——
 * 它们的 `title` 照样落到 DOM，也就照样只有鼠标悬浮才看得到。
 */
function countPrimitiveTitle(/** @type {string} */ text) {
  const t = stripCommentsCached(text);
  const res = {
    clean: 0,
    empty: 0,
    static: 0,
    dynamic: 0,
    unknown: 0,
    violations: 0,
    unknownHits: /** @type {number[]} */ ([]),
  };
  const re = new RegExp(TITLE_PRIMITIVE_RE.source, "g");
  let m;
  while ((m = re.exec(t)) !== null) {
    const scanned = scanJsxAttrs(t, re.lastIndex);
    if (!scanned) {
      continue;
    }
    const props = parseJsxProps(scanned.attrs);
    const titles = props.filter((p) => p.name === "title");
    if (titles.length) {
      /* 同名重复时取最后一个（JSX 后者覆盖前者）。 */
      const tier = classifyTitleValue(titles.at(-1));
      res[tier]++;
      if (tier === "static" || tier === "dynamic") {
        res.violations++;
      }
    } else if (props.some((p) => p.kind === "spread")) {
      res.unknown++;
      res.unknownHits.push(m.index);
    } else {
      res.clean++;
    }
  }
  return res;
}

/** P81 的「icon-like 标签名」判据：视图里作为 Button 直接子级的 icon 有
 *  三种来源 —— 项目自研 `<Icon name="…">`、原生 `<svg>`、lucide 组件；
 *  后者按 lucide 的两种命名习惯：
 *    · 别名约定（`import { ChevronLeft as ChevronLeftIcon }`）→ `*Icon` 后缀；
 *    · 直接名（`import { Plus }`）→ 需要一份白名单，避免前缀匹配把 `<Push>`
 *      之类误当 icon。
 *  白名单是「视图实测出现过的 25 项 + 常见 20 项」，够用即可；未来新用到
 *  未登记的 lucide 名会被少计、棘轮不会假红，走治理时按 `--report` 补齐。 */
const P81_ICON_NAMES = new Set([
  "Plus",
  "Minus",
  "X",
  "Check",
  "CheckCheck",
  "Copy",
  "Search",
  "Trash",
  "Trash2",
  "RefreshCw",
  "RefreshCcw",
  "Settings",
  "Play",
  "Pause",
  "Upload",
  "Download",
  "ExternalLink",
  "Link",
  "Unlink",
  "Paperclip",
  "Eye",
  "EyeOff",
  "Edit",
  "Menu",
  "MoreHorizontal",
  "MoreVertical",
  "File",
  "FileText",
  "Folder",
  "FolderOpen",
  "Star",
  "Heart",
  "Zap",
  "Sparkles",
  "Terminal",
  "Wrench",
  "Clock",
  "Bell",
  "Info",
  "AlertCircle",
  "AlertTriangle",
  "Ban",
  "Loader",
  "Loader2",
  "LoaderCircle",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "ChevronLeft",
  "ChevronRight",
  "ChevronUp",
  "ChevronDown",
  "CircleCheck",
  "CircleAlert",
  "CircleX",
  "TriangleAlert",
  "OctagonAlert",
  "Film",
  "Image",
  "ImagePlus",
  "Camera",
  "Video",
  "Music",
  "Mic",
  "MicOff",
  "Volume2",
  "VolumeX",
  "Send",
  "Share2",
  "LayoutGrid",
  "List",
  "ClipboardCheck",
  "Clipboard",
  "Maximize2",
  "Minimize2",
  "Undo2",
  "Redo2",
  "Save",
  "Power",
]);
function isP81IconName(/** @type {string} */ name) {
  if (name === "Icon" || name === "svg") {
    return true;
  }
  if (name.length > 4 && name.endsWith("Icon")) {
    return true;
  }
  return P81_ICON_NAMES.has(name);
}

/** 文字档 size（`buttonVariants` 的 default / xs / sm / lg）：这些档自带
 *  `has-data-[icon=inline-start]:pl-*`，和方形盒子一起用会让 icon 偏心。 */
const TEXT_BUTTON_SIZES = new Set(["xs", "sm", "default", "lg"]);

/** 静态字符串属性值：`"sm"` / `'sm'` / `` `sm` `` / `{"sm"}`；动态值返回 null。 */
function staticStringValue(/** @type {unknown} */ raw) {
  const s = String(raw ?? "").trim();
  if (s.startsWith("{") && s.endsWith("}")) {
    const expr = s.slice(1, -1).trim();
    const q = expr[0];
    if ((q === '"' || q === "'" || q === "`") && expr.at(-1) === q) {
      const inner = expr.slice(1, -1);
      return q === "`" && inner.includes("${") ? null : inner;
    }
    return null;
  }
  const q = s[0];
  if ((q === '"' || q === "'" || q === "`") && s.at(-1) === q) {
    const inner = s.slice(1, -1);
    return q === "`" && inner.includes("${") ? null : inner;
  }
  return null;
}

/** `className` 里有没有 `size-<数字>`（同一个 utility 同时给宽高，把按钮压成方形）。 */
function hasSquareSizeClass(/** @type {unknown} */ className) {
  return String(className ?? "")
    .split(/\s+/)
    .some((token) => /^size-(?:\d+(?:\.\d+)?|px|\[[^\]]+\])$/.test(token));
}

/** `<Button>` 的直接子节点里有没有带 `data-icon=` 的起始标签（P91）。
 *  `start` 是 Button 开标签 `>` 之后的下标；深度 1 之外的 icon 不算 ——
 *  `has-data-[icon=*]` 选择器只吃直接子级（与 P81 同一条边界）。 */
function hasDirectDataIcon(/** @type {string} */ text, /** @type {number} */ start) {
  const re = /<(?<closing>\/?)(?<tagName>[A-Za-z][\w.:-]*)/g;
  re.lastIndex = start;
  let depth = 1;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.groups?.["closing"] === "/") {
      depth--;
      if (depth <= 0) {
        return false;
      }
      continue;
    }
    const scanned = scanJsxAttrs(text, re.lastIndex);
    if (!scanned) {
      return false;
    }
    if (depth === 1 && /\bdata-icon\s*=/.test(scanned.attrs)) {
      return true;
    }
    const selfClosing = /\/\s*$/.test(scanned.attrs);
    if (!selfClosing) {
      depth++;
    }
    re.lastIndex = scanned.end;
  }
  return false;
}

/**
 * P91：纯图标 `<Button>` 误用文字档 size + 方形盒子（#6235）。
 *
 * 命中条件（三条同时）：
 *   · `size` 缺省（= default）或静态值属于 `{xs, sm, default, lg}`；
 *   · `className` 静态串里有 `size-<数字>`（宽高同一个 utility，盒子被压方形）；
 *   · `<Button>` 直接子节点里有带 `data-icon=` 的 icon。
 *
 * 这种组合下文字档的 `has-data-[icon=inline-start]:pl-*` 只补左侧，右侧
 * 停在 `pr-0`/`pr-2`，icon 必然偏心；合规出口是 `size="icon-sm"` 等方形档。
 * 动态 `size` / `className`（`cn(...)`、变量）静态判不了，**不计**，避免误报。
 */
function countIconOnlyButtonBox(/** @type {string} */ text) {
  const t = stripCommentsCached(text);
  let n = 0;
  const re = /<Button(?=[\s/>])/g;
  while (re.exec(t) !== null) {
    const scanned = scanJsxAttrs(t, re.lastIndex);
    if (!scanned) {
      continue;
    }
    const props = parseJsxProps(scanned.attrs);
    const sizeProp = props.filter((p) => p.name === "size").at(-1);
    const size = sizeProp === undefined ? "default" : staticStringValue(sizeProp.raw);
    if (size === null || !TEXT_BUTTON_SIZES.has(size)) {
      continue;
    }
    const classNameProp = props.filter((p) => p.name === "className").at(-1);
    const className = classNameProp === undefined ? "" : staticStringValue(classNameProp.raw);
    if (className === null || !hasSquareSizeClass(className)) {
      continue;
    }
    if (hasDirectDataIcon(t, scanned.end)) {
      n++;
    }
  }
  return n;
}

module.exports = {
  stripComments,
  stripCommentsCached,
  stripP71AllowBlocks,
  countNestedMinMax,
  countNonContainment,
  skipJsxString,
  scanJsxAttrs,
  readJsxAttrsPastTag,
  skipJsxBraceExpr,
  parseJsxProps,
  classifyTitleValue,
  countButtonTitle,
  countHostTitle,
  countPrimitiveTitle,
  countIconOnlyButtonBox,
  TEXT_BUTTON_SIZES,
  TITLE_PRIMITIVE_TAGS,
  isBusySlotName,
  isP81IconName,
  P81_ICON_NAMES,
};
