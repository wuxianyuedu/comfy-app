/**
 * tests/helpers/oxlint-probe.ts —— 「规则条目 ⇄ 真 oxlint 行为」的最小探针共享地基。
 *
 * #2777 / #3157 起 eslint 退役，判据的行为验证改由**真 CLI** 承担（此前用 eslint 的
 * `Linter` 跑最小片段）。做法：把入参规则写进临时配置、样本写进临时目录、跑一次
 * `oxlint -f json`，返回「文件名 → 诊断文案」。配置里只开 jsPlugin `eslint-js`、
 * 其余类别全关，避免默认规则制造噪声。跑完即删，不留缓存。
 *
 * 「配置住在仓库内 + 写前确保父目录存在 + 跑一次真 CLI」三件事只在这里写一次：
 * 三处探针（本文件的 `probeRules`、`oxlint-policy-rules.test.ts`、
 * `oxlint-jsplugin-rules.test.ts`）统一走 `probeConfigPath` / `writeProbeConfig` /
 * `runProbe`，冷装 `.cache` 缺失时不会再各中一次。
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { isRecord, isUnknownArray } from "~/lib/is-record";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** oxlint JSON 报告的 diagnostics 守卫（B5 清账）：filename / message 都可选串。 */
function isDiagnostics(value: unknown): value is Array<{ filename?: string; message?: string }> {
  return (
    isUnknownArray(value) &&
    value.every(
      (d) =>
        isRecord(d) &&
        (d["filename"] === undefined || typeof d["filename"] === "string") &&
        (d["message"] === undefined || typeof d["message"] === "string"),
    )
  );
}

const OXLINT_BIN = path.join(ROOT, "node_modules", "oxlint", "bin", "oxlint");
/** 探针配置必须住在仓库内：`jsPlugins` 的 specifier 按**配置所在目录**解析。 */
export const CACHE_DIR = path.join(ROOT, "node_modules", ".cache");

/** 探针配置的统一落点：只在仓库内 `.cache` 下，不许挪到仓外临时目录。 */
export function probeConfigPath(name: string): string {
  return path.join(CACHE_DIR, name);
}

/** 写探针配置：父目录不存在时先建（冷装检出的 `.cache` 还没生成），这一处只写一次。
 *  `cacheDir` 只为隔离测试而留，生产调用点一律用默认的 `CACHE_DIR`。 */
export function writeProbeConfig(
  probePath: string,
  body: string,
  cacheDir: string = CACHE_DIR,
): void {
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(probePath, body, "utf8");
}

/** 跑一次 oxlint，返回「文件名 → 诊断文案」的映射。 */
export function runProbe(probeConfig: string, fixtures: Array<string>): Map<string, Array<string>> {
  const r = spawnSync(
    process.execPath,
    [OXLINT_BIN, "--config", probeConfig, "-f", "json", ...fixtures],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  if (!r.stdout) {
    throw new Error(`oxlint 探针没输出 JSON（exit ${String(r.status)}）：${r.stderr}`);
  }

  const reportParsed: unknown = JSON.parse(r.stdout);
  const diagnostics: unknown = isRecord(reportParsed) ? reportParsed["diagnostics"] : [];
  if (!isDiagnostics(diagnostics)) {
    throw new Error(`oxlint 探针的 JSON 报告形状变了：${r.stdout.slice(0, 200)}`);
  }
  const map = new Map<string, Array<string>>();
  for (const diag of diagnostics) {
    const name = path.basename(diag.filename ?? "");
    const list = map.get(name) ?? [];
    list.push(diag.message ?? "");
    map.set(name, list);
  }
  return map;
}

/** 探针只判入参那几条，默认类别一律关掉。 */
const OFF_CATEGORIES = {
  correctness: "off",
  suspicious: "off",
  perf: "off",
  style: "off",
  restriction: "off",
  nursery: "off",
  pedantic: "off",
};

/**
 * 用真 oxlint 跑一组样本；同一次调用内所有样本共付一份配置求值。
 *
 * @param rules 规则名 → 条目（与判决配置里的形状相同）
 * @param samples 文件名（含扩展名）→ 源码
 * @returns 「文件名 → 诊断文案」；没命中的文件不在映射里
 */
export function probeRules(
  rules: Record<string, unknown>,
  samples: Record<string, string>,
): Map<string, Array<string>> {
  const dir = mkdtempSync(path.join(tmpdir(), "oxlint-probe-"));
  const probeConfig = probeConfigPath(`${path.basename(dir)}.config.mjs`);
  try {
    const body = {
      categories: OFF_CATEGORIES,
      jsPlugins: [{ name: "eslint-js", specifier: "oxlint-plugin-eslint" }],
      rules,
    };
    writeProbeConfig(probeConfig, `export default ${JSON.stringify(body, null, 2)};\n`);

    const fixtures: Array<string> = [];
    for (const [name, code] of Object.entries(samples)) {
      const file = path.join(dir, name);
      writeFileSync(file, code, "utf8");
      fixtures.push(file);
    }

    return runProbe(probeConfig, fixtures);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(probeConfig, { force: true });
  }
}
