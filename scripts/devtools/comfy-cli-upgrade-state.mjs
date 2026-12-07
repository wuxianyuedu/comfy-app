/**
 * comfy-cli 升级状态的**读数与节流**（ISSUE #6217 从 `setup-comfy-cli-venv.mjs` 拆出 ——
 * 那份文件在加 PyPI 镜像时越过 oxlint 的 400 行硬闸，按 §12.6 / §12.12 把这一簇
 * 「纯状态 + 纯派生」切出来；判据不变，只是换了住处）。
 *
 * 产物：`run/comfy-cli-upgrade-check.json`（{ last_check_at, installed, latest }）。
 * 解释器版本下限仍只有一处定义：`scripts/ci/ci-env-probe.mjs` 的 `PYTHON_MIN_VERSION`。
 */
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/* ROOT 在这里独立推导（不回引 setup 主文件 —— 反向 import 会成环，ESM 循环里
 * const 会在 TDZ 上炸）。两行推导与主文件同款。 */
const ROOT = path.resolve(import.meta.dirname, "..", "..");

const RunDir = path.join(ROOT, "run");
const UpgradeStateFile = path.join(RunDir, "comfy-cli-upgrade-check.json");

/** 最新版检查的最小间隔（小时）：启动是高频动作，没必要每次都联网问 PyPI。 */
export const UpgradeCheckIntervalHours = 24;

/** 版本号逐段比（非数字段退回字符串序 —— PyPI 上带后缀的版号走的就是那一支）。
 *
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
export function compareVersions(left, right) {
  const pa = left.split(/[.+-]/);
  const pb = right.split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const na = Math.trunc(Number(pa[i] ?? "0"));
    const nb = Math.trunc(Number(pb[i] ?? "0"));
    if (Number.isNaN(na) || Number.isNaN(nb)) {
      return (pa[i] ?? "").localeCompare(pb[i] ?? "");
    }
    if (na !== nb) {
      return na - nb;
    }
  }
  return 0;
}

function readUpgradeState() {
  try {
    return JSON.parse(readFileSync(UpgradeStateFile, "utf8"));
  } catch {
    return null;
  }
}

/** 记下这次检查的时刻与两端版号（节流读的就是这一份）。
 *
 * @param {string} installed
 * @param {string} latest
 */
export function saveUpgradeState(installed, latest) {
  try {
    mkdirSync(RunDir, { recursive: true });
    writeFileSync(
      UpgradeStateFile,
      JSON.stringify({
        last_check_at: new Date().toISOString(),
        installed,
        latest,
      }),
      "utf8",
    );
  } catch {
    /* 节流状态写失败不影响主流程 */
  }
}

/** 距上次检查是否已到最小间隔（`--force` 直接放行）。
 *
 * @param {boolean} force
 * @returns {boolean}
 */
export function upgradeCheckDue(force) {
  if (force) {
    return true;
  }
  const state = readUpgradeState();
  if (!state?.last_check_at) {
    return true;
  }
  const last = Date.parse(state.last_check_at);
  if (Number.isNaN(last)) {
    return true;
  }
  return Date.now() - last >= UpgradeCheckIntervalHours * 3_600_000;
}

/** 升级节流状态文件是否存在（测试与探针用；不读内容）。 */
export function upgradeStateFileExists() {
  return existsSync(UpgradeStateFile);
}
