/* CustomNodesSettings 弹窗的小型展示积木。
 * PortRow / WidgetValueChip 从原来的单文件
 * CustomNodesSettings.tsx 原样搬来；ManifestSummary / ParseProgressBanner / ParseConsole
 * / ReportCards 是从主组件 render 里提出来的低耦合 JSX 区块
 *（状态经 props 显式传入）。 */

import { memo, type RefObject } from "react";
import { OK_STATUS_STYLE, STATUS_STYLE } from "./constants";
import { StatusDot } from "~/components/ui/status-dot";
import { StatusBadge } from "~/components/ui/status-badge";
import type { ParseLogEntry, ParseProgress, ParseReport, SettingsResp } from "./types";
import { displayValue } from "~/lib/display-value";
import { lastSegments } from "~/lib/path-display";
import { ProgressBar } from "~/components/ui/progress-bar";
import { toPct } from "~/lib/progress";
import { Hint } from "~/components/ui/hint";

/** 类型端口区的一行 —— 小彩点 + 大写类型章
 * + 端口名。ComfyUI 真实节点把圆点放在画布边缘、
 * 把名字 + 类型章放在卡片内部；我们镜像这套几何，
 * 好让每个端口行一眼读出它属于节点哪一侧。 */
export const PortRow = ({
  side,
  color,
  type,
  name,
}: {
  color: string;
  name: string;
  side: "in" | "out";
  type: string;
}) => {
  const isOut = side === "out";
  // ComfyUI 给输出固定用青色调，输入则按类别派生。
  // 输出侧的青色是「类型色」的近亲（见 constants.ts 的豁免登记），与
  //`workflow-param-mapping-ui` 的`PARAM_CLASS_COLOR` 同源。
  const dotColor = isOut ? "#06B6D4" : color;
  return (
    <div className={`flex min-w-0 items-center gap-1 ${isOut ? "flex-row-reverse" : ""}`}>
      <span
        className="inline-block shrink-0 rounded-full"
        style={{ width: 7, height: 7, background: dotColor }}
      />
      <span
        className="text-4xs rounded px-1 leading-tight font-bold uppercase"
        style={{
          color,
          border: `1px solid ${color}66`,
          letterSpacing: 0.4,
        }}
      >
        {type}
      </span>
      <Hint label={name}>
        <span
          className={`text-ink-soft text-2xs min-w-0 truncate font-semibold ${
            isOut ? "text-right" : ""
          }`}
          style={isOut ? { textAlign: "right" } : undefined}
        >
          {name}
        </span>
      </Hint>
    </div>
  );
};

/** 右对齐的章，显示 widget 的默认值，按 widget 类型着色，
 * 好让用户一眼分辨：字符串 / 数字 / 布尔 / 下拉
 * 各有一套截然不同的色系。镜像 ComfyUI 自己节点渲染
 * 逐 widget 取值章的方式。 */

/** 把 widget 值安全转成展示文本：对象走 JSON，null/undefined 给空串，其余 String。
 *
 * 「空值显示什么」由调用处经`displayValue` 决定 —— 这里只负责「有值时
 * 怎么成文本」，返回空串即表示「没值」。 */
function widgetValueToText(v: unknown): string {
  if (v === null || v === undefined) {
    return "";
  }
  if (typeof v === "object") {
    return JSON.stringify(v);
  }
  if (typeof v === "string") {
    return v;
  }
  if (typeof v === "number") {
    return String(v);
  }
  if (typeof v === "boolean") {
    return v ? "true" : "false";
  }
  if (typeof v === "bigint") {
    return v.toString();
  }
  if (typeof v === "symbol") {
    return v.toString();
  }
  if (typeof v === "function") {
    return v.toString();
  }
  return "";
}

export const WidgetValueChip = ({ widget, value }: { value: unknown; widget: string | null }) => {
  if (widget === "toggle") {
    const on = value === true || value === "true" || value === "True";
    return (
      <span
        className={`text-3xs rounded px-1.5 py-px font-mono font-semibold ${
          on ? "bg-success-strong/18 text-success-strong" : "bg-destructive/18 text-destructive"
        }`}
      >
        {on ? "✓" : "✗"}
      </span>
    );
  }
  if (widget === "select") {
    return (
      <Hint label={widgetValueToText(value)}>
        <span className="bg-primary/18 text-primary-strong text-3xs max-w-25 truncate rounded px-1.5 py-px font-mono font-semibold">
          {displayValue(widgetValueToText(value))}
        </span>
      </Hint>
    );
  }
  if (widget === "number") {
    return (
      <Hint label={widgetValueToText(value)}>
        <span className="bg-warning/18 text-warning text-3xs max-w-25 truncate rounded px-1.5 py-px font-mono font-semibold">
          {displayValue(widgetValueToText(value))}
        </span>
      </Hint>
    );
  }
  // 字符串 / 文本 / 图片 / latent / 未知
  return (
    <Hint label={widgetValueToText(value)}>
      <span className="bg-canvas-deep text-ink-soft text-3xs max-w-35 truncate rounded px-1.5 py-px font-mono">
        {displayValue(widgetValueToText(value))}
      </span>
    </Hint>
  );
};

