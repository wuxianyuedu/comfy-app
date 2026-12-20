import { COVERAGE_THRESHOLDS as COVERAGE_THRESHOLDS_FIRST } from "./thresholds-files-parts.mjs";
import { COVERAGE_THRESHOLDS as COVERAGE_THRESHOLDS_SECOND } from "./thresholds-files-parts-2.mjs";

/** 覆盖率门槛表（**纯数据**，自 vitest.config.ts 抽离）：vitest.config.ts 只做装配，
 * 数字的登记、口径（§11.7 / §18.6 的「只升不降 + 实测值向下取整到 5 的倍数」）与
 * 「每条门槛都要落到真实文件」的判据（tests/coverage-targets-exist.test.ts）不变。
 * 分片只按长度门禁落点，键与数值的语义跨片一致。
 * ⚠️ include ⇄ thresholds 是**两处同批改**的成对清单：只写一边 = 门槛静默失效。
 * 数据按长度门禁分三份存放（本文件合并两条分片），新增条目进任一分片都行（键语义不变），
 * 别为省一次查找把它们合并回去。 */
export const COVERAGE_THRESHOLDS = {
  ...COVERAGE_THRESHOLDS_FIRST,
  ...COVERAGE_THRESHOLDS_SECOND,
};
