"use client";
/**
 * 「数据存放位置」总表 —— 把登记本体按数据种类分组铺开，每一行说清三件事：
 * 这一类数据叫什么、存在哪（那枚带图标的徽标 + 具体落点）、迁移时怎么搬
 * （ISSUE #3625）。
 *
 * 徽标与各处的单点徽标是**同一件东西**（`DataLocationBadge`）—— 总表不另画一套图标，
 * 否则「总表说数据库、界面说本机文件」这种事迟早发生。
 *
 * 落点那一句按等宽字体渲染（它是路径 / 表名这类标识符），迁移那一句是散文 ——
 * 两档字不混：前者是「东西在哪」，后者是「怎么操作」。
 *
 * 总表按**当前运行形态**铺（ISSUE #5450）：分发形态（standalone）下没有项目代码库，
 * 那些落点连「怎么搬」都不成立 —— 整行不出现，也不留空节（`repo-file` 那几项在这里
 * 不只是图标不该出现，是那一行本身就没有对象）。
 *
 * ⚠️ 形态由调用方经 `format` 传进来（ISSUE #5472 / 规范 17 §17.3.1）：本件**不持有 IO**，
 * 与 `DataLocationBadge` 同一条口径。要形态的那一步（`useRuntimeFormat()`）留在宿主
 * 容器 `app/(main)/settings/components/DataLocationSection` 里 —— 组件体自己取数的
 * 形状由 `check-passive-view-io.cjs` 硬闸拦，且本件被用例直接渲染时不挂 Provider，
 * `useTRPC()` 会当场抛。`format` 省略 = 「这一处不按形态收」，与 `isDataLocationVisible`
 * 同口径：全部画出来。
 */
import { SETTINGS_ROW_CLASS } from "~/components/ui/settings-card";
import {
  listDataLocationGroups,
  type DataLocationRunFormat,
} from "~/lib/data-location/data-locations";
import { DataLocationBadge } from "./DataLocationBadge";

export const DataLocationOverview = ({
  format,
}: {
  format?: DataLocationRunFormat | undefined;
}) => {
  const groups = listDataLocationGroups(format);
  return (
    <div className="flex flex-col gap-5">
      {groups.map((group) => (
        <section key={group.kind}>
          <h3 className="text-ink text-sm font-semibold">{group.kindLabel}</h3>
          <div className="mt-1.5 flex flex-col gap-1.5">
            {group.locations.map((location) => (
              <div className={`${SETTINGS_ROW_CLASS} flex flex-col gap-1.5`} key={location.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <DataLocationBadge format={format} id={location.id} />
                  <code className="text-ink/80 font-mono text-xs">{location.entry.target}</code>
                </div>
                <p className="text-ink-soft text-xs leading-relaxed">
                  <span className="text-ink-fainter text-2xs mr-1">迁移：</span>
                  {location.entry.migration}
                </p>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
};