/** 「当前清单」单行清单摘要 —— 从主组件
 * 的「nodes」页签 render 原样提出。 */
export const ManifestSummary = ({ summary }: { summary: NonNullable<SettingsResp["summary"]> }) => {
  return (
    <div className="border-border bg-bg text-ink-muted mb-4 rounded-lg border px-3 py-2 text-xs">
      当前清单：共 <b className="text-ink">{summary.totalNodes}</b> 个节点类型
      {summary.generatedAt !== null && summary.generatedAt !== ""
        ? ` · 生成于 ${summary.generatedAt}`
        : ""}
      {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链 */}
      {summary.missingPaths?.length ? ` · ⚠️ ${summary.missingPaths.length} 个目录未找到` : ""}
    </div>
  );
};

/** 两阶段解析进度条（扫描 → 哈希）—— 从
 * 主组件的「nodes」页签 render 原样提出。只在`loading` 且尚无
 * 摘要时渲染（条件由调用方维持）。 */
export const ParseProgressBanner = ({ progress }: { progress: ParseProgress }) => {
  return (
    <div className="border-border bg-bg/50 text-ink-muted mb-4 rounded-lg border border-dashed px-3 py-3 text-xs">
      {/* 顶行：当前阶段 + 包计数（用户最关心的）。.py 文件数
 已去掉 —— 用户明说它没用。 */}
      <div className="flex items-center gap-2">
        <StatusDot pulse sizeClass="size-2" state="busy" />
        {progress.phase === "hash" && progress.total > 0 ? (
          <span className="text-ink">
            🔎 正在处理
            <span className="font-mono">
              {progress.done}/{progress.total}
            </span>
            个节点包
            {progress.parent && (
              <Hint label={progress.parent}>
                <span className="text-ink-muted text-2xs ml-2 truncate font-mono">
                  · {lastSegments(progress.parent, 2)}
                </span>
              </Hint>
            )}
          </span>
        ) : progress.phase === "scan" && progress.discovered > 0 ? (
          <span className="text-ink">
            📦 已发现 <span className="font-mono">{progress.discovered}</span>
            个节点包
            <span className="text-ink-muted text-2xs ml-2">（总数待定，正在扫描…）</span>
          </span>
        ) : (
          <span>首次扫描目录中的节点包…</span>
        )}
      </div>
      {/* 进度条：扫描阶段是不确定的（条纹滑动）；哈希阶段是确定的 K/M。
`progress.total > 0` 只在文件遍历结束、解析器宣布 M 时才翻真，
 所以条子能干净地从扫描（不定态）过渡到哈希（确定态）。
 「总数未知 → 不确定态」的换算收在`~/lib/progress` 的`toPct`。 */}
      <ProgressBar
        className="mt-2"
        fillClassName="duration-300 ease-out"
        showValue={false}
        trackClassName="bg-surface-2 h-1.5"
        value={
          progress.phase === "hash" && progress.total > 0
            ? toPct(progress.done, progress.total)
            : null
        }
      />
      {progress.msg && (
        <Hint label={progress.msg}>
          <div className="text-ink-muted text-3xs mt-1.5 truncate font-mono">{progress.msg}</div>
        </Hint>
      )}
    </div>
  );
};

/** 单行解析日志（ISSUE #4470）。`memo` + 稳定 `id` key：流式解析每来一行
 * `setLogs` 都会生成新数组，但已有行的 `log` 对象身份不变 → memo 命中、只渲染
 * 新增的那一行，不再把最多 2000 行 div 全量 reconcile 一遍（大包解析可感知卡顿）。
 * 用 `id` 而非数组下标做 key：尾部窗口滚动时下标会整体平移，稳定的 id 才能保证
 * React 认出同一行、复用 DOM 与自动滚动的 `[data-log-row]` 定位。 */
