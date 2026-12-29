/**
 * 工作流 JSON 离线校验的**纯判据**（ISSUE #5411）。
 *
 * CLI 与未来的导入前预检共用这一份：判据只有一份，命令层只做
 * 「读文件 → 调用 → 打印 → 定退出码」，不在这里复制任何判定（§12.12 / §12.20）。
 *
 * 只做**离线可判**的事，不碰 DB、不碰网络：
 *   ① RAW 形状（根是对象、nodes 非空数组、每个节点有非空 type）；
 *   ② 节点 id 唯一；
 *   ③ links 六元组两端引用的节点存在（口径与 `raw-ui-only-nodes` 的
 *      `dropLinksTo` 一致：link[1] 是源、link[3] 是目标）；
 *   ④ 模式声明一致性（defaultMode ∈ modes）；
 *   ⑤ 对外参数落点：seed 形态里 paramMap 指向的 ioKey 在 workflowIO 中存在。
 *
 * 「缺节点类」（某个 type 在 ComfyUI 里注册不存在）需要 /object_info，属于在线
 * 判据，故意不塞进来 —— CLI 的 `--comfy-url` 若将来接线，是调用方拿在线结果再做
 * 第二趟，本判据不因此长出一个网络面。
 *
 * 每个判据返回统一的 issue：`{ level: "error"|"warning", code, message }`。
 * `error` 让退出码非零（导入会失败），`warning` 只提示（能导入但值得看）。
 */

/** @typedef {"error"|"warning"} Level */
/** @typedef {{ level: Level, code: string, message: string, suggestions?: string[] }} Issue */

/** 判定结果：问题清单 + 供人核对的读数（节点数 / 模式 / 落点数）。 */
/**
 * @typedef {object} Report
 * @property {Issue[]} issues
 * @property {{ nodeCount: number, linkCount: number, modes: string[], resolvedParams: number }} stats
 */

/** 把未知值收窄成普通对象（不认数组），与 `~/lib/is-record` 的 isPlainRecord 同口径。 */
/** @param {unknown} v @returns {v is Record<string, unknown>} */
function isPlainRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** ComfyUI 节点 id 导出为 number，畸形数据可能是 string；统一 String() 后使用。 */
/** @param {unknown} v @returns {string} */
function idOf(v) {
  return typeof v === "string" || typeof v === "number" ? String(v) : "";
}

/** 生成一条 issue。 */
/**
 * @param {Level} level
 * @param {string} code
 * @param {string} message
 * @returns {Issue}
 */
function issue(level, code, message) {
  return { level, code, message };
}

/**
 * 判一份 JSON 是不是本应用支持的 RAW（ComfyUI「导出(工作流格式)」）。
 * 与服务端 `RawWorkflowSchema`（nodes 非空数组 + 每项 type 为 string）同口径。
 *
 * @param {unknown} parsed
 * @returns {{ raw: Record<string, unknown> | null, issues: Issue[] }}
 */
export function checkRawShape(parsed) {
  /** @type {Issue[]} */
  const issues = [];
  if (!isPlainRecord(parsed)) {
    issues.push(
      issue(
        "error",
        "ROOT_NOT_OBJECT",
        "根节点不是对象：需要 ComfyUI 导出的 RAW（工作流格式）JSON。",
      ),
    );
    return { raw: null, issues };
  }
  const nodes = parsed["nodes"];
  if (!Array.isArray(nodes) || nodes.length === 0) {
    issues.push(
      issue(
        "error",
        "NODES_EMPTY",
        "缺少非空节点数组 nodes[]：API 格式不受支持，请用「导出(工作流格式)」。",
      ),
    );
    return { raw: parsed, issues };
  }
  nodes.forEach((node, i) => {
    if (!isPlainRecord(node)) {
      issues.push(issue("error", "NODE_NOT_OBJECT", `nodes[${i}] 不是对象。`));
      return;
    }
    if (typeof node["type"] !== "string" || node["type"].trim() === "") {
      issues.push(issue("error", "NODE_TYPE_MISSING", `nodes[${i}] 缺少非空 type（节点类名）。`));
    }
  });
  return { raw: parsed, issues };
}

