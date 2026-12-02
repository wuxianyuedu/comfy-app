/**
 * QC 报告与返修队列的共用出口（ISSUE #5505）：生视频质检（G-QA-VID）与硬一致性门禁
 * （G-QA-CONS）共用同一份「失败 / 没量到 / 通过」三档形状。判据各自产出 QcReport，
 * 本文件只做归类，不放任何一侧的阈值或解码逻辑。
 */
export type QcItem<C extends string = string> = {
  code: C;
  detail: string;
  level: "error";
};

export type QcReport<C extends string = string> = {
  items: Array<QcItem<C>>;
  /** 没量到的项：既不绿灯也不红灯，给可读出口让人补评测。 */
  unmeasured: Array<string>;
};

export type QcQueue<C extends string = string> = {
  failed: Array<{ codes: Array<C>; shotId: string }>;
  passed: Array<string>;
  unmeasured: Array<string>;
};

/** 有失败项才算不过；只有「没量到」时不阻断，但要给人补评测的出口。 */
export function hasQcFailure(report: QcReport): boolean {
  return report.items.length > 0;
}

/** 按报告归类三档；失败优先于没量到，没量到优先于通过。 */
export function groupQcReports<C extends string>(
  rows: ReadonlyArray<{ id: string; report: QcReport<C> }>,
): QcQueue<C> {
  const failed: Array<{ codes: Array<C>; shotId: string }> = [];
  const unmeasured: Array<string> = [];
  const passed: Array<string> = [];
  for (const row of rows) {
    const { items, unmeasured: missing } = row.report;
    if (items.length > 0) {
      failed.push({ codes: items.map((item) => item.code), shotId: row.id });
    } else if (missing.length > 0) {
      unmeasured.push(row.id);
    } else {
      passed.push(row.id);
    }
  }
  return { failed, passed, unmeasured };
}
