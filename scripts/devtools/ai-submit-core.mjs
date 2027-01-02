/**
 * ai-submit-core.mjs —— AI 提交闭环的纯逻辑：风险审批门、提交前校验、PR 正文与 ship 参数。
 *
 * 所有函数只吃入参与本地 git 只读查询，不写账本、不调 ship；CLI 编排在 ai-submit.mjs。
 */
import { gitText } from "../lib/git.mjs";
import { globToRegExp } from "./ai-rules.mjs";
import { inferRisk } from "./ai-risk.mjs";

/** @type {Record<string, number>} */
const RISK_RANK = { R0: 0, R1: 1, R2: 2, R3: 3 };

/**
 * 纯函数审批门：按风险级别判断能否提交、是否自动合并、还缺哪些人工材料。
 *
 * @param {string} risk
 * @param {{humanApproved?: boolean, rollback?: string, confirmR3?: boolean}} options
 * @returns {{ok: boolean, autoMerge: boolean, requiresHuman: boolean, problems: string[]}}
 */
export function riskGate(risk, options = {}) {
  if (!(risk in RISK_RANK)) {
    return {
      ok: false,
      autoMerge: false,
      requiresHuman: true,
      problems: [`未知风险级别：${risk}`],
    };
  }
  const rollback = String(options.rollback ?? "").trim();
  const humanApproved = options.humanApproved === true;
  if (risk === "R0" || risk === "R1") {
    return { ok: true, autoMerge: true, requiresHuman: false, problems: [] };
  }
  const problems = [];
  if (risk === "R2") {
    if (!humanApproved) {
      problems.push("R2 需要人工批准：补充 --human-approved");
    }
    if (rollback === "") {
      problems.push("R2 需要回滚或特性开关说明：补充 --rollback <说明>");
    }
    return { ok: problems.length === 0, autoMerge: false, requiresHuman: true, problems };
  }
  if (!humanApproved) {
    problems.push("R3 需要逐动作人工批准：补充 --human-approved");
  }
  if (options.confirmR3 !== true) {
    problems.push("R3 需要逐动作确认：补充 --confirm-r3");
  }
  if (rollback === "") {
    problems.push("R3 需要回滚说明：补充 --rollback <说明>");
  }
  return { ok: problems.length === 0, autoMerge: false, requiresHuman: true, problems };
}

/**
 * 判断单个路径是否命中合同允许的 glob。
 *
 * @param {string} pattern
 * @param {string} file
 * @returns {boolean}
 */
export function pathAllowed(pattern, file) {
  const normalized = file.replaceAll("\\", "/");
  return globToRegExp(pattern).test(normalized);
}

/**
 * 纯函数提交前校验：路径范围、实际风险、最新验证证据与风险审批。
 *
 * @param {{contract: Record<string, unknown>, changedPaths: string[],
 *   events: Array<Record<string, unknown>>,
 *   options?: {humanApproved?: boolean, rollback?: string, confirmR3?: boolean}}} input
 * @returns {{ok: boolean, code: number, problems: string[], risk: string,
 *   approvedRisk: string, autoMerge: boolean, inferredRisk: string,
 *   outOfScope: string[], latestVerification: string | null}}
 */
export function validateSubmit(input) {
  const contract = input.contract;
  const options = input.options ?? {};
  const risk = String(contract["risk"] ?? "R1");
  const problems = [];
  const changed = [
    ...new Set(input.changedPaths.map((p) => p.replaceAll("\\", "/")).filter(Boolean)),
  ];
  if (changed.length === 0) {
    problems.push("没有可提交的改动");
  }
  const allowedRaw = Array.isArray(contract["allowedPaths"])
    ? contract["allowedPaths"].map(String)
    : ["**"];
  const allowed = allowedRaw.length > 0 ? allowedRaw : ["**"];
  const outOfScope = allowed.includes("**")
    ? []
    : changed.filter((file) => !allowed.some((pattern) => pathAllowed(pattern, file)));
  if (outOfScope.length > 0) {
    problems.push(`改动超出合同允许路径：${outOfScope.join(" / ")}`);
  }
  const inferred = inferRisk(changed).risk;
  if ((RISK_RANK[inferred] ?? 1) > (RISK_RANK[risk] ?? 1)) {
    problems.push(`实际改动风险 ${inferred} 高于合同声明 ${risk}，请先更新合同`);
  }
  let latestVerification = null;
  for (const event of input.events) {
    if (event["type"] === "verification") {
      latestVerification = String(event["result"] ?? "");
    }
  }
  if (latestVerification !== "pass") {
    problems.push(
      latestVerification === null
        ? "账本里没有本地验证记录，先运行 pnpm ai:verify --json"
        : `最新本地验证结果是 ${latestVerification}，先跑绿再提交`,
    );
  }
  const gate = riskGate(risk, options);
  problems.push(...gate.problems);
  const code = problems.length === 0 ? 0 : 2;
  return {
    ok: code === 0,
    code,
    problems,
    risk,
    approvedRisk: risk,
    autoMerge: gate.autoMerge,
    inferredRisk: inferred,
    outOfScope,
    latestVerification,
  };
}

