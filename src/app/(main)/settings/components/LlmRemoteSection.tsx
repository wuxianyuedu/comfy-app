"use client";

/**
 * 远程模型分区（规范 17 §17.2 第③层，#3501）：左侧供应商清单、右侧供应商详情
 * （内联连接参数 + 模型列表）。
 *
 * 数据来自 `use-settings-providers`（供应商 / 模型读写与探测）、弹窗态来自
 * `use-provider-model-dialogs`、「实际使用」测试弹窗来自 `use-usage-test-dialogs`；
 * 本组件只渲染，不拼请求、不判字段。
 */

import { useMemo, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { Hint } from "~/components/ui/hint";
import { SettingsCard } from "~/components/ui/settings-card";
import { Skeleton } from "~/components/ui/skeleton";
import { Switch } from "~/components/ui/switch";
import { TruncatedText } from "~/components/ui/truncated-text";

import { ProviderDetail } from "./ProviderDetail";
import { ProviderDialog } from "./ProviderDialog";
import { ProviderModelDialog } from "./ProviderModelDialog";
import { UsageTestDialog } from "./UsageTestDialog";
import { useProviderModelDialogs } from "../hooks/use-provider-model-dialogs";
import { useSettingsProviders } from "../hooks/use-settings-providers";
import type { ReadySettingsPageController } from "../hooks/use-settings-page";
import { useUsageTestDialogs } from "../hooks/use-usage-test-dialogs";

export function LlmRemoteSection({ c }: { c: ReadySettingsPageController }) {
  const p = useSettingsProviders();
  const d = useProviderModelDialogs(p);
  const usage = useUsageTestDialogs(c);
  /* 供应商总开关的写失败反馈：挂在分区卡片顶部，不混进读取失败那一行。 */
  const [providerToggleError, setProviderToggleError] = useState<string | null>(null);

  /* 供应商清单里的「已启用 x/y」读数：按供应商分组、启用数一次算齐，避免逐行扫描。 */
  const providerStats = useMemo(() => {
    const table = new Map<string | null, { enabled: number; owned: number }>();
    for (const model of p.models) {
      const stat = table.get(model.providerId) ?? { enabled: 0, owned: 0 };
      stat.owned += 1;
      if (model.enabled) {
        stat.enabled += 1;
      }
      table.set(model.providerId, stat);
    }
    return table;
  }, [p.models]);

  return (
    <>
      {/* 卡片标题去掉（ISSUE #3527）：正文那一列已经有一行分区标题「远程模型」，
          卡片再起一个同名标题就是重复。说明段也**不进卡片头**（ISSUE #3778：
          description 渲染在带分隔线的标题行里，没有标题的卡片上它就是一行假标题）
          —— 降为正文首段；存放位置徽标上移到分区大标题右侧。 */}
      <SettingsCard>
        <p className="text-muted-foreground mb-3 text-xs leading-relaxed">
          每个供应商维护自己的 Base URL / API
          Key；接口格式在模型上（同一供应商下不同用途的模型可以各用一套协议）
        </p>
        {p.errorText !== null && p.errorText !== "" && (
          <div
            className="bg-destructive/10 text-danger-strong mb-3 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs"
            role="alert"
          >
            <span className="min-w-0 flex-1">
              读取供应商失败：{p.errorText}。重试仍失败请检查 data/ 目录权限。
            </span>
            <Button
              onClick={() => {
                p.refetch();
              }}
              size="xs"
              type="button"
              variant="outline"
            >
              重试
            </Button>
          </div>
        )}
        {providerToggleError !== null && providerToggleError !== "" && (
          <p className="bg-destructive/10 text-danger-strong mb-3 rounded-lg px-3 py-2 text-xs">
            切换供应商失败：{providerToggleError}
          </p>
        )}

        {p.loading ? (
          <div
            aria-live="polite"
            className="grid gap-4 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]"
            role="status"
          >
            <aside aria-label="正在读取供应商列表" className="flex flex-col gap-1.5">
              <span className="text-muted-foreground text-2xs mb-1">正在读取本机供应商配置…</span>
              {Array.from({ length: 4 }, (_unused, index) => (
                <div
                  className="bg-surface-row flex flex-col gap-2 rounded-lg px-3 py-2.5"
                  key={index}
                >
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-3 w-16" />
                </div>
              ))}
            </aside>
            <section aria-label="正在读取供应商详情" className="flex flex-col gap-3">
              <Skeleton className="h-6 w-36" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-24 w-full" />
            </section>
          </div>
        ) : p.errorText !== null && p.providers.length === 0 ? null : (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
            <aside aria-label="供应商列表" className="flex min-w-0 flex-col gap-1.5">
              {p.providers.map((provider) => {
                const active = p.selected?.id === provider.id;
                const { owned, enabled: enabledCount } = providerStats.get(provider.id) ?? {
                  enabled: 0,
                  owned: 0,
                };
                return (
                  /* 供应商总开关（#5891）：与「选中该供应商」并列的两个独立控件 ——
                   * 开关不能嵌在选择按钮里，否则点开关会连带切换选中项。 */
                  <div className="flex min-w-0 items-center gap-1" key={provider.id}>
                    <Button
                      aria-current={active ? "true" : undefined}
                      className={`h-auto min-w-0 flex-1 justify-start gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                        active
                          ? /* 悬停 = 同色系加深（一成 → 两成），不是灰底+紫描边
                               （ISSUE #3724：供应商页签的选中态悬停）。深色下
                               两成的紫贴在深底上仍读作灰，加重到三成才有
                               「选中态悬停加深」的观感（ISSUE #3985）。 */
                            "border-primary-500/40 bg-primary-500/10 hover:bg-primary-500/20 dark:hover:bg-primary-500/30"
                          : /* 深色下 `border-border` 与行底几乎同色，清单会糊成一块 ——
                               控件可见边界走 ink 档（与 #3527 勾选框同一口径，ISSUE #3495）。 */
                            "border-border bg-surface-row hover:bg-surface-2 dark:border-ink/40"
                      }`}
                      onClick={() => {
                        p.selectProvider(provider.id);
                      }}
                      type="button"
                      variant="ghost"
                    >
                      {/* 只显示必要内容（#3618）：窄列里塞 Base URL 必然截断成「已…」，
                          第二行改念启停读数 —— 右上角那个总数（不分启停）一并撤掉。 */}
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <TruncatedText className="text-ink block min-w-0 truncate text-sm">
                            {provider.name}
                          </TruncatedText>
                          {provider.builtIn && (
                            <Badge className="shrink-0" size="xs" tone="primary">
                              预置
                            </Badge>
                          )}
                        </span>
                        <Hint
                          label={`${owned === 0 ? "暂无模型" : `已启用 ${enabledCount}/${owned}`}${provider.hasApiKey ? " · 已配密钥" : ""}`}
                        >
                          <span className="text-muted-foreground text-2xs block truncate">
                            {owned === 0 ? "暂无模型" : `已启用 ${enabledCount}/${owned}`}
                            {provider.hasApiKey ? " · 已配密钥" : ""}
                          </span>
                        </Hint>
                      </span>
                    </Button>
                    <Switch
                      aria-label={`${provider.enabled ? "停用" : "启用"}供应商 ${provider.name}`}
                      checked={provider.enabled}
                      disabled={p.busy}
                      onCheckedChange={(checked) => {
                        void p.toggleProvider(provider.id, checked).then((r) => {
                          setProviderToggleError(r.ok ? null : (r.error ?? "操作失败"));
                        });
                      }}
                      size="sm"
                    />
                  </div>
                );
              })}

              <Button
                className="text-muted-foreground hover:text-ink text-2xs mt-1 h-auto rounded-md px-2 py-1.5"
                onClick={() => {
                  d.openAddProvider();
                }}
                variant="outline"
              >
                ＋ 新建供应商
              </Button>
            </aside>

            <section aria-label="供应商详情" className="min-w-0">
              {p.selected ? (
                <ProviderDetail
                  d={d}
                  key={p.selected.id}
                  p={p}
                  provider={p.selected}
                  usage={usage}
                />
              ) : (
                <EmptyState
                  action={
                    <Button
                      onClick={() => {
                        d.openAddProvider();
                      }}
                      size="sm"
                      type="button"
                    >
                      新建供应商
                    </Button>
                  }
                  className="border-border dark:border-ink/40"
                  description="先「新建供应商」填好 Base URL / 格式 / 密钥，再往里添加模型。"
                  minHeightClass="min-h-36"
                  title="还没有供应商"
                />
              )}
            </section>
          </div>
        )}

        <p className="text-muted-foreground text-2xs leading-relaxed">
          「测试连接」按当前填写的 Base URL / 格式 /
          密钥探测接口（不生成、不耗额度）；「测试生成」按实际用法发起一次真实调用（参数可在弹窗内自定义，图片
          /
          视频会消耗额度）。停用的模型不会出现在工坊的模型下拉里；实际使用哪个模型在工坊运行界面选择。
        </p>
      </SettingsCard>

      {d.providerDialog && <ProviderDialog d={d} p={p} />}

      {d.modelDialog && <ProviderModelDialog d={d} dialog={d.modelDialog} p={p} />}

      {usage.usageTest && <UsageTestDialog c={c} d={usage} usageTest={usage.usageTest} />}
    </>
  );
}
