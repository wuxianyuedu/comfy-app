"use client";

// ── 「测试模型能力」请求 / 响应读数面板（ISSUE #3791 / #3799 / #3949 需求 4/8；
//   #4080 评论 13：请求与响应分区显示，请求行生成后保留、仅徽标翻转）────
// 从 ModelTestView 拆出（§12.13：函数长度硬闸的第二刀）—— 只渲染，读数与
// 开关都由 props 给。

import { useMemo, useState } from "react";

import { useInterval } from "~/components/ui/use-interval";
import { SectionLabel } from "~/components/ui/section-label";
import { SelectChip } from "~/components/ui/select-chip";
import { TruncatedText } from "~/components/ui/truncated-text";
import { cn } from "~/lib/utils";
import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import { CopyTextButton } from "./CopyTextButton";

/** 生成中已过时间（ISSUE #3799；#3949 需求 3）：本地 500ms 一跳，只重渲自己
 *  这格文本；生成结束后组件随行消失（行徽标换回「已请求」）。显示按**整秒**
 *  走 —— 500ms 的节拍撑不起 0.1s 的精度，一位小数只会 1.4→1.9→2.4 地跳。 */
const GeneratingElapsed = ({ since }: { since: number }) => {
  const [now, setNow] = useState(() => Date.now());
  /* 走秒走 useInterval（P12：视图里不自写 setInterval）。 */
  useInterval(
    () => {
      setNow(Date.now());
    },
    { ms: 500 },
  );
  return <>进行中 {Math.max(0, Math.floor((now - since) / 1000))}s</>;
};

/** 响应摘要的格式化显示（ISSUE #3799）：结构化摘要默认 JSON 缩进；
 *  万一是字符串（历史读数）原样给出。 */
