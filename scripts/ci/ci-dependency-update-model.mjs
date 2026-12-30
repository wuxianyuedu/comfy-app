/**
 * `ci-dependency-update-model.mjs` —— 依赖升级候选的**纯函数层**（ISSUE #5425）：
 * 读 `pnpm outdated` / `cargo update` 的读数 → 按 `renovate.json` 的分组口径分桶 →
 * 算分支名 / PR 标题 / PR 正文。一条网络请求都不发，一条命令都不跑；
 * 每条形态都能被 `tests/ci-dependency-update.test.ts` 直接钉住。
 *
 * ## 为什么分组表不在这里
 *
 * 分组口径的**唯一出处是 `renovate.json`**（`packageRules[].groupName` /
 * `matchManagers`）—— 这一层只读它、按 `matchManagers` 认领依赖名，绝不另写一张
 * 分组表（§12.12 同口径）。改分组 = 改 `renovate.json` 一处，这一层跟着变。
 */

/* `unknown` 收窄成宽松对象视图的唯一出口是 `~/lib/is-record` 的 `asRecord`（全库 9 份
 * 同形实现的收口，§12.18 复用优先）—— 这里不另写一份。它的返回值可能为 `null`，
 * 所以下面一律读 `Record<string, unknown>` 的 `?.字段` 而不是做类型断言：
 * `typescript/no-unsafe-type-assertion` 与 `no-unsafe-*` 一族要的正是这个形状。 */
import { asRecord } from "../../src/lib/is-record.ts";

/**
 * pnpm 侧的分组键（读 `renovate.json` 的 `matchManagers: ["npm"]` 那几个 groupName）。
 *
 * `tauri` 单独成组是 `renovate.json` 就写下的口径：`@tauri-apps/*` 要与 tauri 的
 * Rust 侧同版本（壳与前端共用一套 IPC 契约），混进 dev/prod 组会被单独抬走。
 */
export const NPM_GROUPS = Object.freeze({
  dev: "pnpm devDependencies (non-major)",
  prod: "pnpm dependencies (non-major)",
  tauri: "tauri (npm)",
});

/** cargo 侧的分组键（`matchManagers: ["cargo"]`）。 */
export const CARGO_GROUP = "cargo (src-tauri)";

/** 镜像仓坐标（与 `ci-dependabot-triage.mjs` / `ci-github-mirror-push.mjs` 同一枚缺省）。 */
export const DEFAULT_GH_REPO = "wuxianyuedu/comfy-app";

/**
 * 一条 pnpm 侧的候选（`pnpm outdated --format json` 的一项收敛成三格）。
 * @typedef {{name: string, current: string, target: string, kind: "dev" | "prod"}} NpmCandidate
 */

/**
 * 一条 cargo 侧的候选（`cargo update --dry-run` 或 `cargo outdated` 的一项收敛成三格）。
 * @typedef {{name: string, current: string, target: string}} CargoCandidate
 */

/**
 * 一组候选（推一条分支、开一张 PR）。
 * @typedef {{
 *   key: string,
 *   groupName: string,
 *   kind: "npm" | "cargo",
 *   heading: string,
 *   candidates: Array<NpmCandidate | CargoCandidate>,
 * }} UpdateGroup
 */

/**
 * 当前时刻的日期串（分支名用）。
 *
 * 用北京时间的日期：这一族的排班与其余三格（02:00 / 03:00 / 04:00 北京时间）都在
 * 同一张表上，分支名的日期跟着排班表走，不跟着 UTC 走 —— 否则周日的排班会印出
 * 一个「昨天」的分支名。
 *
 * @param {Date} [now] 注入点（用例给固定时刻）
 * @returns {string} `YYYY-MM-DD`
 */
