/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * 逐界面设计审计 —— **五条评审项探针的声明层**（ISSUE #6085）。
 *
 * ## 它是什么
 *
 * §3.16.2 第 7–11 条（长文本看全 / 空错载三句话 / 焦点环 / 触控目标 / 图标体系）各给一条
 * **逐处**探针，另有「基元尺寸档被 `h-auto`/`p-0` 吃掉」：命中处输出 `文件:行 + 证据 + 修法`，交给人确认后提单。
 *
 * **候选不是判决** —— 探针命中的是「这一处值得人看一眼」，判级（P0–P3）仍归人 / agent。
 *
 * ## 为什么单独一份（§12.6 R5 / §12.13）
 *
 * 入口 `screen-audit.cjs` 起初把「探针」「机器读数」「报告与 CLI」写在一起，1056 行 ——
 * 撞上基础设施层文件长度**硬闸**（超 900 行即阻断，无 flag）。按职责拆三层：
 *
 * - 本文件 = **声明层**（探针与文本工具：改了要有人看的那部分）
 * - `screen-audit-facts.cjs` = **事实层**（机器读数：取既有判据的原值与同一份登记表）
 * - `screen-audit.cjs` = **机制层**（编排 + 报告 + CLI：读一遍就够的那部分）
 *
 * 三层之间只有单向依赖：本文件不依赖另外两层（探针只看源码文本，不碰文件系统）。
 */

/* ── 文本工具 ─────────────────────────────────────────────────────── */

/**
 * 一条候选（**候选，不是判决**）。
 *
 * 这个 typedef 住在**产出它的那一层**（探针层），机制层与事实层都从这儿引用 ——
 * 免得同一份形状在三个文件里各抄一遍（抄一份就多一处会漂的地方）。
 * @typedef {object} Candidate
 * @property {string} rule 规则 id
 * @property {"P0" | "P1" | "P2"} level 建议级别（§3.16.3 的口径）
 * @property {string} basis 判据出处（规范条文 / 章节号）
 * @property {string} file
 * @property {number} line
 * @property {string} evidence 当场证据（那一处的样子）
 * @property {string} fix 建议修法
 */

/**
 * 索引 → 行号（1 起）。
 * @param {string} src
 * @param {number} index
 * @returns {number}
 */
function lineAt(src, index) {
  let line = 1;
  for (let i = 0; i < index && i < src.length; i += 1) {
    if (src[i] === "\n") {
      line += 1;
    }
  }
  return line;
}

/**
 * 文件里所有字符串 / 模板字面量的区间。
 * @param {string} src
 * @returns {Array<{ text: string, start: number, end: number }>}
 */
function scanLiterals(src) {
  /** @type {Array<{ text: string, start: number, end: number }>} */
  const out = [];
  for (const m of src.matchAll(/"[^"\n]*"|'[^'\n]*'|`[^`]*`/g)) {
    const text = m[0];
    out.push({ text, start: m.index, end: m.index + text.length });
  }
  return out;
}

/**
 * 某个位置落在哪个字符串字面量里。
 * @param {Array<{ text: string, start: number, end: number }>} literals
 * @param {number} index
 * @returns {{ text: string, start: number, end: number } | null}
 */
function literalAt(literals, index) {
  for (const lit of literals) {
    if (lit.start <= index && index < lit.end) {
      return lit;
    }
  }
  return null;
}

/**
 * 从一个标签起点起，取出那个开标签的全文（花括号与引号感知）。
 * @param {string} src
 * @param {number} index
 * @returns {{ text: string, end: number }}
 */
function openingTag(src, index) {
  let depth = 0;
  let quote = "";
  for (let i = index; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") {
      depth += 1;
      continue;
    }
    if (ch === "}") {
      depth -= 1;
      continue;
    }
    if (ch === ">" && depth <= 0) {
      return { text: src.slice(index, i + 1), end: i + 1 };
    }
  }
  return { text: src.slice(index), end: src.length };
}

/**
 * 某个位置所在的那个 JSX 开标签（往前找 `<`，再往后取到 `>`）。
 * @param {string} src
 * @param {number} index
 * @returns {{ text: string, start: number, end: number } | null}
 */
function enclosingTag(src, index) {
  const open = src.lastIndexOf("<", index);
  if (open === -1) {
    return null;
  }
  const tag = openingTag(src, open);
  if (tag.end < index) {
    return null;
  }
  return { text: tag.text, start: open, end: tag.end };
}