function prettyOrRaw(excerpt: unknown): string {
  if (typeof excerpt === "string") {
    return excerpt;
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return JSON.stringify(excerpt, null, 2) ?? "";
}

/** 请求 / 响应读数面板。
 *
 *  `variant: "request"` —— 请求行（本地提交 + 实际请求）：生成前徽标是
 *  「准备请求 / 未发送」；点生成后**保留**这两行，徽标翻成「已请求 /
 *  已发送」（#4080 评论 13）。
 *  `variant: "response"` —— 响应读数（真实调用回来了什么）单独一部分显示。 */
export const RequestDetailSection = (props: {
  excerptPretty: boolean;
  generating: boolean;
  generatingSince: number | null;
  onExcerptPretty: (pretty: boolean) => void;
  rows: Array<ApiCallDebugRow>;
  sent?: boolean;
  variant: "request" | "response";
}) => {
  const {
    excerptPretty,
    generating,
    generatingSince,
    onExcerptPretty,
    rows,
    sent = false,
    variant,
  } = props;
  /* 调试行的 body / excerpt 都是请求与响应快照：引用稳定时不该每次重渲
   * （GeneratingElapsed 每 500ms 重渲自己）整片 stringify 一遍。按 rows 与
   * excerptPretty 缓存，面板其余控件（开关 / 秒表）变化不再重算。 */
  const formattedRows = useMemo(
    () =>
      rows.map((row) => ({
        bodyText: JSON.stringify(row.body, null, 2),
        excerptText:
          row.excerpt === null || row.excerpt === undefined
            ? null
            : excerptPretty
              ? prettyOrRaw(row.excerpt)
              : // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
                (JSON.stringify(row.excerpt) ?? ""),
      })),
    [rows, excerptPretty],
  );
  const requestCopyText = useMemo(
    () =>
      JSON.stringify(
        rows.map((row) => ({ endpoint: row.endpoint, body: row.body })),
        null,
        2,
      ),
    [rows],
  );
  return (
    <section className="flex flex-col gap-2">
      <SectionLabel
        hint={
          variant === "response"
            ? "本次调用的响应读数（状态 / 耗时 / 响应摘要；请求体里的长值已截断）"
            : sent
              ? "本次生成实际发出的请求（密钥在请求头，不在此显示；请求体里的长值已截断）"
              : "「本地提交」= 发给中继的统一输入；「实际请求」= 适配器翻译后真正发往上游的请求"
        }
      >
        {variant === "response"
          ? "响应"
          : `请求详情${sent ? "（已发送）" : "（准备请求 · 未发送）"}`}
      </SectionLabel>
      {variant === "request" && (
        <div className="flex justify-end">
          <CopyTextButton label="复制请求" text={requestCopyText} />
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <span className="text-ink-muted text-2xs">响应摘要</span>
        <SelectChip
          onClick={() => {
            onExcerptPretty(true);
          }}
          selected={excerptPretty}
          shape="pill"
        >
          格式化
        </SelectChip>
        <SelectChip
          onClick={() => {
            onExcerptPretty(false);
          }}
          selected={!excerptPretty}
          shape="pill"
        >
          原始
        </SelectChip>
      </div>
      {rows.map((row, i) => (
        <div
          className="border-border bg-bg overflow-hidden rounded-lg border"
          key={`${row.phase}-${String(i)}`}
        >
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
            {row.phase === "relay" ? (
              /* 本地提交行（#3799）：生成前是「准备请求」，点生成后翻成
                  「已请求」（生成中走秒）—— 行本身保留（#4080 评论 13）。 */
              <span className="bg-primary/12 text-primary-strong text-2xs rounded-full px-2 py-0.5 tabular-nums">
                {variant === "request" && !sent ? (
                  "准备请求"
                ) : generating && generatingSince !== null ? (
                  <GeneratingElapsed since={generatingSince} />
                ) : (
                  "已请求"
                )}
              </span>
            ) : variant === "request" ? (
              /* 实际请求行（ISSUE #3995）：生成前「未发送」，点生成后翻成
                  「已发送」—— 行保留（#4080 评论 13）。 */
              <span className="bg-elevated text-ink-muted text-2xs rounded-full px-2 py-0.5 tabular-nums">
                {sent ? "已发送" : "未发送"}
              </span>
            ) : (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-2xs tabular-nums",
                  row.ok ? "bg-elevated text-ink-muted" : "bg-destructive/10 text-destructive",
                )}
              >
                {row.status === null ? "网络失败" : `HTTP ${String(row.status)}`}
              </span>
            )}
            <span className="text-ink-muted text-2xs">
              {row.phase === "relay"
                ? "本地提交"
                : row.phase === "local-task"
                  ? "本地任务"
                  : variant === "request"
                    ? "实际请求"
                    : row.phase === "image"
                      ? "生图"
                      : row.phase === "video-submit"
                        ? "视频提交"
                        : "视频轮询"}
            </span>
            {row.durationMs !== null && (
              <span className="text-ink-muted text-2xs tabular-nums">
                {String(row.durationMs)}ms
              </span>
            )}
            <TruncatedText className="min-w-0 flex-1 truncate font-mono">
              {row.endpoint}
            </TruncatedText>
          </div>
          <pre className="border-border/60 text-2xs overflow-x-auto border-t px-3 py-2 font-mono break-all whitespace-pre-wrap">
            {formattedRows[i]?.bodyText}
          </pre>
          {formattedRows[i]?.excerptText !== null &&
            formattedRows[i]?.excerptText !== undefined && (
              <pre className="text-ink-soft border-border/60 text-2xs overflow-x-auto border-t px-3 py-2 font-mono break-all whitespace-pre-wrap">
                {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链 */}
                {formattedRows[i]?.excerptText}
              </pre>
            )}
        </div>
      ))}
      {/* #3949 需求 4：megapixels / multiple 不是用户填的，是所选
          「比例 + 分辨率」按本机尺寸表换算出的等价写法（适配器映射了
          哪个就下发哪个）—— 在这里讲清楚，不让人猜。 */}
      {variant === "request" && !sent && (
        <p className="text-ink-soft text-2xs">
          megapixels / multiple 由所选「比例 + 分辨率」按本机尺寸表换算得出 （与 resolution
          同口的等价写法），随请求一并下发；适配器映射了哪个 就下发哪个。
        </p>
      )}
    </section>
  );
};
