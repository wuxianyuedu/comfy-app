// ── agent-film 的参数纯逻辑（旗标总表 / 取值校验 / 成片选项）──────────────────
// 从 agent-film-lib.mjs 拆出：三个解析器（核心 / 成片选项 / 评审）共用的旗标总表、
// 未知旗标提示与取值校验住这里；另解析成片选项旗标、校验 500 字目标上限、拼 run.start 请求体字段。
// 纯函数零进程副作用（文件读取在主文件 main 侧完成，结果落回 opts 同名字段）。

/**
 * 旗标总表：`[旗标, 是否带值]`。三个解析器的 `case` 标签各自管「怎么消费」，这张表管
 * 「认不认、要不要值、写错了最像谁」—— 未知旗标的判定与提示、缺值的判定都只查它，
 * 不在各解析器里再各判一遍。带值的旗标后面必须跟一个不以 `--` 开头的 token。
 * 与三个解析器的一致性由用例对着源码对账（多一个少一个都当场红）。
 */
const FLAG_TABLE = /** @type {const} */ ([
  // 核心旗标（agent-film-lib.mjs 的 parseArgs）
  ["--url", true],
  ["--project", true],
  ["--episode", true],
  ["--idea", true],
  ["--image-workflow", true],
  ["--video-workflow", true],
  ["--approval", true],
  ["--auto-review", false],
  ["--auto-approve", false],
  ["--pause", false],
  ["--resume", false],
  ["--approve", false],
  ["--cancel", false],
  ["--poll", true],
  ["--timeout", true],
  ["--dry-run", false],
  ["--json", false],
  ["--status", false],
  ["--list-projects", false],
  ["--new", true],
  ["--delete-project", true],
  ["--help", false],
  ["-h", false],
  // 成片选项（本文件的 parseRunOptionArg）
  ["--visual-bible-file", true],
  ["--negative-extra", true],
  ["--style", true],
  ["--skill", true],
  ["--size", true],
  ["--clarity", true],
  ["--fps", true],
  ["--script-file", true],
  // 评审 / 重出（agent-film-review-lib.mjs 的 parseReviewArg）
  ["--session", true],
  ["--review-script", false],
  ["--revise-script", false],
  ["--script-revisions", false],
  ["--restore-script-revision", true],
  ["--review-shot", true],
  ["--review-shot-image", true],
  ["--review-character", true],
  ["--autoselect-shot", true],
  ["--task-ids", true],
  ["--regenerate-shot", true],
  ["--mode", true],
  ["--new-prompt", true],
]);

/** 解析器认识的全部旗标（含 `-h`）：未知旗标提示与用例对账都读这一份。 */
export const KNOWN_FLAGS = Object.freeze(FLAG_TABLE.map(([name]) => name));
/** @type {Set<string>} */
const KNOWN_FLAG_SET = new Set(KNOWN_FLAGS);
/** 带值的旗标：缺值判定用。 @type {Set<string>} */
const VALUE_FLAG_SET = new Set(
  FLAG_TABLE.filter(([, needsValue]) => needsValue).map(([name]) => name),
);

/** 这个旗标后面要不要跟一个值。 @param {string} flag @returns {boolean} */
export function takesValue(flag) {
  return VALUE_FLAG_SET.has(flag);
}

/** 审批粒度词表（--approval，逐字比对）。 */
export const APPROVAL_MODES = /** @type {const} */ (["auto", "stage", "shot"]);
/** 重出模式词表（--mode，逐字比对）。 */
export const REGEN_MODES = /** @type {const} */ (["gacha", "reprompt"]);
/** 像素档词表（--clarity，大小写不敏感；写法与应用尺寸表的档位名一致：小写 k、大写 M）。 */
const CLARITY_LABELS = /** @type {const} */ (["1k", "2k", "4k", "1M", "2M", "4M"]);

/**
 * 取值校验的结果：合法时带归一后的 `value`，非法时带可直接进用法错误列表的 `error`。
 * @template T
 * @typedef {{ value: T; error?: undefined } | { value?: undefined; error: string }} ArgCheck
 */