/**
 * 节点 id 唯一 + links 两端引用完整。links 两种形态都认：
 *   · 顶层六元组 `[linkId, srcId, srcSlot, dstId, dstSlot, type]`；
 *   · 子图对象 `{ id, origin_id, origin_slot, target_id, target_slot, type }`
 *     —— 与 `raw-ui-only-nodes` 的 `dropLinksTo` 同一口径。
 *
 * @param {Record<string, unknown>} raw
 * @returns {Issue[]}
 */
export function checkGraphIntegrity(raw) {
  /** @type {Issue[]} */
  const issues = [];
  /** @param {Array<unknown>} links @param {string} where @param {Set<string>} ids */
  const scanLinks = (links, where, ids) => {
    links.forEach((link, i) => {
      /** @returns {{ src: string, dst: string } | null} */
      const endpoints = () => {
        if (Array.isArray(link)) {
          return { src: idOf(link[1]), dst: idOf(link[3]) };
        }
        if (isPlainRecord(link)) {
          return { src: idOf(link["origin_id"]), dst: idOf(link["target_id"]) };
        }
        return null;
      };
      const pair = endpoints();
      if (!pair) {
        issues.push(
          issue("error", "LINK_MALFORMED", `${where} links[${i}] 既不是数组也不是对象。`),
        );
        return;
      }
      const { src, dst } = pair;
      if (src && !ids.has(src)) {
        issues.push(
          issue("error", "LINK_SRC_MISSING", `${where} links[${i}] 的源节点 ${src} 不存在。`),
        );
      }
      if (dst && !ids.has(dst)) {
        issues.push(
          issue("error", "LINK_DST_MISSING", `${where} links[${i}] 的目标节点 ${dst} 不存在。`),
        );
      }
    });
  };

  const nodes = Array.isArray(raw["nodes"]) ? raw["nodes"] : [];
  const ids = new Set();
  for (const node of nodes) {
    if (!isPlainRecord(node)) {
      continue;
    }
    const id = idOf(node["id"]);
    if (id === "") {
      issues.push(issue("warning", "NODE_ID_MISSING", "有节点缺少 id，无法参与连线校验。"));
      continue;
    }
    if (ids.has(id)) {
      issues.push(issue("error", "NODE_ID_DUPLICATE", `节点 id 重复：${id}。`));
    }
    ids.add(id);
  }

  if (Array.isArray(raw["links"])) {
    scanLinks(raw["links"], "顶层", ids);
  }
  const defs = raw["definitions"];
  const subs = isPlainRecord(defs) ? defs["subgraphs"] : undefined;
  const subList = Array.isArray(subs) ? subs : isPlainRecord(subs) ? Object.values(subs) : [];
  subList.forEach((sub, si) => {
    if (!isPlainRecord(sub)) {
      return;
    }
    /* 子图内部的节点 id 在子图自己的作用域里，单独收一份。
     * 边界节点 inputNode / outputNode 的 id 是负数（实测 -10 / -20），
     * 不在 sub.nodes 里但**是合法连接点**，必须一并计入 —— 否则在用固件的
     * 13 条连线会被误判成悬空（ISSUE #5411 自测当场抓到）。 */
    const subIds = new Set(
      (Array.isArray(sub["nodes"]) ? sub["nodes"] : [])
        .filter(isPlainRecord)
        .map((n) => idOf(n["id"]))
        .filter(Boolean),
    );
    for (const edge of [sub["inputNode"], sub["outputNode"]]) {
      if (isPlainRecord(edge)) {
        const edgeId = idOf(edge["id"]);
        if (edgeId) {
          subIds.add(edgeId);
        }
      }
    }
    if (Array.isArray(sub["links"])) {
      scanLinks(sub["links"], `子图 ${si}`, subIds);
    }
  });
  return issues;
}

/**
 * seed 形态的元数据一致性：modes / defaultMode / paramMap 落点 / workflowIO。
 * 普通 RAW 文件没有这些键 → 返回空问题、读数全空（只做结构层）。
 *
 * @param {Record<string, unknown>} raw
 * @returns {{ issues: Issue[], modes: string[], resolvedParams: number }}
 */