export function beijingDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * `pnpm outdated --format json` 的一项是不是「devDependencies」。
 *
 * pnpm 的 JSON 形态里没有直接的 depType 字段，但 `dependents` 是它的反查面：
 * 每项形如 `{ type: "devDependencies" | "dependencies", name: "…" }`。字段缺席 /
 * 形状不认识时**按 prod 算**（宁可落进更严的那一组，也不要让 dev 包混进生产依赖组）。
 *
 * @param {unknown} row `pnpm outdated` 的一项
 * @returns {"dev" | "prod"}
 */
export function depKindOf(row) {
  const dependents = asRecord(row)?.["dependents"];
  if (!Array.isArray(dependents)) {
    return "prod";
  }
  const types = dependents.map((entry) => String(asRecord(entry)?.["type"] ?? ""));
  return types.includes("devDependencies") && !types.includes("dependencies") ? "dev" : "prod";
}

/**
 * `pnpm outdated --format json` 的对象 → 候选清单。
 *
 * 只收 `latest` 与 `current` 都在、且**主版本相同**的项（非 major 一组）；
 * major 升级要人判（`renovate.json` 的 `separateMajorMinor: true` 同一口径），
 * 这一格不给它出候选 —— 今天没有「major 升级」这条路径，比出一条没人看的 PR 诚实。
 *
 * @param {unknown} raw JSON.parse 之后的对象
 * @returns {NpmCandidate[]} 按 name 排序
 */
