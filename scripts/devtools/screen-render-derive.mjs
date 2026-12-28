/**
 * 逐界面设计审计 · 渲染态层 —— **派生函数**（ISSUE #6134）。
 *
 * 输入是页内探针（`screen-render-probes.mjs`）与 axe 的 JSON 输出：纯函数、不碰 DOM，
 * 在 Node 里跑，用例直接钉（`tests/screen-render.test.ts`）。
 *
 * ## 候选不是判决
 *
 * 与静态层同一条边界（规范 03 §3.16.4）：这里出的每一项都是「这一处值得人看一眼」。
 * 判级与取舍仍归人 / agent，提单前逐条读代码与截图确认。
 *
 * 单独成文件的理由是基础设施层的文件长度硬闸（§12.6 R5：超 900 行即阻断）。
 *
 * ⚠️ 本文件是 `.mjs`（纯 JS 解析）—— **不能写 `export type`**，类型走 JSDoc 注解。
 */
import { MIN_TARGET_PX } from "./screen-render-probes.mjs";

/**
 * 一条候选（**候选，不是判决**）—— axe、探针、派生函数产出的都是这个形状。
 *
 * @typedef {object} Candidate
 * @property {string} rule 规则 id
 * @property {"P0" | "P1" | "P2"} level 建议级别
 * @property {string} key 跨屏归并用的语义键（tag · data-slot · role · 可访问名）
 * @property {string} region view（这一屏独占）/ overlay（浮层内）/ shell（外壳）
 * @property {string} path 定位用路径
 * @property {string} reason 当场证据
 * @property {string} [name] 名字或原文（有就带上，报告头行要用）
 * @property {{ background: string, expected: string, foreground: string, ratio: string, size: string, weight: string } | null} [contrast]
 *   axe color-contrast 的实测比值、前景 / 背景色与字号字重
 * @property {number} [h] 实测高
 * @property {number} [w] 实测宽
 * @property {string[]} [themes] 在哪些主题下命中
 * @property {string[]} [screens] 外壳候选：出现在哪些屏
 * @property {string} [help] axe 规则的一句话说明
 * @property {string} [impact] axe 的严重度原文
 * @property {string} [html] 命中元素的外层标签（截断过的原文）
 * @property {"control" | "container"} [kind] 焦点环候选：控件，还是带 tabindex 的容器
 * @property {string} [tag] 命中元素的标签名
 * @property {string | undefined} [shot] 焦点环候选的聚焦态截图落点（相对仓库根）
 */

/**
 * 实测命中区那一档真正会读的字段（报告按路径 / 名字 / 尺寸列出来）。
 *
 * @typedef {Pick<import("./screen-render-probes.mjs").InteractiveReading, "h" | "name" | "path" | "region" | "w">} SmallTarget
 */

/** 页内读数的形状（定义在探针模块，这里只起别名）。 */
/** @typedef {import("./screen-render-probes.mjs").InteractiveReading} InteractiveReading */
/** @typedef {import("./screen-render-probes.mjs").TextReading} TextReading */
/** @typedef {import("./screen-render-probes.mjs").FocusStep} FocusStep */
/** @typedef {import("./screen-render-probes.mjs").Census} Census */
/** @typedef {import("./screen-render-probes.mjs").BoxReading} BoxReading */

/* ── 派生函数（Node 侧，纯函数） ───────────────────────────────────── */

/**
 * 实测命中区低于底线的可交互元素 —— **读数**，不是判据。
 *
 * 判据是 axe 的 `target-size`（它带 WCAG 2.5.8 的豁免：行内目标、间距补足、UA 默认控件）；
 * 这里给的是「实测多少像素」，用来核对静态候选（`h-auto` / `p-0` 那批）到底有没有跌破。
 *
 * @param {{ interactive: SmallTarget[] } | null} census
 * @param {number} [min]
 * @returns {SmallTarget[]}
 */
export function deriveSmallTargets(census, min = MIN_TARGET_PX) {
  if (!census) {
    return [];
  }
  return census.interactive.filter((item) => item.w < min || item.h < min);
}

/**
 * 真的被裁掉的文字。
 *
 * 「裁」= 元素自己在裁（overflow hidden / clip、省略号、多行截断）且内容确实放不下；
 * 可见面不足 8px 的算「被收起来」，不算截断
 * （宽或高的 scroll 尺寸大于 client 尺寸）。有省略号或多行截断的，用户至少看得出来被截了（P2）；
 * 既没省略号又被切掉的是**字被吃了一半而没有任何提示**（P1）。
 *
 * @param {{ text: Array<Record<string, unknown>> } | null} census
 * @returns {Candidate[]}
 */