export function checkSeedMetadata(raw) {
  /** @type {Issue[]} */
  const issues = [];
  const modesRaw = raw["modes"];
  const modes = Array.isArray(modesRaw) ? modesRaw.filter((v) => typeof v === "string") : [];
  if (modesRaw !== undefined && modes.length === 0) {
    issues.push(issue("error", "MODES_EMPTY", "modes 声明为空（或没有字符串模式码）。"));
  }
  const defaultMode = raw["defaultMode"];
  if (
    typeof defaultMode === "string" &&
    defaultMode !== "" &&
    modes.length > 0 &&
    !modes.includes(defaultMode)
  ) {
    issues.push(
      issue("error", "DEFAULT_MODE_NOT_IN_MODES", `defaultMode "${defaultMode}" 不在 modes 里。`),
    );
  }

  const io = raw["workflowIO"];
  const ioKeys = isPlainRecord(io) ? new Set(Object.keys(io)) : new Set();
  const paramMap = raw["paramMap"];
  let resolved = 0;
  if (isPlainRecord(paramMap) && isPlainRecord(paramMap["source"])) {
    for (const [key, value] of Object.entries(paramMap["source"])) {
      if (!key.startsWith("mode:") || !isPlainRecord(value)) {
        continue;
      }
      for (const [entryId, target] of Object.entries(value)) {
        if (typeof target !== "string") {
          continue;
        }
        if (ioKeys.size > 0 && !ioKeys.has(target)) {
          issues.push(
            issue(
              "error",
              "PARAM_TARGET_MISSING",
              `${key} 的对外参数 ${entryId} 指向不存在的 IO 落点 ${target}。`,
            ),
          );
        } else {
          resolved += 1;
        }
      }
    }
  }
  return { issues, modes, resolvedParams: resolved };
}

/**
 * 总入口：读一份已 JSON.parse 的值，给出完整报告。
 *
 * @param {unknown} parsed
 * @returns {Report}
 */
export function validateWorkflow(parsed) {
  /* 两种输入都收：
   *   · 纯 RAW 原件（用户从 ComfyUI 导出）：nodes/links 在顶层；
   *   · 本仓 seed 固件：nodes/links 在 rawJson 里，modes/paramMap 在顶层。
   * 有 rawJson 时以它为结构层对象，元数据层仍读外层（含 seed 键）。 */
  const hasSeedWrapper = isPlainRecord(parsed) && isPlainRecord(parsed["rawJson"]);
  const shapeInput = hasSeedWrapper ? parsed["rawJson"] : parsed;
  const { raw, issues: shapeIssues } = checkRawShape(shapeInput);
  /** @type {Issue[]} */
  const issues = [...shapeIssues];
  /** @type {Report["stats"]} */
  const stats = { nodeCount: 0, linkCount: 0, modes: [], resolvedParams: 0 };
  if (!raw) {
    return { issues, stats };
  }
  const nodes = Array.isArray(raw["nodes"]) ? raw["nodes"] : [];
  stats.nodeCount = nodes.length;
  stats.linkCount = Array.isArray(raw["links"]) ? raw["links"].length : 0;
  if (shapeIssues.some((i) => i.code === "NODES_EMPTY")) {
    return { issues, stats };
  }
  issues.push(...checkGraphIntegrity(raw));
  const meta = checkSeedMetadata(hasSeedWrapper ? parsed : raw);
  issues.push(...meta.issues);
  stats.modes = meta.modes;
  stats.resolvedParams = meta.resolvedParams;
  return { issues, stats };
}

/** 编辑距离（大小写不敏感）；只用于给缺失节点类给出候选，不改变节点类匹配。 */
/** @param {string} source @param {string} target @returns {number} */
function levenshteinDistance(source, target) {
  const sourceLower = source.toLowerCase();
  const targetLower = target.toLowerCase();
  let previous = Array.from({ length: targetLower.length + 1 }, (_, index) => index);
  let current = Array.from({ length: targetLower.length + 1 }, () => 0);
  for (let sourceIndex = 1; sourceIndex <= sourceLower.length; sourceIndex += 1) {
    current[0] = sourceIndex;
    for (let targetIndex = 1; targetIndex <= targetLower.length; targetIndex += 1) {
      const substitutionCost =
        sourceLower[sourceIndex - 1] === targetLower[targetIndex - 1] ? 0 : 1;
      current[targetIndex] = Math.min(
        (previous[targetIndex] ?? 0) + 1,
        (current[targetIndex - 1] ?? 0) + 1,
        (previous[targetIndex - 1] ?? 0) + substitutionCost,
      );
    }
    const swap = previous;
    previous = current;
    current = swap;
  }
  return previous[targetLower.length] ?? 0;
}