/* ── 五条评审项探针（§3.16.2 第 7–11 条） ────────────────────────── */

/**
 * 探针 ①：焦点环可见（P0，§3.16.2 第 9 条）。
 *
 * 规范说的是「手写 `focus-visible:outline-none` 必须同时给替代环」——
 * 判的是**每一处 `outline-none` 配没配替代环**，不是「这个文件有没有写 `focus-visible:`」
 * （后者按文件数判必然误报，规范为此明确不做成门禁）。
 * @param {string} src
 * @param {string} rel
 * @returns {Candidate[]}
 */
function probeFocusRing(src, rel) {
  /** @type {Candidate[]} */
  const out = [];
  const literals = scanLiterals(src);
  for (const m of src.matchAll(/\boutline-none\b/g)) {
    const prefixed =
      src.slice(Math.max(0, m.index - "focus-visible:".length), m.index) === "focus-visible:";
    /* 裸 `outline-none` 只有落在**原生可聚焦控件**上才是本条的账（#6095）：
     * 静态容器 / 浮层壳写它是为了去掉浏览器默认轮廓，本来就没有焦点态；
     * `ui/button` 一类自定义基元自带 ring，调用点再写 outline-none 也不缺焦点。 */
    const tag = enclosingTag(src, m.index);
    const nativeFocusable =
      tag !== null && /^<(?:input|textarea|select|button|summary)\b/.test(tag.text);
    if (!prefixed && !nativeFocusable) {
      continue;
    }
    const lit = literalAt(literals, m.index);
    const scope = lit ? lit.text : src.slice(Math.max(0, m.index - 160), m.index + 160);
    const cleaned = scope
      .replaceAll("focus-visible:outline-none", "")
      .replaceAll("outline-none", "");
    /* 有前缀的旧形态只认 focus-visible 替代环；裸形态允许 focus: 或 focus-visible:
     * 任一档（两者都能让焦点可见，focus-visible 是更精确的现代写法）。 */
    const replacement = prefixed
      ? /focus-visible:(?:ring|border|bg|text|shadow)-/
      : /focus(?:-visible)?:(?:ring|border|bg|text|shadow)-/;
    if (replacement.test(cleaned)) {
      continue;
    }
    out.push({
      rule: "focus-ring",
      level: "P0",
      basis: "03 §3.16.2 第 9 条（焦点环可见，WCAG 2.4.7 / 2.4.11）",
      file: rel,
      line: lineAt(src, m.index),
      evidence: scope.replaceAll(/\s+/g, " ").slice(0, 160),
      fix: "给同一处补替代环（如 `focus-visible:ring-2 focus-visible:ring-primary/50`），或改走自带 ring 的 `ui/button` 一族。",
    });
  }
  return out;
}

/**
 * 一个开标签里**顶层**的属性文本（花括号里的嵌套内容整段丢掉）。
 *
 * 为什么必须分层：`action={ <Button variant="outline">…</Button> }` 里，
 * `variant="outline"` 是**按钮的**属性，不是 `<EmptyState>` 的；
 * 直接在整段标签文本里找 `variant=` 会读到嵌套值 —— 实测把 `variant="error"`
 * 的错误块读成了 `outline`（于是「错误块有 description 与 action」被判成「都缺」）。
 * @param {string} tagText
 * @returns {string}
 */
function topLevelAttributes(tagText) {
  let depth = 0;
  let quote = "";
  let out = "";
  for (const ch of tagText) {
    if (quote) {
      if (depth === 0) {
        out += ch;
      }
      if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      if (depth === 0) {
        out += ch;
      }
      continue;
    }
    if (ch === "{") {
      depth += 1;
      continue;
    }
    if (ch === "}") {
      depth -= 1;
      continue;
    }
    if (depth === 0) {
      out += ch;
    }
  }
  return out;
}

/**
 * 剥注释，但**保留行数与偏移**（注释内容换成空格，换行留着）。
 *
 * 为什么不用 `tests/helpers/strip-comments.ts` 那份：它把块注释整段丢掉
 * （含块内的换行）⇒ 之后的行号全部漂移，而本工具的候选必须指到**原文那一行**
 * （提单正文要写 `文件:行`）。机器读数那一侧仍用仓库那份（它只数命中、不报行号）。
 *
 * @param {string} src
 * @returns {string}
 */