/**
 * 由合同与证据生成 PR 正文；人写部分只来自合同字段与账本事实。
 *
 * @param {{contract: Record<string, unknown>, changedPaths: string[],
 *   events: Array<Record<string, unknown>>, handle: string,
 *   rollback?: string}} input
 * @returns {string}
 */
export function buildPrBody(input) {
  const contract = input.contract;
  const acceptance = Array.isArray(contract["acceptance"])
    ? contract["acceptance"].map(String)
    : [];
  const nonGoals = Array.isArray(contract["nonGoals"]) ? contract["nonGoals"].map(String) : [];
  const risk = String(contract["risk"] ?? "R1");
  const approval = String(contract["approval"] ?? "");
  const lines = [
    `**[评论人：${input.handle}]**`,
    "",
    "## 变更说明",
    "",
    String(contract["goal"] ?? ""),
    "",
    "## 验收项",
    "",
  ];
  if (acceptance.length === 0) {
    lines.push(`- [x] 目标达成：${String(contract["goal"] ?? "")}`);
  } else {
    for (const item of acceptance) {
      lines.push(`- [x] ${item}`);
    }
  }
  lines.push("", "## 验证证据", "");
  let verifications = 0;
  let passed = 0;
  for (const event of input.events) {
    if (event["type"] === "verification") {
      verifications += 1;
      if (event["result"] === "pass") {
        passed += 1;
      }
    }
  }
  lines.push(`- 本地验证：共 ${verifications} 次，通过 ${passed} 次（最近一次 pass）`);
  lines.push(`- 改动面：${input.changedPaths.length} 个路径`);
  for (const file of input.changedPaths.slice(0, 20)) {
    lines.push(`  - \`${file}\``);
  }
  if (input.changedPaths.length > 20) {
    lines.push(`  - …另有 ${input.changedPaths.length - 20} 个路径`);
  }
  lines.push("", "## 风险与回滚", "");
  lines.push(`- 风险级别：${risk}（${approval}）`);
  lines.push(`- 回滚说明：${input.rollback?.trim() || "按合并提交整体 revert；未改数据结构"}`);
  if (nonGoals.length > 0) {
    lines.push("", "## 非目标", "");
    for (const item of nonGoals) {
      lines.push(`- ${item}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * 生成提交信息：首行标题，正文写任务号、风险与验证摘要。
 *
 * @param {Record<string, unknown>} contract
 * @param {string} title
 * @returns {string}
 */
export function buildCommitMessage(contract, title) {
  const taskId = String(contract["taskId"] ?? "");
  const risk = String(contract["risk"] ?? "R1");
  const lines = [
    title,
    "",
    `任务：${taskId}（风险 ${risk}）`,
    `目标：${String(contract["goal"] ?? "")}`,
    "验证：本地 ai:verify 通过，证据见 PR 正文",
    "",
  ];
  return lines.join("\n");
}

/**
 * 读取当前工作树的改动路径：相对合同基线已修改的 + 未跟踪的。
 *
 * @param {string} root
 * @param {string | null} baseSha
 * @returns {string[]}
 */
export function listChangedPaths(root, baseSha) {
  const base = baseSha ?? "HEAD";
  const diff = gitText(["-c", "core.quotePath=false", "diff", "--name-only", base, "--"], {
    cwd: root,
  });
  const untracked = gitText(
    ["-c", "core.quotePath=false", "ls-files", "--others", "--exclude-standard"],
    { cwd: root },
  );
  const out = new Set();
  for (const source of [diff, untracked]) {
    if (!source.ok) {
      continue;
    }
    for (const line of source.out.split(/\r?\n/)) {
      const file = line.trim().replaceAll("\\", "/");
      if (file !== "" && !file.startsWith(".workbuddy/") && !file.startsWith(".tmp/")) {
        out.add(file);
      }
    }
  }
  return [...out].sort();
}

/**
 * 计算要调用的 ship 参数（纯函数，便于用例验证红线）。
 *
 * @param {{changedPaths: string[], messageFile: string, bodyFile: string, title: string,
 *   autoMerge: boolean, issue: number | null}} input
 * @returns {string[]}
 */
export function buildShipArgs(input) {
  const args = [];
  for (const file of input.changedPaths) {
    args.push("--add", file);
  }
  args.push("--message-file", input.messageFile, "--pr-body-file", input.bodyFile);
  if (input.title !== "") {
    args.push("--title", input.title);
  }
  if (input.autoMerge) {
    args.push("--mode", "auto");
    if (input.issue !== null) {
      args.push(String(input.issue));
    }
  }
  return args;
}
