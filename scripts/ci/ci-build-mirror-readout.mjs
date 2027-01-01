/**
 * `ci-build-mirror-readout.mjs` —— 「红在 GitHub 镜像同步那格」的**成因分型**。
 *
 * 平台只看退出码非零，三态里的 exit 2（没结论）与 exit 1（有事实是红的）都会把这一格
 * 记成 status=error；`ship --diagnose` 若只按平台读数念，会把一次远端回读超时读成
 * 「这次改动有问题」。本模块从那一格自己念过的结论行里区分：
 *
 *   · `readback-no-fact` —— 镜像已推，但推送后回读没通（exit 2）：测量缺失，不是判据红，
 *     重跑即可；
 *   · `fact-red` —— 脚本判出的红（exit 1：回读不符 / LFS 失败 / 派发被拒等事实不对）；
 *   · `other-no-fact` —— 其它按三态退 2 的没结论（前提缺失 / 推送没通 / 派发网络层等）；
 *   · `unknown` —— 正文为空或看不到结论行，不下结论。
 *
 * 它只改 `--diagnose` 的措辞与下一动作提示，不改 `classifyBuildOutcome` 的判决与退码：
 * 红格仍是红格，三态映射仍只有脚本退码那一份。
 */
/** 主列 PR 镜像格在 `.cnb.yml` 里的格名。 */
export const MIRROR_STAGE_NAME = "GitHub 镜像同步";

const MIRROR_PREFIX = String.raw`\[mirror(?:-master)?\]`;
const READBACK_NO_FACT_LINE = new RegExp(`${MIRROR_PREFIX}\\s*结论：exit 2\\s*——\\s*回读没通`, "u");
const FACT_RED_LINE = new RegExp(`${MIRROR_PREFIX}\\s*结论：exit 1\\s*——`, "u");
const ANY_NO_FACT_LINE = new RegExp(`${MIRROR_PREFIX}\\s*结论：exit 2\\s*——`, "u");

/**
 * 把镜像格的正文分成四类成因。
 *
 * @param {{text: string}} io 那一格的日志正文（`normalizeStageContent` 之后）
 * @returns {"readback-no-fact" | "fact-red" | "other-no-fact" | "unknown"}
 */
export function mirrorReadbackKind({ text }) {
  const body = text;
  if (body.trim() === "") {
    return "unknown";
  }
  if (READBACK_NO_FACT_LINE.test(body)) {
    return "readback-no-fact";
  }
  if (FACT_RED_LINE.test(body)) {
    return "fact-red";
  }
  if (ANY_NO_FACT_LINE.test(body)) {
    return "other-no-fact";
  }
  return "unknown";
}

/**
 * 镜像格成因分型的 `--diagnose` 读数（纯函数，逐条可钉）。
 *
 * @param {{kind: "readback-no-fact" | "fact-red" | "other-no-fact" | "unknown"}} io
 * @returns {string[]} 逐行读数（`unknown` 时为空：没正文就不编）
 */
export function mirrorReadbackLines({ kind }) {
  const tag = "[build-readout]";
  if (kind === "readback-no-fact") {
    return [
      `${tag}   这一格是**回读没通**（脚本按三态退 2：远端到没到没结论），**不是内容判据红**`,
      `${tag}   镜像推送后回读没拿到回话（超时 / egress 断流）⇒ 测量缺失，不是这次改动有问题`,
      `${tag}   下一动作：不改代码，网络恢复后重跑 \`pnpm ship --rerun-ci\`（推空提交重新派生流水线）`,
    ];
  }
  if (kind === "fact-red") {
    return [
      `${tag}   这一格是脚本判出的**事实红**（exit 1：有事实不对），不是回读超时的测量缺失 ⇒ 按上面 wire / LFS 结论处置`,
    ];
  }
  if (kind === "other-no-fact") {
    return [
      `${tag}   这一格脚本按三态退 2（**没结论**），不是内容判据红 ⇒ 按上面那行原因处置（前提 / 网络恢复后重试）`,
    ];
  }
  return [];
}