function stripCommentsKeepLines(src) {
  let out = "";
  let inBlock = false;
  let quote = "";
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i] ?? "";
    const next = src[i + 1] ?? "";
    if (inBlock) {
      if (c === "*" && next === "/") {
        inBlock = false;
        out += "  ";
        i += 1;
        continue;
      }
      out += c === "\n" ? "\n" : " ";
      continue;
    }
    if (quote) {
      out += c;
      if (c === "\\") {
        out += src[i + 1] ?? "";
        i += 1;
        continue;
      }
      if (c === quote) {
        quote = "";
      }
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      out += c;
      continue;
    }
    if (c === "/" && next === "*") {
      inBlock = true;
      out += "  ";
      i += 1;
      continue;
    }
    if (c === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") {
        out += " ";
        i += 1;
      }
      i -= 1;
      continue;
    }
    out += c;
  }
  return out;
}

/**
 * 某个属性的**取值文本**（到下一个顶层属性为止）。
 *
 * 为什么要按「文本」而不是「引号里的字符串」取：`description={ cond ? "A" : "B" }`
 * 这种表达式里，「下一步写在文案里没有」这句话只能从整段表达式里读。
 * @param {string} tagText 开标签全文
 * @param {string} name 属性名
 * @returns {string}
 */
function attributeValue(tagText, name) {
  const m = tagText.match(new RegExp(`\\b${name}\\s*=\\s*`));
  if (m?.index === undefined) {
    return "";
  }
  const start = m.index + m[0].length;
  const first = tagText[start] ?? "";
  if (first === '"' || first === "'" || first === "`") {
    const end = tagText.indexOf(first, start + 1);
    return end === -1 ? "" : tagText.slice(start + 1, end);
  }
  if (first === "{") {
    let depth = 0;
    for (let j = start; j < tagText.length; j += 1) {
      const c = tagText[j];
      if (c === "{") {
        depth += 1;
      } else if (c === "}") {
        depth -= 1;
        if (depth === 0) {
          return tagText.slice(start + 1, j);
        }
      }
    }
    return "";
  }
  const rest = tagText.slice(start);
  const next = rest.match(/\s+[A-Za-z][\w-]*\s*=/);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return next ? (rest.slice(0, next.index) ?? "") : rest;
}

/**
 * 探针 ②：空 / 错 / 载三句话（§3.16.2 第 8 条）。
 *
 * `ui/empty-state` 的 `title` / `description` / `action` 正好对应三段，只写 `title`
 * 等于让用户猜下一步。**四档形态的要求不同**（见 `ui/empty-state` 的组件注释）：
 *
 * | 档 | 该说什么 | 缺 description | 缺 action |
 * | -- | -------- | -------------- | --------- |
 * | `page`（缺省） | 三句齐全 | P1 | P1 |
 * | `error` | 发生了什么 + 为什么 + 怎么重试 | P1 | P2（重试按钮常在块外，探针判不了） |
 * | `panel` | 面板内空态 | P2 | P2 |
 * | `hint` | 行内提示条（**只有一段文字，没有动作位**） | P2 | 不判 |
 *
 * @param {string} src
 * @param {string} rel
 * @returns {Candidate[]}
 */
