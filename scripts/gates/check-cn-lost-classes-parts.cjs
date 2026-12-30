/**
 * 抠某个变体的类串（`variant: { name: "…" }` 里那一串）。
 *
 * 变体值可能是常量引用（`destructive: DANGER_SOFT`）—— 那种情况回退到「这个标识符
 * 在文件里的那条 `const` 定义」。抠不到就给空串：那条变体的对照面就只剩基串 + 尺寸，
 * 判定会比真相**宽松**（少报），不会把没冲突的算成冲突。
 *
 * @param {string} text `button.tsx` 全文
 * @param {string} variant 变体名
 * @returns {string | null}
 */
function variantSegment(text, variant) {
  const re = new RegExp(
    String.raw`(?:^|\s)["']?${variant.replaceAll("-", String.raw`\-`)}["']?\s*:\s*(?:\n\s*)*`,
    "m",
  );
  const m = re.exec(text);
  if (!m) {
    return null;
  }
  const start = m.index + m[0].length;
  const ch = text[start];
  if (ch === '"' || ch === "'" || ch === "`") {
    const end = text.indexOf(ch, start + 1);
    return end === -1 ? null : text.slice(start + 1, end);
  }
  const id = /^[A-Za-z_$][\w$]*/.exec(text.slice(start, start + 40));
  if (!id) {
    return null;
  }
  const decl = new RegExp(`const\\s+${id[0]}\\s*=\\s*\\n?\\s*["']([^"']+)["']`).exec(text);
  return decl?.[1] ?? null;
}

/* ── 采集：视图里的类串片段 ─────────────────────────────────────────── */

/** 从 `from` 处的引号起吃掉一整串（模板串要吃平衡的 `${…}`），返回结束下标。 */
function skipString(/** @type {string} */ src, /** @type {number} */ from) {
  const quote = src[from];
  let i = from + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (quote === "`" && ch === "$" && src[i + 1] === "{") {
      i += 2;
      let depth = 1;
      while (i < src.length && depth > 0) {
        const c = src[i];
        if (c === '"' || c === "'" || c === "`") {
          i = skipString(src, i);
          continue;
        }
        if (c === "{") {
          depth += 1;
        } else if (c === "}") {
          depth -= 1;
        }
        i += 1;
      }
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i += 1;
  }
  return i;
}

/** 从 `start`（`{` 起点）吃下一对平衡花括号，返回 `}` 之后的下标。 */
function skipBraces(/** @type {string} */ src, /** @type {number} */ start) {
  let i = start;
  let depth = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(src, i);
      continue;
    }
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return i + 1;
      }
    }
    i += 1;
  }
  return i;
}

/** 跳过空白 / 换行 / 制表符。 */
function skipBlankSpace(/** @type {string} */ src, /** @type {number} */ i) {
  let k = i;
  while (src[k] === " " || src[k] === "\n" || src[k] === "\t") {
    k += 1;
  }
  return k;
}

/** 解析 `=` 之后的值区间（引号串或花括号表达式；其余形态返回 null）。 */
function readClassNameAssignment(/** @type {string} */ src, /** @type {number} */ k) {
  const ch2 = src[k];
  if (ch2 === '"' || ch2 === "'" || ch2 === "`") {
    return { start: k, end: skipString(src, k) };
  }
  if (ch2 === "{") {
    return { start: k, end: skipBraces(src, k) };
  }
  return null;
}

/**
 * 找**本开标签自己的** `className=` 值区间（跳过 `{…}` 里的子表达式）。
 * @param {string} src 源码
 * @param {number} from 起点
 * @param {number} to 终点
 */