export function npmCandidates(raw) {
  if (typeof raw !== "object" || raw === null) {
    return [];
  }
  /** @type {NpmCandidate[]} */
  const out = [];
  for (const [name, row] of Object.entries(raw)) {
    const record = asRecord(row);
    const current = String(record?.["current"] ?? "").trim();
    const target = String(record?.["latest"] ?? "").trim();
    if (current === "" || target === "" || current === target) {
      continue;
    }
    if (majorOf(current) !== majorOf(target)) {
      continue;
    }
    out.push({ name, current, target, kind: depKindOf(row) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * 版本串的主版本号（`^1.2.3` / `=1.2.3` / `1.2.3` 都取 1；取不出就是空串）。
 * @param {string} version 版本串
 * @returns {string}
 */
export function majorOf(version) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const m = /(?<major>\d+)(?:\.\d+)?(?:\.[\d\w.-]+)?/.exec(String(version ?? ""));
  return m?.groups?.["major"] ?? "";
}

/**
 * `cargo update --dry-run --verbose` 的输出 → 候选清单。
 *
 * 认两种行（cargo 各版本的话术都在这一族里）：
 *   · `    Updating crates.io index`（不算候选）
 *   · `    Updating <name> v<from> -> v<to>`
 *   · `      Adding <name> v<to>`（可能是新依赖，也可能是改名，不猜 → 只认 Updating）
 *
 * 主版本变了的那几条**也收**：Rust 侧的 major 常是同一套 API 的语义化版本跳跃
 * （`0.x` 那条「0 以上都是 major」的规矩在 cargo 里不成立），把它挡掉等于让
 * `Cargo.lock` 永远停在一组老版本上。这一格仍然只是**候选**，合入走 CNB 门禁。
 *
 * @param {string} output 命令的 stdout（含 stderr 合并亦可）
 * @returns {CargoCandidate[]} 按 name 排序
 */
export function cargoCandidates(output) {
  /** @type {CargoCandidate[]} */
  const out = [];
  const re = /^\s*Updating\s+(?<name>[A-Za-z0-9_.-]+)\s+v(?<from>[^\s]+)\s+->\s+v(?<to>[^\s]+)\s*$/;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  for (const line of String(output ?? "").split(/\r?\n/)) {
    const m = re.exec(line);
    if (!m?.groups) {
      continue;
    }
    const { from, to, name } = m.groups;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    if (from === undefined || to === undefined || name === undefined || from === to) {
      continue;
    }
    out.push({ name, current: from, target: to });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * 候选 → 分组（推几条分支）。空组不出。
 * @param {{npm?: NpmCandidate[], cargo?: CargoCandidate[]}} input 两侧候选
 * @returns {UpdateGroup[]} 固定顺序：dev → prod → tauri(npm) → cargo
 */
export function groupCandidates(input) {
  /** @type {UpdateGroup[]} */
  const groups = [];
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const npm = Array.isArray(input?.npm) ? input.npm : [];
  const tauri = npm.filter((item) => item.name.startsWith("@tauri-apps/"));
  const rest = npm.filter((item) => !item.name.startsWith("@tauri-apps/"));
  const dev = rest.filter((item) => item.kind === "dev");
  const prod = rest.filter((item) => item.kind !== "dev");
  if (dev.length > 0) {
    groups.push({
      key: "pnpm-dev-deps",
      groupName: NPM_GROUPS.dev,
      kind: "npm",
      heading: "pnpm devDependencies（非 major）",
      candidates: dev,
    });
  }
  if (prod.length > 0) {
    groups.push({
      key: "pnpm-deps",
      groupName: NPM_GROUPS.prod,
      kind: "npm",
      heading: "pnpm 生产依赖（非 major）",
      candidates: prod,
    });
  }
  if (tauri.length > 0) {
    groups.push({
      key: "tauri-npm",
      groupName: NPM_GROUPS.tauri,
      kind: "npm",
      heading: "tauri（npm）",
      candidates: tauri,
    });
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const cargo = Array.isArray(input?.cargo) ? input.cargo : [];
  if (cargo.length > 0) {
    groups.push({
      key: "cargo-src-tauri",
      groupName: CARGO_GROUP,
      kind: "cargo",
      heading: "cargo（src-tauri）",
      candidates: cargo,
    });
  }
  return groups;
}

/**
 * 分支名的日期那一段：与排班同一天的那条分支共用一条 —— 同一周跑两遍不该出两条分支。
 *
 * 刻意**不带**更细的时间戳：这一格的语义是「这一周的候选」，两次跑覆盖同一条分支
 * （推送用 `--force`，幂等），而不是在平台上堆一串没人看的同名分支。
 *
 * @param {string} key 组键（`pnpm-deps` 等）
 * @param {string} date `YYYY-MM-DD`
 * @returns {string} `chore/deps-<key>-<date>`
 */
export function branchName(key, date) {
  return `chore/deps-${key}-${date}`;
}

/**
 * PR 标题（与 `pnpm ship` 的提交标题同形：`chore(deps): …`）。
 * @param {UpdateGroup} group 组
 * @param {string} date `YYYY-MM-DD`
 * @returns {string}
 */
export function prTitle(group, date) {
  const count = group.candidates.length;
  return `chore(deps): ${group.heading} ${String(count)} 项更新（${date}）`;
}

/**
 * 候选清单的表格行（Markdown）。
 * @param {Array<NpmCandidate | CargoCandidate>} candidates 候选
 * @returns {string[]}
 */
export function candidateRows(candidates) {
  return candidates.map(
    (item) => `| \`${item.name}\` | \`${item.current}\` | \`${item.target}\` |`,
  );
}

/**
 * 解析 `npm:` 别名依赖声明（`npm:<包名>@<范围>`）。
 * @param {string} spec 依赖声明串
 * @returns {{name: string, range: string} | null}
 */
export function parseAliasSpec(spec) {
  const m = /^npm:(?<name>(?:@[^/@]+\/)?[^@]+)@(?<range>.+)$/.exec(spec);
  if (!m?.groups) {
    return null;
  }
  const name = m.groups["name"] ?? "";
  const range = m.groups["range"] ?? "";
  return name === "" || range === "" ? null : { name, range };
}

/**
 * 把 npm 候选写进 package.json 的 dependencies / devDependencies。
 *
 * 匹配按依赖的**实际包名**而不是字段名：`pnpm outdated` 对别名依赖报的是包名，
 * 例如 `"@typescript/native": "npm:typescript@^7.0.2"` 报的是 `typescript`，
 * 直接按字段名找会误改同名的另一个别名（`typescript -> @typescript/typescript6`）。
 * 别名保留 `npm:<包名>@` 前缀，普通依赖保留原有的 `^` / `~` 前缀。
 *
 * @param {Record<string, unknown>} pkg package.json 对象（就地改写）
 * @param {Array<{name: string, target: string}>} candidates 本组候选
 * @returns {string[]} 实际改写的字段名（按字典序）
 */
export function applyNpmCandidates(pkg, candidates) {
  const changed = new Set();
  for (const field of ["dependencies", "devDependencies"]) {
    const bucket = asRecord(pkg[field]);
    if (!bucket) {
      continue;
    }
    for (const [fieldName, raw] of Object.entries(bucket)) {
      if (typeof raw !== "string") {
        continue;
      }
      const alias = parseAliasSpec(raw);
      const packageName = alias?.name ?? fieldName;
      const candidate = candidates.find((item) => item.name === packageName);
      if (!candidate) {
        continue;
      }
      if (alias) {
        const prefix = /^[\^~]/.exec(alias.range)?.[0] ?? "";
        bucket[fieldName] = `npm:${alias.name}@${prefix}${candidate.target}`;
      } else {
        const prefix = /^[\^~]/.exec(raw)?.[0] ?? "";
        bucket[fieldName] = `${prefix}${candidate.target}`;
      }
      changed.add(fieldName);
    }
  }
  return [...changed].sort();
}

/**
 * PR 正文。读数优先：每一格都带「怎么复现这条读数」的命令。
 * @param {{group: UpdateGroup, date: string, ghRepo?: string | undefined, runUrl?: string | undefined}} input 入参
 * @returns {string}
 */
export function prBody(input) {
  const { group, date } = input;
  const ghRepo = input.ghRepo ?? DEFAULT_GH_REPO;
  const runLine = input.runUrl ? `\n- 产出这一跑的 workflow：${input.runUrl}` : "";
  const verify =
    group.kind === "cargo"
      ? "- 复算：`cd src-tauri && cargo update --dry-run` 应为空（锁已对齐）\n" +
        "- 注意：`Cargo.lock` 的 diff 天然大，评审看**标题**与条数即可，别逐行读"
      : "- 复算：`pnpm install --frozen-lockfile && pnpm outdated` 应只剩 major 项\n" +
        "- 复算：`pnpm check:deps-freshness`（本地判据，与这一格分工不同，不互相替代）";
  return [
    `## ${group.heading} · ${group.candidates.length} 项`,
    "",
    "本 PR 由 `.github/workflows/dependency-updates.yml`（ISSUE #5425）自动出，**不自动合并** ——",
    "合入仍走 CNB 门禁与 `pnpm ship` 的判断。分组口径的唯一出处是仓库根 `renovate.json`。",
    "",
    "| 依赖 | 当前 | 目标 |",
    "| --- | --- | --- |",
    ...candidateRows(group.candidates),
    "",
    "## 自查",
    "",
    verify,
    "",
    "## 留痕",
    "",
    `- 排班日：${date}（Asia/Shanghai）${runLine}`,
    `- 镜像仓：\`${ghRepo}\`；落点：CNB \`moon-read/comfy-app-t3\`（这一格的候选 PR 落在**源库**，`,
    "  不落镜像仓 —— 镜像仓是单向跟住的，那边的 PR 合不回 CNB）",
  ].join("\n");
}

/**
 * 失败单标题的稳定前缀：去重与检索只认这一段，动态原因放在括号里。
 */
export const BLOCKED_ISSUE_TITLE_PREFIX = "dependency-updates: 候选 PR 开不出来";

/** 失败单统一标签。 */
export const BLOCKED_ISSUE_LABEL = "dependencies";

/**
 * 这组失败原因里是否包含「CNB 令牌缺席」。
 * @param {string[]} reasons 失败原因
 * @returns {boolean}
 */
export function isTokenMissingReason(reasons) {
  return reasons.some((reason) => reason.includes("CNB_TOKEN") && reason.includes("缺席"));
}

/**
 * 失败单标题：按实际失败原因生成，不写死「缺 CNB 侧令牌」。
 * @param {string[]} reasons 失败原因
 * @returns {string}
 */
export function blockedIssueTitle(reasons) {
  if (isTokenMissingReason(reasons)) {
    return `${BLOCKED_ISSUE_TITLE_PREFIX}（缺 CNB 侧令牌）`;
  }
  const first =
    reasons
      .map((reason) =>
        String(reason)
          .replaceAll(/[`\r\n]+/g, " ")
          .replaceAll(/\s+/g, " ")
          .trim(),
      )
      .find((reason) => reason !== "") ?? "";
  if (first === "") {
    return BLOCKED_ISSUE_TITLE_PREFIX;
  }
  const chars = [...first];
  const summary = chars.length > 32 ? `${chars.slice(0, 32).join("")}…` : first;
  return `${BLOCKED_ISSUE_TITLE_PREFIX}（${summary}）`;
}

/**
 * 在 open issue 列表里找出同族失败单（标题前缀匹配且不是 PR）。
 * @param {unknown} raw GitHub issues 列表 JSON
 * @returns {{number: number, title: string} | null}
 */
export function findBlockedIssue(raw) {
  if (!Array.isArray(raw)) {
    return null;
  }
  for (const item of raw) {
    const record = asRecord(item);
    if (!record || record["pull_request"] !== undefined) {
      continue;
    }
    const number = Number(record["number"]);
    const title = String(record["title"] ?? "");
    if (Number.isFinite(number) && number > 0 && title.startsWith(BLOCKED_ISSUE_TITLE_PREFIX)) {
      return { number, title };
    }
  }
  return null;
}

/**
 * 「没能开 PR」那条单的正文（内置 token 的落点）。
 * @param {{reasons: string[], runUrl?: string | undefined}} input 缺席原因
 * @returns {string}
 */
export function blockedIssueBody(input) {
  const tokenMissing = isTokenMissingReason(input.reasons);
  const rootCause = tokenMissing
    ? [
        "这一格要在 **CNB 源库**开分支与 PR，而 GitHub 托管 runner 上能拿到的两枚身份都不是那件事的执行者：",
        "内置 `GITHUB_TOKEN` 只对镜像仓有效；镜像令牌缺 `repo-pr:rw` 时同样开不出 PR。",
      ]
    : [
        "这一格在 CNB 源库开分支 / 开 PR 的过程中失败，具体失败点见上方「当场读数」。",
        "同一族失败单按标题前缀去重：再次失败会追加评论到已有 open 单，不再重复建单。",
      ];
  const expectation = tokenMissing
    ? [
        "在镜像仓配一枚 GitHub secret `CNB_MIRROR_TOKEN`（可复用现有的 `CNB_ISSUE_TOKEN`），",
        "其 CNB 侧权限面 = `repo-code:rw`（推 refs）+ `repo-pr:rw`（开 PR）。",
        "配好之后重跑一次 workflow，那一跑会自己变成绿的。",
      ]
    : [
        "按上方「当场读数」逐条修复失败点后重跑 workflow（手动 `workflow_dispatch` 或下一次周一排班）。",
        "同一族失败会落回已有 open 单追加评论；成功开出候选 PR 后本单可以关闭。",
      ];
  return [
    "## 症状",
    "",
    "`.github/workflows/dependency-updates.yml`（每周一次的依赖升级候选）跑不起来。",
    "",
    "## 当场读数",
    "",
    ...input.reasons.map((reason) => `- ${reason}`),
    ...(input.runUrl ? ["", `- 这一跑：${input.runUrl}`] : []),
    "",
    "## 根因",
    "",
    ...rootCause,
    "",
    "## 期望",
    "",
    ...expectation,
  ].join("\n");
}