function probeEmptyState(src, rel) {
  /** @type {Candidate[]} */
  const out = [];
  for (const m of src.matchAll(/<EmptyState\b/g)) {
    const tag = openingTag(src, m.index);
    const attrs = topLevelAttributes(tag.text);
    const hasDescription = /\bdescription\s*=/.test(attrs);
    const hasAction = /\baction\s*=/.test(attrs);
    const variant = attrs.match(/\bvariant\s*="(?<variant>[^"]+)"/)?.groups?.variant ?? "page";
    if (variant === "hint" && hasDescription) {
      continue;
    }
    if (variant === "page" && hasDescription && hasAction) {
      continue;
    }
    if (variant === "error" && hasDescription) {
      continue;
    }
    if (variant === "panel" && hasDescription) {
      continue;
    }
    const level = variant === "page" || variant === "error" ? "P1" : "P2";
    const missing = [hasDescription ? null : "description", hasAction ? null : "action"].filter(
      (x) => x !== null,
    );
    const need = variant === "hint" ? "description" : missing.join(" 与 ");
    /* 「下一步」已经写在文案里（点了右上角那个 / 去某处 / 重试）时，
     * 缺的只是**可点的出口**，不是「不知道该干什么」—— 级别因此从 P1 降到 P2。 */
    const saysNextStep = /(?:点击|点右上角|新建|导入|重试|试试|开始|去「)/.test(
      attributeValue(tag.text, "description"),
    );
    const realLevel =
      missing.includes("action") && !missing.includes("description") && saysNextStep ? "P2" : level;
    out.push({
      rule: "empty-state",
      level: realLevel,
      basis: `03 §3.16.2 第 8 条（空态要说三句：这是什么 / 为什么空 / 下一步做什么）· \`${variant}\` 档`,
      file: rel,
      line: lineAt(src, m.index),
      evidence: `${tag.text.replaceAll(/\s+/g, " ").slice(0, 160)}（缺 ${need}）`,
      fix:
        variant === "hint"
          ? "补 description：说清「这是什么 / 为什么是这样」；hint 档没有动作位，下一步由块外的按钮承担。"
          : missing.includes("description")
            ? "补 description：说清「为什么空 / 发生了什么」。"
            : "补 action：下一步给一个**可点的出口**（而不是只在文案里说「去右上角点那个」）。",
    });
  }
  for (const m of src.matchAll(/<Empty\b(?!State)/g)) {
    const tag = openingTag(src, m.index);
    const children = src.slice(tag.end, tag.end + 600);
    if (/EmptyDescription\b/.test(children)) {
      continue;
    }
    out.push({
      rule: "empty-state",
      level: "P2",
      basis: "03 §3.16.2 第 8 条（空态三句话）",
      file: rel,
      line: lineAt(src, m.index),
      evidence: `${tag.text.replaceAll(/\s+/g, " ").slice(0, 120)}（其后未见 EmptyDescription）`,
      fix: "用官方 `<Empty>` 组合时补 `EmptyDescription`（说明为什么空），必要时补 `EmptyAction` 给出下一步。",
    });
  }
  return out;
}

/**
 * 探针 ③：触控目标尺寸（P1，§3.16.2 第 10 条）。
 *
 * 桌面端底线 24×24 CSS px。判的是**手写 `<button>`**（基元 `<Button size="icon*">` 自带档位，
 * 不判），且命中区 = 内距×2 + 图标尺寸 < 24px。
 * @param {string} src
 * @param {string} rel
 * @returns {Candidate[]}
 */
function probeTouchTarget(src, rel) {
  /** @type {Candidate[]} */
  const out = [];
  for (const m of src.matchAll(/<button\b/g)) {
    const tag = openingTag(src, m.index);
    const pad = tag.text.match(/\bp-(?<pad>\d(?:\.\d)?)\b/)?.groups?.pad;
    if (!pad) {
      continue;
    }
    const padding = Number(pad);
    const children = src.slice(m.index, m.index + 400);
    const icon = children.match(/\b(?:size|h|w)-(?<px>\d(?:\.\d)?)\b/)?.groups?.px;
    if (!icon) {
      continue;
    }
    const iconPx = Number(icon) * 4;
    const hit = padding * 4 * 2 + iconPx;
    if (hit >= 24) {
      continue;
    }
    out.push({
      rule: "touch-target",
      level: "P1",
      basis: "03 §3.16.2 第 10 条（触控目标尺寸，桌面端底线 24×24 CSS px）",
      file: rel,
      line: lineAt(src, m.index),
      evidence: `手写 <button> 内距 p-${pad} + 图标 ${icon} 档 ⇒ 命中区约 ${hit}px`,
      fix: '改走 `ui/button` 的 `size="icon-sm"` 一族基元档，或把命中区补到 24px 以上（内距 / min-h / min-w 任一）。',
    });
  }
  return out;
}

/**
 * 探针 ④：基元尺寸档被 `h-auto` / `p-0` 吃掉（P1，§3.16.2 第 10 条）。
 *
 * `size="xs"` / `size="icon-*"` 的 `<Button>` 本来已给 24px 底线；同一开标签又叠 `h-auto` 或 `p-0`，
 * 在 Tailwind 里压过基元内部 `h-6` / `size-6`，把「用了基元档」在最终渲染里抹掉。
 * 确定性静态判据：只看开标签、不按文件数猜、不误报到没有 `size` 基元档的按钮；**候选不是判决**。
 * @param {string} src
 * @param {string} rel
 * @returns {Candidate[]}
 */
