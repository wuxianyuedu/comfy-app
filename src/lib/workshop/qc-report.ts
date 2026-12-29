/**
 * QC 报告与返修队列的共用出口：生视频质检（G-QA-VID）与硬一致性门禁
 * （G-QA-CONS）共用同一份「失败 / 没量到 / 未实现 / 通过」形状。判据各自产出 QcReport，
 * 本文件只做归类，不放任何一侧的阈值或解码逻辑。
 */

/** 「没量到」是临时缺数据，「未实现」是压根没有评测器；文案前缀是两档的唯一分界。 */
export const QC_UNIMPLEMENTED_PREFIX = "未实现：";

export type QcItem<C extends string = string> = {
  code: C;
  detail: string;
  level: "error";
};

export type QcReport<C extends string = string> = {
  items: Array<QcItem<C>>;
  /** 尚未接评测器的维度 / 锚点：结构性缺口，与「没量到」分开表达，不冒充通过。 */
  unimplemented?: Array<string>;
  /** 没量到的项：既不绿灯也不红灯，给可读出口让人补评测。 */
  unmeasured: Array<string>;
};

export type QcQueue<C extends string = string> = {
  failed: Array<{ codes: Array<C>; shotId: string }>;
  passed: Array<string>;
  /** 未实现维度不记通过，也不记返修；只提示能力边界。 */
  unimplemented: Array<string>;
  /** 全队列去重后的「未实现」说明，供面板展示能力边界。 */
  unimplementedLabels: Array<string>;
  unmeasured: Array<string>;
};

/** 有失败项才算不过；只有「没量到」时不阻断，但要给人补评测的出口。 */
export function hasQcFailure(report: QcReport): boolean {
  return report.items.length > 0;
}

/** 按报告归类四档；失败优先于没量到，没量到优先于未实现，未实现优先于通过。 */
export function groupQcReports<C extends string>(
  rows: ReadonlyArray<{ id: string; report: QcReport<C> }>,
): QcQueue<C> {
  const failed: Array<{ codes: Array<C>; shotId: string }> = [];
  const unmeasured: Array<string> = [];
  const unimplemented: Array<string> = [];
  const passed: Array<string> = [];
  const labels = new Set<string>();
  for (const row of rows) {
    const { items, unmeasured: missing, unimplemented: absent } = row.report;
    for (const label of absent ?? []) {
      labels.add(label);
    }
    if (items.length > 0) {
      failed.push({ codes: items.map((item) => item.code), shotId: row.id });
    } else if (missing.length > 0) {
      unmeasured.push(row.id);
    } else if ((absent ?? []).length > 0) {
      unimplemented.push(row.id);
    } else {
      passed.push(row.id);
    }
  }
  return {
    failed,
    passed,
    unimplemented,
    unimplementedLabels: [...labels].sort(),
    unmeasured,
  };
}