function classNameRange(src, from, to) {
  let i = from;
  while (i < to) {
    const ch = src[i];
    if (ch === "{") {
      i = skipBraces(src, i);
      continue;
    }
    if (src.startsWith("className", i)) {
      const after = i + "className".length;
      if (!/[\w$.(]/.test(src[after] ?? "")) {
        const k = skipBlankSpace(src, after);
        if (src[k] === "=") {
          return readClassNameAssignment(src, skipBlankSpace(src, k + 1));
        }
      }
    }
    i += 1;
  }
  return null;
}

/** 类串压成一行给人读（输出用，不参与判定）。 */
function compact(/** @type {string} */ text) {
  return text.replaceAll(/\s+/g, " ").trim().slice(0, 120);
}

/* ── 判定 ────────────────────────────────────────────────────────────── */

/**
 * `ButtonGroup` 注入的档：只在 `data-slot="button-group"` 下生效，调用处同维度是正常的。
 *
 * 出处是 `button.tsx` 的尺寸档与 `button-group.tsx` 的 `*:data-slot:…`。这里按**形态**
 * 判（token 里带 `in-data-[slot=button-group]` 或 `data-[slot=button-group]`），
 * 不抄一份类名清单 —— 抄一份就会与那两个文件漂开。
 */
const GROUPED = /(?:^|:)(?:in-)?data-\[slot=button-group\]/;

/** 类 token 是不是「拼不出来 / 有意覆盖」的那一类（放行）。 */
function isExemptToken(/** @type {string} */ token) {
  return token.includes("${") || token.includes("!") || GROUPED.test(token);
}

/** `a` 与 `b` 两个 token 落不落在同一个冲突组（问合并器：换序结果不同即同组）。 */
function sameGroup(
  /** @type {(...inputs: unknown[]) => string} */ cn,
  /** @type {string} */ a,
  /** @type {string} */ b,
) {
  if (a === b) {
    return true;
  }
  const ab = cn(a, b).split(/\s+/).filter(Boolean);
  const ba = cn(b, a).split(/\s+/).filter(Boolean);
  return ab.length === 1 || ba.length === 1;
}

/** 片段自己内部（同一遍合并里）就吃掉某个 token 的那些 —— 与基类无关。 */
function intraSnippets(
  /** @type {(...inputs: unknown[]) => string} */ cn,
  /** @type {string} */ snippet,
) {
  const tokens = snippet.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) {
    return [];
  }
  const kept = new Set(cn(snippet).split(/\s+/).filter(Boolean));
  return tokens.filter((/** @type {string} */ t) => !isExemptToken(t) && !kept.has(t));
}

/**
 * 调用处的一个类 ⇄ 基元的一条对照面：**渲染结果里它还在不在**。
 *
 * ## 顺序是本判据的依据，先说清楚
 *
 * `Button` 的实现是 `cn(buttonVariants({ variant, size, className }))` —— `className`
 * 作为 `cva()` 的**最后一个实参**进去，所以在合并序列里它排在基串 / 变体 / 尺寸
 * **之后**，同组时赢的是**调用处**（实测 `cn("text-sm","text-xs")` → `text-xs`）。
 * 也就是说本判据问的是：**调用处写的这个类，在它该赢的位置上还赢不赢得了**。
 *
 * 会被吞的两种成因，都在 `cn()` 的合并语义里：
 *   ① 调用处自己那条类串里就有两个同组 token（`"px-2 … px-4"`）—— 后者赢，前者消失；
 *   ② 片的某个 token 被**同组、且排在它后面**的另一个 token 顶掉（含基元那几条）。
 *
 * 判据不去分辨「被谁吞」，只答「这个 token 还在不在结果里」—— 因为「被谁」在
 * 单条类串自冲突时没有意义（那是同一个引号串里写的两个值）。
 *
 * ## 为什么对照面是「基串 + 该变体 + `size: "default"`」而不是全量
 *
 * 全量（把 `cva` 的每一档都拼进来）实测报出 2193 条全假：尺寸档里 8 个
 * `h-*` / `size-*` 互相同组，判据比的是「这个类跟**别的档**冲不冲突」，
 * 而实际渲染只选一档。对照面必须等于**会渲染的那一条**。
 *
 * @param {(...inputs: unknown[]) => string} cn
 * @param {string} base 基串 + 该 variant + `size: "default"` 的类串
 * @param {string} snippet 调用处的一段静态类串
 * @returns {{lost: string[], winners: Record<string, string[]>} | null} 没被吞 ⇒ null
 */