function probePrimitiveOverride(src, rel) {
  /** @type {Candidate[]} */
  const out = [];
  for (const m of src.matchAll(/<Button\b/g)) {
    const tag = openingTag(src, m.index);
    const size = attributeValue(tag.text, "size").trim();
    if (size !== "xs" && !size.startsWith("icon-")) {
      continue;
    }
    const className = attributeValue(tag.text, "className");
    const hasKiller = /(?<![\w.-])h-auto(?![\w.-])|(?<![\w.-])p-0(?![\w.-])/.test(className);
    if (!hasKiller) {
      continue;
    }
    out.push({
      rule: "primitive-override",
      level: "P1",
      basis: "03 §3.16.2 第 10 条（触控目标 24×24 CSS px）+ ui/button 基元档不可被 h-auto/p-0 顶掉",
      file: rel,
      line: lineAt(src, m.index),
      evidence: tag.text.replaceAll(/\s+/g, " ").slice(0, 160),
      fix: "去掉 `h-auto` / `p-0`，让 `size=xs`(h-6) 或 `size=icon-*`(size-6/28) 生效；视觉小的开关用内层 span + `min-h-6 min-w-8`，不压基元。",
    });
  }
  return out;
}

/**
 * 探针 ⑤：图标体系（P2，§3.16.2 第 11 条）。
 *
 * 一套库（`lucide-react`）、尺寸档 16 / 20 / 24、线宽统一；视图层混手写 `<svg>` 就是漂移的开始。
 *
 * **排除两类不是图标的 `<svg>`**：
 * ① `<defs>` 载体 —— 画布那类渐变定义（`<svg aria-hidden style={{width:0}}><defs><linearGradient/></defs></svg>`）
 *    是配色载体不是图标；
 * ② **绘制面** —— 用 svg 当画布的那类（精灵图的网格叠加层：
 *    `viewBox={`0 0 ${columns} ${rows}`}` + `preserveAspectRatio="none"` + `absolute inset-0`）。
 *    它的 viewBox 是**表达式**（跟着数据走），图标不会这样。
 * @param {string} src
 * @param {string} rel
 * @returns {Candidate[]}
 */
function probeIconSystem(src, rel) {
  /** @type {Candidate[]} */
  const out = [];
  for (const m of src.matchAll(/<svg\b/g)) {
    const tag = openingTag(src, m.index);
    const inner = src.slice(tag.end, tag.end + 600);
    if (/<defs\b/.test(inner)) {
      continue;
    }
    /* 绘制面：viewBox 是表达式（跟着行列数走），或带 preserveAspectRatio（拉伸填充）——
     * 两者都不是图标的形状。 */
    const viewBox = attributeValue(tag.text, "viewBox");
    if (/[{}]/.test(viewBox) || /\bpreserveAspectRatio\b/.test(tag.text)) {
      continue;
    }
    out.push({
      rule: "icon-system",
      level: "P2",
      basis: "03 §3.16.2 第 11 条（图标体系：一套库 + 尺寸档 + 线宽统一）",
      file: rel,
      line: lineAt(src, m.index),
      evidence: "视图层手写 <svg>",
      fix: "换成 `lucide-react` 的对应图标（尺寸档 16 / 20 / 24，线宽与本屏其余图标一致）。",
    });
  }
  return out;
}

/**
 * 这一处外面是不是套着 `<Hint>`（看全路径的**父级**形态）。
 *
 * 仓库里两种写法都有：`<Hint label={x}><span className="truncate">…</span></Hint>`
 * （Hint 是父级）与 `<span title=…>`。只看子级会漏掉前者 —— 实测模型库与模型标签两处
 * 都是父级 Hint，于是被判成「截断后无处读全」。
 * @param {string} src
 * @param {number} index
 * @returns {boolean}
 */
function hasHintAncestor(src, index) {
  const before = src.slice(Math.max(0, index - 600), index);
  const open = before.lastIndexOf("<Hint");
  if (open === -1) {
    return false;
  }
  return !before.slice(open).includes("</Hint>");
}

/**
 * 某个元素**自身**的子内容（到同名闭合标签为止；找不到就退回短窗口）。
 *
 * 为什么不能直接取「后面 400 字」：那样会把**下一个兄弟元素**的内容算进来 ——
 * 于是「标题截断 + 兄弟是文件名」会被判成「标题是身份类文本」（实测：项目分区栏那两处）。
 * @param {string} src
 * @param {{ text: string, start: number, end: number }} tag
 * @returns {string}
 */