const ParseLogRow = memo(({ log }: { log: ParseLogEntry }) => {
  return (
    <div
      className={log.level === "error" ? "text-destructive" : "text-success-strong"}
      data-log-row
    >
      {log.msg}
    </div>
  );
});
ParseLogRow.displayName = "ParseLogRow";

/** 实时解析控制台（日志列表）—— 从主组件的
 * 「nodes」页签 render 原样提出。两个滚动 ref 属于主组件的
 * 自动滚动 effect，原样透传。 */
export const ParseConsole = ({
  logs,
  parsing,
  logsRef,
  consoleRef,
}: {
  consoleRef: RefObject<HTMLDivElement | null>;
  logs: Array<ParseLogEntry>;
  logsRef: RefObject<HTMLDivElement | null>;
  parsing: boolean;
}) => {
  return (
    <div className="mb-4" ref={logsRef}>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-ink-muted text-xs font-medium">解析日志</span>
        {parsing && (
          <span className="text-primary flex items-center gap-1.5 text-xs">
            <StatusDot pulse sizeClass="size-2" state="busy" />
            解析中…
          </span>
        )}
      </div>
      {logs.length === 0 ? (
        <div className="border-border bg-bg/30 text-ink-soft text-2xs rounded-lg border border-dashed p-3 text-center">
          {parsing ? "等待第一条日志…" : "点击「解析全部」或「导入此包」后日志会出现在这里。"}
        </div>
      ) : (
        <div
          className="border-border text-2xs h-48 overflow-y-auto rounded-lg border bg-black/70 p-3 font-mono leading-relaxed"
          ref={consoleRef}
        >
          {logs.map((log) => (
            <ParseLogRow key={log.id} log={log} />
          ))}
          {parsing && <div className="text-ink-muted">…</div>}
        </div>
      )}
    </div>
  );
};

/** 按包的报告卡片（「最近解析结果」）—— 从主组件
 * 的「nodes」页签 render 原样提出。 */
export const ReportCards = ({ report }: { report: ParseReport }) => {
  return (
    <div className="mt-2">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-ink text-sm font-medium">最近解析结果</span>
        <span className="text-ink-muted text-xs">
          {report.mode === "subset"
            ? `增量 +${report.addedNodes ?? 0}`
            : `${report.pathCount} 个目录 · ${report.totalNodes} 个节点`}
          {report.errorCount ? ` · ${report.errorCount} 个错误` : ""}
        </span>
      </div>
      <div className="flex flex-col gap-2">
        {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值） */}
        {(report.packages ?? []).map((pkg) => {
          const st = STATUS_STYLE[pkg.status] ?? OK_STATUS_STYLE;
          return (
            <div className="border-border bg-bg rounded-xl border p-3" key={pkg.name}>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-ink font-medium">{pkg.name}</span>
                    <StatusBadge
                      className="text-2xs px-2 py-0.5"
                      dot={false}
                      label={st.label}
                      status={pkg.status === "ok" ? "SUCCEEDED" : pkg.status}
                    />
                  </div>
                  <Hint label={pkg.path}>
                    <div className="text-ink-muted text-2xs truncate font-mono">
                      {/* 绝对路径的**语义在尾部**（哪个目录下的包）—— CSS`truncate`
 只留头部，恰好把它切掉，故这里显式取末几段。 */}
                      {lastSegments(pkg.path, 3)}
                    </div>
                  </Hint>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-ink-bright text-lg font-semibold">{pkg.nodeCount}</div>
                  <div className="text-ink-muted text-2xs">节点类型</div>
                </div>
              </div>
              {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链 */}
              {pkg.nodeTypes?.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {pkg.nodeTypes.slice(0, 24).map((ct) => (
                    <span
                      className="bg-subtle text-ink-muted text-2xs rounded-md px-1.5 py-0.5 font-mono"
                      key={ct}
                    >
                      {ct}
                    </span>
                  ))}
                  {pkg.nodeTypes.length > 24 && (
                    <span className="bg-subtle text-ink-muted text-2xs rounded-md px-1.5 py-0.5 font-mono">
                      +{pkg.nodeTypes.length - 24}
                    </span>
                  )}
                </div>
              )}
              {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链 */}
              {pkg.errors?.length > 0 && (
                <div className="mt-2 flex flex-col gap-1">
                  {pkg.errors.map((er, j) => (
                    <div className="text-destructive text-2xs font-mono" key={j}>
                      ⚠ {er.file}: {er.error}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