function lostVsBase(
  /** @type {(...inputs: unknown[]) => string} */ cn,
  /** @type {string} */ base,
  /** @type {string} */ snippet,
) {
  const tokens = snippet.split(/\s+/).filter(Boolean);
  const usable = tokens.filter((t) => !isExemptToken(t));
  if (usable.length < 2) {
    /* 单 token 的片段不可能被自己吞，也不会被基元吞（基元排在它前面 —— 见上）。
     * 它只可能与**同一开标签上的另一段类串**冲突，那一路由 `lostWithin` 判。 */
    return null;
  }
  const merged = new Set(cn(base, snippet).split(/\s+/).filter(Boolean));
  const lost = usable.filter((/** @type {string} */ t) => !merged.has(t));
  if (lost.length === 0) {
    return null;
  }
  const winners = /** @type {Record<string, string[]>} */ ({});
  for (const l of lost) {
    const survived = new Set(
      cn(base, tokens.filter((t) => t !== l).join(" "))
        .split(/\s+/)
        .filter(Boolean),
    );
    Object.assign(winners, {
      [String(l)]: tokens.filter(
        (/** @type {string} */ t) => t !== l && survived.has(t) && sameGroup(cn, t, l),
      ),
    });
  }
  return { lost, winners };
}

/**
 * 这个开标签上写死的 `variant`（`variant="ghost"` / `variant={"ghost"}`）。
 *
 * 返回 `null` 表示「没写 / 拼不出来」—— 那时按**全部变体**各问一遍（严的那一侧：
 * 调用处没表态，就不假定它一定选中那条不冲突的）。
 *
 * @param {string} src 全文（已剥注释）
 * @param {number} from 开标签起点
 * @param {number} to 开标签收尾
 * @returns {string[] | null}
 */
function declaredVariant(src, from, to) {
  const m = /\bvariant\s*=\s*(?:"(?<a>[^"]*)"|'(?<b>[^']*)'|\{\s*"(?<c>[^"]*)"\s*\})/.exec(
    src.slice(from, to),
  );
  const name = m?.groups?.["a"] ?? m?.groups?.["b"] ?? m?.groups?.["c"];
  return name ? [name] : null;
}

/**
 * 对一个 className 片段收集三类命中（自冲突 / 被后段吞 / 被基元吞）。
 * @param {{cn:(...inputs: unknown[])=>string,bases:Map<string,string>,text:string,tag:string,matchIndex:number,end:number,pieces:Array<{at:number,text:string}>,across:Map<number,Set<string>>,push:(x:any)=>void}} param0
 */
function collectPieceFindings({ cn, bases, text, tag, matchIndex, end, pieces, across, push }) {
  for (const [index, piece] of pieces.entries()) {
    const snippet = compact(piece.text);
    /* ① 片段自己写矛盾了（同一引号串里两个同组 token）。 */
    const selfLost = new Set(intraSnippets(cn, piece.text));
    for (const token of selfLost) {
      push({ at: piece.at, tag, lost: token, by: "自冲突", winners: [], snippet });
    }
    /* ② 被同一开标签上更靠后的那一/几段吞掉。 */
    for (const token of across.get(index) ?? []) {
      push({ at: piece.at, tag, lost: token, by: "同处后写的类串", winners: [], snippet });
    }
    /* ③ 被基元那一条同组类顶掉 —— 只在**调用处站赢了的位置**上问：
     * `Button` 把 `className` 排在 `buttonVariants` 之后（见 button.tsx 文件头），
     * 所以这一段里丢掉的 token 只可能是自己吞自己（①）或被同处后段吞掉（②）。
     * 这一条留作「基元顺序被改回去」时的反向证据：那时它会立刻亮。 */
    const declared = declaredVariant(text, matchIndex, end);
    const candidates = declared ?? [...bases.keys()];
    for (const variant of candidates) {
      const base = bases.get(variant);
      if (!base) {
        continue;
      }
      const hit = lostVsBase(cn, base, piece.text);
      if (!hit) {
        continue;
      }
      for (const token of hit.lost) {
        /* 自冲突已经报过一遍的那一个不再重复报（同一件事算两条账会把账读糊）。 */
        if (selfLost.has(token)) {
          continue;
        }
        push({
          at: piece.at,
          tag,
          variant,
          lost: token,
          by: `基元 ${variant}`,
          winners: hit.winners[token] ?? [],
          snippet,
        });
      }
      break;
    }
  }
}

module.exports = {
  variantSegment,
  skipString,
  skipBraces,
  skipBlankSpace,
  readClassNameAssignment,
  classNameRange,
  compact,
  GROUPED,
  isExemptToken,
  sameGroup,
  intraSnippets,
  lostVsBase,
  declaredVariant,
  collectPieceFindings,
};