/** 返回最接近的已注册节点类；只给建议，不自动改名，也不放宽存在性判据。 */
/**
 * @param {string} type
 * @param {readonly string[]} candidates
 * @param {number} [limit]
 * @param {number} [minScore]
 * @returns {string[]}
 */
function closestMatches(type, candidates, limit = 3, minScore = 0.45) {
  const normalizedType = type.trim();
  if (normalizedType === "") {
    return [];
  }
  return candidates
    .map((candidate) => {
      const longestLength = Math.max(normalizedType.length, candidate.length, 1);
      const score = 1 - levenshteinDistance(normalizedType, candidate) / longestLength;
      return { candidate, score };
    })
    .filter(({ score }) => score >= minScore)
    .sort((a, b) => b.score - a.score || a.candidate.localeCompare(b.candidate))
    .slice(0, limit)
    .map(({ candidate }) => candidate);
}

/**
 * 在线那一趟的节点类存在性判据（#5428）：纯函数，只吃 object_info 的键集合与
 * 前端专用节点白名单，不碰网络；CLI 负责取数并在没量到时如实跳过这一趟。
 * 缺失节点类额外给出最接近的已注册类名建议，但不据此自动修复。
 *
 * 两种 RAW 形态都扫：顶层 nodes 与 definitions.subgraphs 里的 nodes —— 子图里的
 * 节点类同样会在执行期按 object_info 校验，只扫顶层会漏。
 *
 * @param {unknown} parsed
 * @param {ReadonlySet<string>} objectInfoKeys
 * @param {ReadonlySet<string>} uiOnlyTypes
 * @returns {Issue[]}
 */
export function checkNodeClasses(parsed, objectInfoKeys, uiOnlyTypes) {
  const hasSeedWrapper = isPlainRecord(parsed) && isPlainRecord(parsed["rawJson"]);
  const raw = hasSeedWrapper ? parsed["rawJson"] : parsed;
  if (!isPlainRecord(raw) || !Array.isArray(raw["nodes"])) {
    return [];
  }
  /** @type {Set<string>} */
  const types = new Set();
  /** @param {Array<unknown>} nodes */
  const collect = (nodes) => {
    for (const node of nodes) {
      if (isPlainRecord(node) && typeof node["type"] === "string" && node["type"].trim() !== "") {
        types.add(node["type"]);
      }
    }
  };
  collect(raw["nodes"]);
  const defs = raw["definitions"];
  const subs = isPlainRecord(defs) ? defs["subgraphs"] : undefined;
  const subList = Array.isArray(subs) ? subs : isPlainRecord(subs) ? Object.values(subs) : [];
  for (const sub of subList) {
    if (isPlainRecord(sub) && Array.isArray(sub["nodes"])) {
      collect(sub["nodes"]);
    }
  }
  /** @type {Issue[]} */
  const issues = [];
  for (const type of [...types].sort()) {
    if (objectInfoKeys.has(type)) {
      continue;
    }
    if (uiOnlyTypes.has(type)) {
      issues.push(
        issue(
          "warning",
          "NODE_CLASS_UI_ONLY_ABSENT",
          `节点类 ${type} 不在 object_info，但属于前端专用节点白名单，不按缺失记账。`,
        ),
      );
    } else {
      const suggestions = closestMatches(type, [...objectInfoKeys]);
      const hint = suggestions.length === 0 ? "" : ` 最接近：${suggestions.join("、")}。`;
      const finding = issue(
        "error",
        "NODE_CLASS_MISSING",
        `节点类 ${type} 不在 object_info：未安装、改名或当前实例不可用。${hint}`,
      );
      if (suggestions.length > 0) {
        finding.suggestions = suggestions;
      }
      issues.push(finding);
    }
  }
  return issues;
}

/** 有 error 就算不过（warning 只提示）。 */
/** @param {Report} report */
export function hasErrors(report) {
  return report.issues.some((i) => i.level === "error");
}