export function deriveTruncated(census) {
  if (!census) {
    return [];
  }
  const out = [];
  for (const item of census.text) {
    const overflowX = String(item.overflowX ?? "");
    const ellipsis = item.ellipsis === true;
    const clamped =
      item.lineClamp !== undefined && item.lineClamp !== "none" && item.lineClamp !== "";
    const clips = overflowX === "hidden" || overflowX === "clip" || ellipsis || clamped;
    const cw = Number(item.cw ?? 0);
    const ch = Number(item.ch ?? 0);
    /* 可见面小于 8px 的不是「被截断的文字」，是被收起来的文字（折叠侧栏的标签、
     * 只留 1px 的占位）—— 那是布局的隐藏态，不进这一条的账。 */
    if (!clips || cw < 8 || ch < 8) {
      continue;
    }
    const cutX = Number(item.sw ?? 0) > cw + 1;
    const cutY = clamped && Number(item.sh ?? 0) > Number(item.ch ?? 0) + 1;
    if (!cutX && !cutY) {
      continue;
    }
    out.push({
      key: `${String(item.tag)}|${String(item.text)}`,
      level:
        ellipsis || cutY ? /** @type {"P1" | "P2"} */ ("P2") : /** @type {"P1" | "P2"} */ ("P1"),
      name: `「${String(item.text)}」`,
      path: String(item.path ?? ""),
      reason: `可见 ${cutX ? `${String(item.cw)}px，需要 ${String(item.sw)}px` : `高 ${String(item.ch)}px，需要 ${String(item.sh)}px`} · ${
        ellipsis ? "带省略号" : clamped ? "多行截断" : "无省略号直接切掉"
      } · ${item.way ? "有看全入口" : "没有看全入口"}`,
      region: String(item.region ?? ""),
      rule: "truncated-text",
    });
  }
  return out;
}

/**
 * 一屏真实渲染出的文字统计（Chrome DevTools「CSS Overview」的字号那一格）。
 *
 * 静态判据管的是**写了什么类名**；这里读的是**最后画出来多少种字号 / 字重 / 文字色** ——
 * 继承、内联、第三方样式都算在内。
 *
 * @param {{ text: Array<Record<string, unknown>> } | null} census
 */