/** 记一条解析期用法错误：三个解析器共用同一个落点（`opts.argErrors`），由 validateArgs 一并念出。
 *  @param {{ argErrors?: string[] }} opts
 *  @param {string} message */
export function pushArgError(opts, message) {
  (opts.argErrors ??= []).push(message);
}

/**
 * 取值校验的结果落回 opts：合法就把归一后的值交给 `apply`，非法只记用法错误 ——
 * 字段保持默认，而调用方在发请求前就会退 2，不会带着默认值往下跑。
 * @template T
 * @param {{ argErrors?: string[] }} opts
 * @param {ArgCheck<T>} checked
 * @param {(value: T) => void} apply */
export function applyArgCheck(opts, checked, apply) {
  if (checked.error !== undefined) {
    pushArgError(opts, checked.error);
    return;
  }
  apply(checked.value);
}

/** 这个 token 是不是解析器认识的旗标。 @param {string} token @returns {boolean} */
export function isKnownFlag(token) {
  return KNOWN_FLAG_SET.has(token);
}

/** 带值旗标后面有没有跟值：到 argv 末尾、或紧跟的 token 是另一个旗标（`--` 开头）都算缺。
 *  @param {ReadonlyArray<string>} argv @param {number} index 旗标所在下标 @returns {boolean} */
export function hasValueAfter(argv, index) {
  return index + 1 < argv.length && !(argv[index + 1] ?? "").startsWith("--");
}

/**
 * 不认识的 token：记两处（`unknown` 留原始 token 给按 token 判断的调用方，`argErrors` 是给用户的那句），
 * 并返回该额外吞掉的 token 数 —— 写错的旗标后面多半还跟着它的值，连同吃掉，别把那个值再当「未知参数」报第二遍。
 * @param {{ unknown?: string[]; argErrors?: string[] }} opts
 * @param {string} token @param {ReadonlyArray<string>} argv @param {number} index @returns {number} */
export function consumeUnknownArg(opts, token, argv, index) {
  (opts.unknown ??= []).push(token);
  pushArgError(opts, unknownFlagError(token));
  return token.startsWith("-") && hasValueAfter(argv, index) ? 1 : 0;
}

/** 带值旗标缺值：记一条用法错误并返回 true（调用方跳过这个 token，别拿下一个旗标当它的值）。
 *  @param {{ argErrors?: string[] }} opts
 *  @param {string} flag @param {ReadonlyArray<string>} argv @param {number} index @returns {boolean} */
export function missingFlagValue(opts, flag, argv, index) {
  if (!takesValue(flag) || hasValueAfter(argv, index)) {
    return false;
  }
  pushArgError(opts, needsValueError(flag, argv[index + 1]));
  return true;
}

/**
 * 缺 --project 的提示按模式分叉：控制动词 / --status 只作用于已有项目，把「用 --new 自建」
 * 念给它们是在指一条走不通的路（那两种模式与 --new 互斥）。
 * @param {boolean} status @param {boolean} control @returns {string} */
export function missingProjectHint(status, control) {
  if (control) {
    return "缺少 --project <proj_..>（控制动作要指向已有项目；用 --list-projects 核对 id）";
  }
  if (status) {
    return "缺少 --project <proj_..>（--status 只查询已有项目；用 --list-projects 核对 id）";
  }
  return '缺少 --project <proj_..>（或给 --new "创意" 自建项目）';
}

/** 缺值的用法错误：说清「为什么算缺」（到头了 / 后面是另一个旗标）。
 *  @param {string} flag @param {string | undefined} nextToken @returns {string} */
export function needsValueError(flag, nextToken) {
  const reason = nextToken === undefined ? "已到参数末尾" : `后面紧跟的是另一个旗标 ${nextToken}`;
  return `${flag} 需要一个值（${reason}）；取值见 --help`;
}

/** 两个字符串的编辑距离（插入 / 删除 / 替换各算一步）。
 *  @param {string} a @param {string} b @returns {number} */