function ownChildren(src, tag) {
  const name = tag.text.match(/^<(?<tagname>[A-Za-z][\w.]*)/)?.groups?.tagname;
  if (!name) {
    return src.slice(tag.end, tag.end + 200);
  }
  const tagRe = new RegExp(`<(/?)${name}\\b[^>]*>`, "g");
  tagRe.lastIndex = tag.end;
  let depth = 1;
  let hit = tagRe.exec(src);
  while (hit && depth > 0 && hit.index < tag.end + 800) {
    if (hit[1] === "/") {
      depth -= 1;
      if (depth === 0) {
        return src.slice(tag.end, hit.index);
      }
    } else {
      depth += 1;
    }
    hit = tagRe.exec(src);
  }
  return src.slice(tag.end, tag.end + 200);
}

/**
 * 探针 ⑤：长文本没有看全的途径（P2，§3.16.2 第 7 条）。
 *
 * 身份类文本（文件名 / 工作流名 / 模型名 / 路径）被 `truncate` 截断后必须有一个看到全文的入口；
 * 纯状态词、按钮文案不在此限（规范为此明确不做统计判据）—— 所以这里只认**身份类**那几处。
 * @param {string} src
 * @param {string} rel
 * @returns {Candidate[]}
 */
function probeLongText(src, rel) {
  /** @type {Candidate[]} */
  const out = [];
  const literals = scanLiterals(src);
  for (const lit of literals) {
    if (!/\btruncate\b/.test(lit.text) && !/line-clamp-\d/.test(lit.text)) {
      continue;
    }
    const tag = enclosingTag(src, lit.start);
    if (!tag) {
      continue;
    }
    /* 三类按规范 §3.16.2 第 7 条明确**不受此限**：按钮文案（不是身份类文本）、
     * `TruncatedText`（本仓截断的唯一实现，它自带 `Hint` 看全路径）、
     * 以及没有元素包裹的裸字符串。 */
    const tagName = tag.text.match(/^<(?<tagname>[A-Za-z][\w.]*)/)?.groups?.tagname ?? "";
    if (tagName === "TruncatedText" || tagName === "Button" || tagName === "button") {
      continue;
    }
    const children = ownChildren(src, tag);
    /* 「身份类文本」= **实体的名字**（文件名 / 工作流名 / 模型名 / 路径 / 预设名 / 标签名），
     * 不是界面自己写的标签（`{label}` / `{entry.label}` / `{c.title}` 这类短标签
     * 规范明说「本来就短得不会截断的标签不受此限」）。 */
    const identity =
      /\.\s*(?:name|fileName|filename|path|endpoint|url|baseUrl|baseURL)\b/.test(children) ||
      /\{\s*(?:name|fileName|filename|path|endpoint|url)\s*\}/.test(children) ||
      /* 标签串（`style.tags.join(" · ")`）也是身份类文本：它描述这一行「是什么」，
       * 截断后用户同样分不清（#6098）。 */
      /\.\s*tags\b[^\n]*\.join\(/.test(children);
    if (!identity) {
      continue;
    }
    const hasWay =
      /\btitle\s*=/.test(topLevelAttributes(tag.text)) ||
      /\baria-label\s*=/.test(topLevelAttributes(tag.text)) ||
      /<Hint\b/.test(children) ||
      /Tooltip/.test(children) ||
      hasHintAncestor(src, lit.start);
    if (hasWay) {
      continue;
    }
    out.push({
      rule: "long-text",
      level: "P2",
      basis: "03 §3.16.2 第 7 条（身份类文本被截断后必须有看全的途径）",
      file: rel,
      line: lineAt(src, lit.start),
      evidence: children.replaceAll(/\s+/g, " ").slice(0, 160),
      fix: "给这一处补看全入口（`<Hint label=…>` / 悬浮卡 / 详情面板三者之一）；别用原生 `title=`（P82 / P88 要求走 `ui/hint`）。",
    });
  }
  return out;
}

/** 六条探针（顺序即报告里的顺序）。 */
const PROBES = [
  { id: "focus-ring", run: probeFocusRing },
  { id: "empty-state", run: probeEmptyState },
  { id: "touch-target", run: probeTouchTarget },
  { id: "primitive-override", run: probePrimitiveOverride },
  { id: "icon-system", run: probeIconSystem },
  { id: "long-text", run: probeLongText },
];

module.exports = {
  PROBES,
  attributeValue,
  enclosingTag,
  lineAt,
  literalAt,
  openingTag,
  ownChildren,
  probeEmptyState,
  probeFocusRing,
  probeIconSystem,
  probeLongText,
  probePrimitiveOverride,
  probeTouchTarget,
  scanLiterals,
  stripCommentsKeepLines,
  topLevelAttributes,
};