export function deriveStyleStats(census) {
  const text = census?.text ?? [];
  /** @param {string[]} values */
  const count = (values) => {
    const map = new Map();
    for (const value of values) {
      map.set(value, (map.get(value) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  };
  const sizes = count(text.map((item) => String(item.fontSize ?? "")));
  const pairs = count(
    text.map((item) => `${String(item.fontSize ?? "")}/${String(item.fontWeight ?? "")}`),
  );
  const top = pairs[0]?.[1] ?? 0;
  return {
    colors: count(text.map((item) => String(item.color ?? ""))).length,
    fontFamilyCount: new Set(text.map((item) => String(item.fontFamily ?? ""))).size,
    fontSizes: sizes,
    pairs,
    textElements: text.length,
    topPairShare: text.length === 0 ? 0 : Number((top / text.length).toFixed(2)),
    weights: count(text.map((item) => String(item.fontWeight ?? ""))).length,
  };
}

/**
 * 可交互元素里，哪些算「控件」、哪些只是带 tabindex 的容器（滚动区、视图根）。
 *
 * 两者都在 Tab 序列里；容器没有焦点环的严重度与控件不同，报告里分开列。
 *
 * @param {string} tag
 * @param {string} role
 * @returns {"control" | "container"}
 */
export function focusKindOf(tag, role) {
  const controlTags = new Set(["a", "button", "iframe", "input", "select", "summary", "textarea"]);
  const controlRoles = new Set([
    "button",
    "checkbox",
    "combobox",
    "link",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "radio",
    "slider",
    "spinbutton",
    "switch",
    "tab",
    "textbox",
    "treeitem",
  ]);
  return controlTags.has(tag) || controlRoles.has(role) ? "control" : "container";
}

/**
 * 判读一步焦点：看得见环吗。
 *
 * 三态：`true` = 有样式变化（或 `:focus-visible` 不命中，按规范不计）；
 * `false` = 聚焦前后整棵子树同值；`null` = 判不了（底片缺失），要走三连拍补。
 *
 * @param {{ focusVisible: boolean | null, sig: string }} step
 * @param {string | undefined} base 走 Tab 之前拍的那张底
 * @returns {{ reason: string, visible: boolean | null }}
 */
export function judgeFocus(step, base) {
  if (step.focusVisible === false) {
    return { reason: "键盘聚焦下 :focus-visible 不命中（这一步不计）", visible: true };
  }
  if (base === undefined) {
    return { reason: "走 Tab 之前不在 Tab 序列里（走到一半才变得可聚焦）", visible: null };
  }
  const same = base === step.sig;
  return {
    reason: same
      ? "聚焦前后 outline / box-shadow / 边框 / 底色 / 文字色（含向上 4 层与直接子级）全部同值"
      : "",
    visible: !same,
  };
}

/**
 * 三连拍的判读：`focused` 或 `again` 任一不等于 `blurred` ⇒ 焦点态有样式变化。
 *
 * @param {{ again: string, blurred: string, focused: string } | null} shots
 * @returns {boolean | null} 取不到三连拍时为 null
 */
export function judgeBlurCompare(shots) {
  if (!shots) {
    return null;
  }
  return shots.focused !== shots.blurred || shots.again !== shots.blurred;
}

/**
 * 把一屏的候选按归属拆开：这一屏自己的 / 外壳的 / 其它（比如这一屏上意外开着的浮层）。
 *
 * @param {Candidate[]} findings
 * @param {string} wanted 这一屏要的归属（视图屏 = view，浮层屏 = overlay）
 * @returns {{ other: Candidate[], own: Candidate[], shell: Candidate[] }}
 */
export function splitByRegion(findings, wanted) {
  /** @type {Candidate[]} */
  const own = [];
  /** @type {Candidate[]} */
  const shell = [];
  /** @type {Candidate[]} */
  const other = [];
  for (const finding of findings) {
    if (finding.region === wanted) {
      own.push(finding);
    } else if (finding.region === "shell") {
      shell.push(finding);
    } else {
      other.push(finding);
    }
  }
  return { other, own, shell };
}

/**
 * 高对比度档（`forced-colors: active`）的原始读数 → 候选 + 读数统计。
 *
 * 图标 / 文字与有效底色同色 ⇒ 不可辨（P0：高对比度用户看不到它）。
 * 纯色块只计读数（系统色覆盖是它的固有风险，逐块提单会变成噪音）。
 *
 * @param {null | {
 *   media: boolean,
 *   icons: number,
 *   indistinguishable: Array<{ background: string, foreground: string, name: string, path: string, region: string, tag: string }>,
 *   text: Array<{ background: string, foreground: string, path: string, region: string, text: string }>,
 *   colorOnlyBlocks: Array<{ background: string, name: string, path: string, region: string }>
 * }} raw
 * @returns {null | {
 *   candidates: Candidate[],
 *   stats: { colorOnlyBlocks: number, icons: number, indistinguishable: number, media: boolean, text: number }
 * }}
 */
export function deriveForcedColors(raw) {
  if (!raw) {
    return null;
  }
  /** @type {Candidate[]} */
  const candidates = [];
  for (const item of raw.indistinguishable) {
    candidates.push({
      key: `forced-colors|icon|${item.path}`,
      level: "P0",
      name: item.name,
      path: item.path,
      reason: `forced-colors: active 下前景 ${item.foreground} 与有效底色 ${item.background} 相同，图标不可辨`,
      region: item.region,
      rule: "forced-colors-icon",
    });
  }
  for (const item of raw.text) {
    candidates.push({
      key: `forced-colors|text|${item.path}`,
      level: "P0",
      name: `「${item.text}」`,
      path: item.path,
      reason: `forced-colors: active 下文字色 ${item.foreground} 与有效底色 ${item.background} 相同`,
      region: item.region,
      rule: "forced-colors-text",
    });
  }
  return {
    candidates,
    stats: {
      colorOnlyBlocks: raw.colorOnlyBlocks.length,
      icons: raw.icons,
      indistinguishable: raw.indistinguishable.length,
      media: raw.media,
      text: raw.text.length,
    },
  };
}

/**
 * 减少动效档（`prefers-reduced-motion: reduce`）的原始读数 → 候选 + 读数统计。
 *
 * 此刻仍在跑的动画 / 过渡逐处给候选；声明了非零时长的只计读数（那是静态契约在
 * 运行时的那一半，逐条提单会变成噪音）。
 *
 * @param {null | {
 *   media: boolean,
 *   running: Array<{ duration: number, infinite: boolean, kind: string, name: string, path: string, region: string }>,
 *   declared: Array<{ duration: number, kind: string, path: string, property: string, region: string }>
 * }} raw
 * @returns {null | {
 *   candidates: Candidate[],
 *   stats: {
 *     animations: number, declared: number, media: boolean, running: number,
 *     top: Array<{ duration: number, kind: string, path: string, property: string, region: string }>,
 *     transitions: number
 *   }
 * }}
 */
export function deriveReducedMotion(raw) {
  if (!raw) {
    return null;
  }
  const candidates = raw.running.map((item) => ({
    key: `reduced-motion|${item.kind}|${item.name}|${item.path}`,
    level: /** @type {const} */ ("P2"),
    name: `${item.kind} ${item.name}`,
    path: item.path,
    reason: `prefers-reduced-motion: reduce 下仍在跑（时长 ${String(item.duration)}ms${
      item.infinite ? " · 无限循环" : ""
    }）`,
    region: item.region,
    rule: "reduced-motion",
  }));
  return {
    candidates,
    stats: {
      animations: raw.declared.filter((item) => item.kind === "animation").length,
      declared: raw.declared.length,
      media: raw.media,
      running: raw.running.length,
      top: raw.declared.slice(0, 3),
      transitions: raw.declared.filter((item) => item.kind === "transition").length,
    },
  };
}

/**
 * 两个区间重叠的长度。
 *
 * @param {number} aStart
 * @param {number} aSize
 * @param {number} bStart
 * @param {number} bSize
 * @returns {number}
 */
function overlap(aStart, aSize, bStart, bSize) {
  return Math.min(aStart + aSize, bStart + bSize) - Math.max(aStart, bStart);
}

/**
 * 一组数里较小那一半的中位数（偶数个时取靠前那个）。
 *
 * @param {number[]} values
 * @returns {number}
 */
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/**
 * 同一容器内相邻兄弟的间距聚类（§3.14.2 的「组内 ≤ 组间一半」的输入）。
 *
 * 只看**同父元素**的可见兄弟、按 DOM 顺序取相邻两两的间距（横排取左右间距、
 * 竖排取上下间距），按像素取整聚类。一个容器里出现**第 3 种间距** ⇒ 一条候选：
 * 它可能是「组内混用了不同挡位」，也可能是刻意分组 —— 所以候选不是判决。
 *
 * @param {{ boxes?: BoxReading[] } | null} census
 * @returns {{ candidates: Candidate[], stats: { containers: number, mixed: number } }}
 */
export function deriveSiblingSpacing(census) {
  const boxes = census?.boxes ?? [];
  /** @type {Map<string, BoxReading[]>} */
  const groups = new Map();
  for (const box of boxes) {
    const list = groups.get(box.parent) ?? [];
    list.push(box);
    groups.set(box.parent, list);
  }
  /** @type {Candidate[]} */
  const candidates = [];
  let mixed = 0;
  for (const [parent, list] of groups) {
    if (list.length < 2) {
      continue;
    }
    list.sort((a, b) => a.sibling - b.sibling);
    /** @type {Array<{ a: string, b: string, gap: number }>} */
    const gaps = [];
    for (let i = 1; i < list.length; i += 1) {
      const a = list[i - 1];
      const b = list[i];
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
      if (!a || !b) {
        continue;
      }
      const verticalOverlap = overlap(a.y, a.h, b.y, b.h);
      const horizontalOverlap = overlap(a.x, a.w, b.x, b.w);
      let gap = null;
      if (verticalOverlap > 0 && b.x >= a.x + a.w) {
        gap = Math.round(b.x - (a.x + a.w));
      } else if (horizontalOverlap > 0 && b.y >= a.y + a.h) {
        gap = Math.round(b.y - (a.y + a.h));
      }
      if (gap !== null && gap > 0) {
        /* 亚像素抖动不算「另一种间距」：31.4 / 32.0 / 32.6 是同一个 32px。
         * 按 2px 一档聚类，避免把四舍五入噪声读成「第 3 种间距」。 */
        gaps.push({ a: a.path, b: b.path, gap: Math.round(gap / 2) * 2 });
      }
    }
    /** @type {Map<number, number>} */
    const counts = new Map();
    for (const item of gaps) {
      counts.set(item.gap, (counts.get(item.gap) ?? 0) + 1);
    }
    if (counts.size < 3) {
      continue;
    }
    mixed += 1;
    const evidence = [...counts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([gap, count]) => `${String(gap)}px×${String(count)}`)
      .join(" · ");
    const first = gaps[0];
    candidates.push({
      key: `sibling-spacing|${parent}`,
      level: "P2",
      name: "相邻兄弟间距",
      path: parent || "(root)",
      reason: `同一容器内相邻兄弟出现 ${String(counts.size)} 种间距：${evidence}${
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
        first ? `；例如 ${first.a} 与 ${first.b} 之间 ${String(first.gap)}px` : ""
      }`,
      region: list[0]?.region ?? "unknown",
      rule: "sibling-spacing",
    });
  }
  return { candidates, stats: { containers: groups.size, mixed } };
}

/**
 * 同排元素的「差一点对齐」（§3.14.3 齐边线）：左缘 / 右缘 / 基线（底缘近似）偏差 1–4px。
 *
 * 只在**同父元素**里按垂直重叠 > 50% 分行；每行取中位线，偏差恰好 0–1px 视为对齐，
 * ≥4px 视为刻意不同（不按「差一点」报）。每处只报最小的一类偏差（左 / 右 / 基线）。
 *
 * @param {{ boxes?: BoxReading[] } | null} census
 * @returns {{ candidates: Candidate[], stats: { rows: number, near: number } }}
 */
export function deriveNearAlignment(census) {
  const boxes = census?.boxes ?? [];
  /** @type {Map<string, BoxReading[]>} */
  const groups = new Map();
  for (const box of boxes) {
    if (box.w < 8 || box.h < 8) {
      continue;
    }
    const list = groups.get(box.parent) ?? [];
    list.push(box);
    groups.set(box.parent, list);
  }
  /** @type {Candidate[]} */
  const candidates = [];
  let rows = 0;
  for (const list of groups.values()) {
    if (list.length < 2) {
      continue;
    }
    list.sort((a, b) => a.sibling - b.sibling);
    /** @type {Array<{ h: number, items: BoxReading[], y: number }>} */
    const rowBuckets = [];
    for (const box of list) {
      const row = rowBuckets.find(
        (bucket) => overlap(bucket.y, bucket.h, box.y, box.h) > Math.min(bucket.h, box.h) * 0.5,
      );
      if (row) {
        row.items.push(box);
        const bottom = Math.max(row.y + row.h, box.y + box.h);
        row.y = Math.min(row.y, box.y);
        row.h = bottom - row.y;
      } else {
        rowBuckets.push({ h: box.h, items: [box], y: box.y });
      }
    }
    for (const row of rowBuckets) {
      if (row.items.length < 2) {
        continue;
      }
      rows += 1;
      /** @type {Array<{ dev: number, item: BoxReading, kind: string }>} */
      const near = [];
      /**
       * @param {string} kind
       * @param {(item: BoxReading) => number} valueOf
       * @param {(item: BoxReading) => boolean} [accept]
       */
      const collect = (kind, valueOf, accept = () => true) => {
        const items = row.items.filter(accept);
        if (items.length < 2) {
          return;
        }
        const center = median(items.map(valueOf));
        for (const item of items) {
          const dev = Math.abs(valueOf(item) - center);
          if (dev > 1 && dev < 4) {
            near.push({ dev, item, kind });
          }
        }
      };
      collect("左缘", (item) => item.x);
      collect("右缘", (item) => item.x + item.w);
      collect(
        "基线（底缘近似）",
        (item) => item.y + item.h,
        (item) => item.text,
      );
      /** @type {Map<string, { dev: number, item: BoxReading, kind: string }>} */
      const best = new Map();
      for (const item of near) {
        const existing = best.get(item.item.path);
        if (!existing || item.dev < existing.dev) {
          best.set(item.item.path, item);
        }
      }
      for (const { dev, item, kind } of best.values()) {
        candidates.push({
          key: `near-alignment|${item.path}|${kind}`,
          level: "P2",
          name: kind,
          path: item.path,
          reason: `${kind}与同排中位线差 ${String(dev)}px（1–4px：差一点对齐）`,
          region: item.region,
          rule: "near-alignment",
        });
      }
    }
  }
  return { candidates, stats: { near: candidates.length, rows } };
}

/**
 * 文本比较（代码点序，**与语言环境无关**）。
 *
 * 跨机器的排序不能靠 `localeCompare`：CI 的默认 locale 与本机不同时，同一份读数会排出
 * 不同顺序（PR 上就这样红过一次 —— 本地绿、CI 红，红的那条恰恰是「排序顺序」）。
 *
 * @param {string} a
 * @param {string} b
 */
export function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * 跨屏归并外壳候选：同一个键在 N 屏都出现 ⇒ 一条 + 那串屏名。
 *
 * 与静态层「共享件单列一份」同一口径 —— 否则侧栏上同一处问题会被每一屏各提一次单。
 *
 * @param {Array<{ id: string, shell: Candidate[] }>} screens
 * @returns {Array<Candidate & { screens: string[] }>}
 */
export function mergeShell(screens) {
  /** @type {Map<string, Candidate & { screens: string[] }>} */
  const merged = new Map();
  for (const screen of screens) {
    for (const finding of screen.shell) {
      const entry = merged.get(finding.key);
      if (entry) {
        if (!entry.screens.includes(screen.id)) {
          entry.screens.push(screen.id);
        }
      } else {
        merged.set(finding.key, { ...finding, screens: [screen.id] });
      }
    }
  }
  return [...merged.values()].sort((a, b) => compareText(a.key, b.key));
}

/**
 * 从 axe `color-contrast` 的原文里取出实测比值、应达比值、前景 / 背景色与字号字重。
 *
 * 原文形如（axe 4.14 实采、去掉标签之后）：`Element has insufficient color contrast of 4.19
 * (foreground color: #767680, background color: #f6f7f9, font size: 9.0pt (12px), font weight: normal).
 * Expected contrast ratio of 4.5:1` —— 以前按记忆写成「but found 2.1:1 … (#hex)」，一条都解析不出来，
 * 于是「不足 3:1」那一档从来没触发过；用例的夹具也是照同一份记忆写的，所以是绿的。
 *
 * @param {string} message
 * @returns {{ background: string, expected: string, foreground: string, ratio: string, size: string, weight: string } | null}
 */
export function parseContrast(message) {
  const match = message.match(
    /insufficient color contrast of (?<ratio>[\d.]+) \(foreground color: (?<foreground>#[0-9a-f]{3,8}), background color: (?<background>#[0-9a-f]{3,8}), font size: (?<size>[^,)]+(?:\([^)]*\))?)[,)] font weight: (?<weight>[^).]+)\)\. Expected contrast ratio of (?<expected>[\d.]+):1/iu,
  );
  if (!match?.groups) {
    return null;
  }
  const groups = match.groups;
  return {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 索引访问/可选属性在 TS 类型下可能缺值，保留 ?? 兜底
    background: groups.background ?? "",
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 索引访问/可选属性在 TS 类型下可能缺值，保留 ?? 兜底
    expected: `${groups.expected ?? ""}:1`,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 索引访问/可选属性在 TS 类型下可能缺值，保留 ?? 兜底
    foreground: groups.foreground ?? "",
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 索引访问/可选属性在 TS 类型下可能缺值，保留 ?? 兜底
    ratio: `${groups.ratio ?? ""}:1`,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 索引访问/可选属性在 TS 类型下可能缺值，保留 ?? 兜底
    size: (groups.size ?? "").trim(),
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 索引访问/可选属性在 TS 类型下可能缺值，保留 ?? 兜底
    weight: (groups.weight ?? "").trim(),
  };
}

/**
 * axe 一条违规的建议级别（本仓 P0–P3 口径，规范 03 §3.16.3）。
 *
 * · `color-contrast`：应达 4.5:1 而实测不足 3:1 ⇒ P0（「对比度 < 3:1 的关键文字」），其余 P1；
 * · 没有可访问名 / 没有标签 / 焦点会落进 `aria-hidden` 这类「读屏用户根本用不了」的 ⇒ P0；
 * · `target-size` 与其余 ⇒ P1。
 *
 * @param {string} ruleId
 * @param {string} message
 * @returns {"P0" | "P1" | "P2"}
 */
export function axeLevelOf(ruleId, message) {
  if (ruleId === "color-contrast") {
    const parsed = parseContrast(message);
    if (
      parsed &&
      Number.parseFloat(parsed.ratio) < 3 &&
      Number.parseFloat(parsed.expected) >= 4.5
    ) {
      return "P0";
    }
    return "P1";
  }
  const blocking = new Set([
    "aria-hidden-focus",
    "aria-input-field-name",
    "aria-toggle-field-name",
    "button-name",
    "checkbox-name",
    "link-name",
    "select-name",
    "textarea",
    "textfield",
  ]);
  return blocking.has(ruleId) ? "P0" : "P1";
}