function editDistance(a, b) {
  /** 上一行与当前行的 DP 值：只留两行，省掉整张表。 */
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitute = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      const deleteCost = (previous[j] ?? 0) + 1;
      const insertCost = (current[j - 1] ?? 0) + 1;
      current.push(Math.min(substitute, deleteCost, insertCost));
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

/**
 * 给不认识的 token 找最接近的 `--` 旗标：先看前缀（双向包含且唯一），再看编辑距离
 * （最近的那个要在「长度四分之一」以内，且并列最近时不猜）。找不到返回 null。
 * @param {string} token @returns {string | null} */
export function suggestFlag(token) {
  const bare = token.replace(/^-+/, "").toLowerCase();
  const flags = KNOWN_FLAGS.filter((flag) => flag.startsWith("--"));
  const byPrefix = flags.filter((flag) => {
    const name = flag.slice(2);
    return name.startsWith(bare) || bare.startsWith(name);
  });
  if (byPrefix.length === 1) {
    return byPrefix[0] ?? null;
  }
  const ranked = flags
    .map((flag) => ({ distance: editDistance(bare, flag.slice(2)), flag }))
    .sort((x, y) => x.distance - y.distance);
  const best = ranked.at(0);
  const second = ranked.at(1);
  if (best === undefined || second === undefined || best.distance === second.distance) {
    return null;
  }
  return best.distance <= Math.max(2, Math.ceil(bare.length / 4)) ? best.flag : null;
}

/** 未知旗标 / 未知参数的用法错误：带上最接近的已知旗标。
 *  @param {string} token @returns {string} */
export function unknownFlagError(token) {
  const closest = suggestFlag(token);
  const hint = closest === null ? "" : `（你是不是想写 ${closest}？）`;
  const kind = token.startsWith("-")
    ? `未知旗标 ${token}`
    : `未知参数「${token}」：本 CLI 只认旗标，不收位置参数`;
  return `${kind}${hint}；全部旗标见 --help`;
}

/**
 * 枚举取值：命中就归一成词表里的写法（`ignoreCase` 时按小写比对），否则给用法错误。
 * @template {ReadonlyArray<string>} L
 * @param {string} flag @param {string} raw @param {L} labels @param {boolean} ignoreCase
 * @returns {ArgCheck<L[number]>} */
function checkedEnum(flag, raw, labels, ignoreCase) {
  const key = ignoreCase ? raw.toLowerCase() : raw;
  const hit = labels.find((label) => (ignoreCase ? label.toLowerCase() : label) === key);
  return hit === undefined
    ? { error: `${flag} 只能是 ${labels.join("|")}（收到「${raw}」）` }
    : { value: hit };
}

/** 逐字比对的枚举旗标（--approval / --mode）。
 *  @template {ReadonlyArray<string>} L
 *  @param {string} flag @param {string} raw @param {L} labels @returns {ArgCheck<L[number]>} */
export function parseEnumArg(flag, raw, labels) {
  return checkedEnum(flag, raw, labels, false);
}

/** 正整数毫秒（--poll / --timeout）：`0`、负数、小数、非数字都判非法。
 *  @param {string} flag @param {string} raw @returns {ArgCheck<number>} */
export function parsePositiveIntArg(flag, raw) {
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isSafeInteger(value) && value > 0
    ? { value }
    : { error: `${flag} 需要正整数毫秒（如 3000），收到「${raw}」` };
}

/** 画幅 `W:H`：两边都是 1~3 位正整数（不带前导零）。 @param {string} raw @returns {ArgCheck<string>} */
export function parseSizeRatioArg(raw) {
  return /^[1-9]\d{0,2}:[1-9]\d{0,2}$/.test(raw)
    ? { value: raw }
    : { error: `--size 要写成 W:H（两边都是 1~3 位正整数，如 16:9），收到「${raw}」` };
}

/** 像素档（--clarity）：大小写不敏感，归一成档位名（`2K` → `2k`）。 @param {string} raw @returns {ArgCheck<string>} */
export function parseClarityArg(raw) {
  return checkedEnum("--clarity", raw, CLARITY_LABELS, true);
}

/** 只列本模块用到的字段（完整形状见 agent-film-lib.mjs 的 FilmCliOpts）。
 *  @typedef {{
 *    visualBibleFile?:string; negativeExtra?:string; styleSlug?:string; skillSlug?:string;
 *    sizeRatio?:string; clarity?:string; fps?:number; scriptFile?:string; deleteProject?:string; argErrors?:string[];
 *  }} RunOptionOpts */

/** 解析一个成片选项旗标（命中返回 true，未命中返回 false 交给后面的解析器）；取值非法时只记用法错误。
 *  @param {RunOptionOpts} opts
 *  @param {string} arg
 *  @param {() => string} next
 *  @returns {boolean} */
export function parseRunOptionArg(opts, arg, next) {
  switch (arg) {
    case "--visual-bible-file": {
      opts["visualBibleFile"] = next();
      return true;
    }
    case "--negative-extra": {
      opts["negativeExtra"] = next();
      return true;
    }
    case "--style": {
      opts["styleSlug"] = next();
      return true;
    }
    case "--skill": {
      opts["skillSlug"] = next();
      return true;
    }
    case "--size": {
      applyArgCheck(opts, parseSizeRatioArg(next()), (value) => {
        opts.sizeRatio = value;
      });
      return true;
    }
    case "--clarity": {
      applyArgCheck(opts, parseClarityArg(next()), (value) => {
        opts.clarity = value;
      });
      return true;
    }
    case "--fps": {
      opts["fps"] = Number(next());
      return true;
    }
    case "--script-file": {
      opts["scriptFile"] = next();
      return true;
    }
    case "--delete-project": {
      opts.deleteProject = next();
      return true;
    }
    default: {
      return false;
    }
  }
}

/** 成片选项的入参校验（返回错误列表；空 = 通过）。
 *  @param {{ idea?:string; newProject?:string; deleteProject?:string; project?:string; fps?:number; visualBible?:string; negativeExtra?:string }} opts
 *  @returns {string[]} */
export function validateRunOptions(opts) {
  const errors = [];
  if (opts.deleteProject && opts.project) {
    errors.push("--delete-project 直接给项目 id，不要再给 --project");
  }
  const goalText = opts.idea || opts.newProject || "";
  if (goalText.length > 500) {
    errors.push(
      `--idea 超过服务端 500 字符上限（当前 ${goalText.length} 字符）；请缩短，或把长内容写进 --script-file / --visual-bible-file`,
    );
  }
  if (opts.fps !== undefined && (!Number.isInteger(opts.fps) || opts.fps <= 0)) {
    errors.push("--fps 需要正整数（如 24）");
  }
  if (typeof opts.visualBible === "string" && opts.visualBible.length > 8000) {
    errors.push(`视觉圣经超过服务端 8000 字符上限（当前 ${opts.visualBible.length} 字符）`);
  }
  if (typeof opts.negativeExtra === "string" && opts.negativeExtra.length > 4000) {
    errors.push(
      `--negative-extra 超过服务端 4000 字符上限（当前 ${opts.negativeExtra.length} 字符）`,
    );
  }
  return errors;
}

/** run.start 请求体里的成片选项字段（未给的键不出现，保持旧请求体形状不变）。
 *  @param {{ visualBible?:string; negativeExtra?:string; styleSlug?:string; skillSlug?:string; sizeRatio?:string; clarity?:string; fps?:number; scriptMarkdown?:string }} opts
 *  @returns {Record<string, unknown>} */
export function runOptionStartFields(opts) {
  /** @type {Record<string, unknown>} */
  const fields = {};
  if (opts.visualBible) {
    fields["visualBible"] = opts.visualBible;
  }
  if (opts.negativeExtra) {
    fields["negativeExtra"] = opts.negativeExtra;
  }
  if (opts.styleSlug) {
    fields["styleSlug"] = opts.styleSlug;
  }
  if (opts.skillSlug) {
    fields["skillSlug"] = opts.skillSlug;
  }
  if (opts.sizeRatio || opts.clarity) {
    fields["size"] = {
      ...(opts.sizeRatio ? { ratio: opts.sizeRatio } : {}),
      ...(opts.clarity ? { clarity: opts.clarity } : {}),
    };
  }
  if (typeof opts.fps === "number" && Number.isFinite(opts.fps) && opts.fps > 0) {
    fields["fps"] = opts.fps;
  }
  if (opts.scriptMarkdown) {
    fields["scriptMarkdown"] = opts.scriptMarkdown;
  }
  return fields;
}
