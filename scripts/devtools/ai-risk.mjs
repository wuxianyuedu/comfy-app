/**
 * ai-risk.mjs —— AI 任务风险分级规则与审批矩阵。
 *
 * 纯函数模块：按计划改动路径推断 R0..R3，供 ai:task 写入合同；不读写文件、不判门禁。
 */
export const RISKS = Object.freeze(["R0", "R1", "R2", "R3"]);
export const APPROVAL = Object.freeze({
  R0: "auto",
  R1: "auto-after-green",
  R2: "human-approval",
  R3: "human-per-action",
});

/**
 * @param {string} risk
 * @returns {string}
 */
export function approvalFor(risk) {
  if (risk === "R0") {
    return APPROVAL.R0;
  }
  if (risk === "R1") {
    return APPROVAL.R1;
  }
  if (risk === "R2") {
    return APPROVAL.R2;
  }
  return APPROVAL.R3;
}

/** @param {string} value */
export function toPosix(value) {
  return value.replaceAll("\\", "/").replace(/^\.\//, "");
}

/**
 * 单路径风险判定：越靠前越严格。
 *
 * @param {string} rawPath
 * @returns {{risk: string, reason: string}}
 */
export function classifyPath(rawPath) {
  const p = toPosix(rawPath);
  if (/(?:^|\/)\.env(?:$|\.)/.test(p) || /(?:^|\/)(?:secrets?|credentials?)(?:\/|\.|$)/i.test(p)) {
    return { risk: "R3", reason: "密钥 / 凭据 / 环境变量文件" };
  }
  if (/(?:^|\/)(?:auth|permissions?)(?:\/|\.|$)/i.test(p) || /\.(?:pem|key)$/i.test(p)) {
    return { risk: "R3", reason: "权限 / 鉴权 / 私钥变更" };
  }
  if (/(?:^|\/)(?:release|publish)(?:\/|\.|$)/i.test(p)) {
    return { risk: "R3", reason: "发布 / 外发动作" };
  }
  if (
    p === "package.json" ||
    p === "pnpm-lock.yaml" ||
    p === "pnpm-workspace.yaml" ||
    p.startsWith("drizzle/") ||
    p.startsWith("src/lib/db/") ||
    p.startsWith("src-tauri/") ||
    p.startsWith(".github/") ||
    p === ".cnb.yml" ||
    p.startsWith("scripts/build/") ||
    p.startsWith("scripts/ship/") ||
    p.startsWith("scripts/ci/") ||
    p.startsWith(".githooks/") ||
    p.startsWith("src/app/api/") ||
    /(?:^|\/)[^/]*[-_]client\.ts$/.test(p)
  ) {
    return { risk: "R2", reason: "公共 API / 数据层 / 构建发布 / 外部集成面" };
  }
  if (
    p.endsWith(".md") ||
    p.startsWith("docs/") ||
    p.startsWith("tests/") ||
    p.startsWith("e2e/") ||
    p.startsWith("changelog.d/") ||
    p.startsWith(".storybook/") ||
    /\.stories\./.test(p)
  ) {
    return { risk: "R0", reason: "文档 / 测试 / 示例等可逆改动" };
  }
  return { risk: "R1", reason: "普通源码 / 工程脚本改动" };
}

/**
 * 按声明路径推断风险；无路径默认 R1，有更高风险路径时取最高。
 *
 * @param {string[]} rawPaths
 * @returns {{risk: string, reasons: string[]}}
 */
export function inferRisk(rawPaths) {
  const paths = rawPaths.map(toPosix).filter(Boolean);
  if (paths.length === 0) {
    return { risk: "R1", reasons: ["未声明计划改动路径，默认 R1"] };
  }
  let maxRank = 0;
  /** @type {string[]} */
  let reasons = [];
  for (const p of paths) {
    const hit = classifyPath(p);
    const rank = RISKS.indexOf(hit.risk);
    if (rank > maxRank) {
      maxRank = rank;
      reasons = [`${p} ⇒ ${hit.risk}（${hit.reason}）`];
    } else if (rank === maxRank) {
      reasons.push(`${p} ⇒ ${hit.risk}（${hit.reason}）`);
    }
  }
  return { risk: RISKS[maxRank] ?? "R1", reasons };
}
