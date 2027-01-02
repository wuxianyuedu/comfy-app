/**
 * scripts-inventory-sources.mjs —— `scripts-inventory.mjs` 的入口来源解析。
 *
 * 只回答「一份被跟踪文件里，哪些 token 指向 scripts/ 下的脚本」与「这份文件在盘点里是什么角色」，
 * 不做调用图闭包，也不判红。把来源解析单独拆出来，是为了让入口盘点主文件保持可读，
 * 并把「按需台账只认登记键」这条口径收在一个地方。
 */

/** 路径与文件名 token：扩展名长的排前面，避免 .json 被 .js 截短。 */
const TOKEN = /[A-Za-z0-9_.@/\\-]+\.(?:json|mjs|cjs|mtsx|mts|tsx|ts|js|ps1|sh|py|md|zip|vrm)/g;

export const GATE_LEDGER_REL = "scripts/gates/.gate-executor-ledger.json";
export const ON_DEMAND_DUTIES_REL = "scripts/gates/.on-demand-duties.json";

/** 按路径判文件在盘点里的角色：doc / test / meta / entry / code。
 * @param {string} rel
 * @param {boolean} isRegistry
 * @returns {string}
 */
export function roleOf(rel, isRegistry) {
  if (isRegistry) {
    return "entry";
  }
  if (rel === GATE_LEDGER_REL || rel === ON_DEMAND_DUTIES_REL) {
    return "meta";
  }
  if (rel.startsWith("docs/") || rel.startsWith("changelog.d/") || rel.endsWith(".md")) {
    return "doc";
  }
  if (rel.startsWith("tests/") || rel.startsWith("e2e/") || rel.includes(".test.")) {
    return "test";
  }
  if (
    rel === "package.json" ||
    rel === ".cnb.yml" ||
    rel === ".cnb.yaml" ||
    rel.startsWith(".githooks/") ||
    rel.startsWith(".github/workflows/") ||
    rel.startsWith("tools/") ||
    !rel.includes("/")
  ) {
    return "entry";
  }
  return "code";
}

/** 阶段归属：从 scripts/ 子目录推导，供清单的人读列使用。
 * @param {string} rel
 * @returns {string}
 */
export function stageOf(rel) {
  const sub = rel.split("/")[1] ?? "";
  /** @type {Record<string, string>} */
  const map = {
    ci: "CI 链",
    gates: "本地 / 平台门禁",
    ship: "交付链",
    "affected-tests": "受影响用例链",
    devtools: "开发工具",
    launcher: "启动链路",
    "launcher-core": "启动链路",
    lib: "脚本公共运行时",
    db: "数据库运维",
    docs: "文档工具",
    build: "构建与打包",
    freshness: "新鲜度账",
    renderer: "渲染与冒烟",
    agent: "外部代理钩子",
    doctor: "环境体检",
  };
  return map[sub] ?? (rel.includes("/") ? "其他子域" : "顶层入口");
}

/** 注释行不产生调用边；只跳过整行注释，不误伤字符串里的路径。
 * @param {string} line
 * @returns {boolean}
 */
export function isCommentLine(line) {
  const s = line.trim();
  return s.startsWith("#") || s.startsWith("//") || s.startsWith("*") || s.startsWith("/*");
}

/** 从一行里抽出所有指向 scripts/ 文件的 token（全路径或 basename）。
 * @param {string} line
 * @param {Set<string>} fullSet
 * @param {Map<string, Array<string>>} baseIndex
 * @returns {Array<string>}
 */
export function resolveTokens(line, fullSet, baseIndex) {
  /** @type {Set<string>} */
  const found = new Set();
  for (const m of line.matchAll(TOKEN)) {
    const tok = m[0].replaceAll("\\", "/");
    if (fullSet.has(tok)) {
      found.add(tok);
    }
    const base = tok.slice(tok.lastIndexOf("/") + 1);
    for (const s of baseIndex.get(base) ?? []) {
      found.add(s);
    }
  }
  return [...found];
}

/** tools.registry.json 只认 dispatch 目标，说明文字里的路径不算调用。
 * @param {string} text
 * @param {Set<string>} fullSet
 * @param {Map<string, Array<string>>} baseIndex
 * @returns {Array<string>}
 */
export function registryTargets(text, fullSet, baseIndex) {
  /** @type {Set<string>} */
  const out = new Set();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return [...out];
  }
  const tools = Array.isArray(data?.tools) ? data.tools : [];
  for (const t of tools) {
    const dispatch = t?.dispatch;
    if (typeof dispatch !== "object" || dispatch === null) {
      continue;
    }
    for (const value of Object.values(dispatch)) {
      if (typeof value !== "string") {
        continue;
      }
      for (const s of resolveTokens(value, fullSet, baseIndex)) {
        out.add(s);
      }
    }
  }
  return [...out];
}

/**
 * 按需台账只认登记键：`onDemand` 的键与 `on-demand-ledger` 的 script。
 * 整份台账里还有大量说明文字，不能像普通文件那样全文扫 token。
 * @param {string} rel
 * @param {string} text
 * @param {Set<string>} fullSet
 * @param {Map<string, Array<string>>} baseIndex
 * @returns {Array<string>}
 */
export function onDemandTargets(rel, text, fullSet, baseIndex) {
  const out = new Set();
  const data = JSON.parse(text);
  if (rel === GATE_LEDGER_REL) {
    const onDemand = data?.onDemand;
    if (typeof onDemand === "object" && onDemand !== null) {
      for (const name of Object.keys(onDemand)) {
        for (const s of resolveTokens(name, fullSet, baseIndex)) {
          out.add(s);
        }
      }
    }
    return [...out];
  }
  const duties = Array.isArray(data?.duties) ? data.duties : [];
  for (const duty of duties) {
    const fact = duty?.fact;
    if (fact?.kind !== "on-demand-ledger" || typeof fact.script !== "string") {
      continue;
    }
    for (const s of resolveTokens(fact.script, fullSet, baseIndex)) {
      out.add(s);
    }
  }
  return [...out];
}
