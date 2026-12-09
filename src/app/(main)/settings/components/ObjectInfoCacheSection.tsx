"use client";

/**
 * 「object_info 缓存」分区（纯展示视图，规范 17 §17.2 第③层）：把三层缓存
 * （编译期基线 / 本机快照 / 运行时内存）的统计、类的来源与版本展示出来，
 * 供排查 COMBO 候选缺失 / 短标签派值 / 校验拦下入队。
 * IO 与展开交互态在 `useObjectInfoCache` hook 里；本组件只渲染。
 */
import { useMemo, useState } from "react";

import { SettingsCard, SETTINGS_ROW_CLASS } from "~/components/ui/settings-card";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { LazyJsonViewer } from "~/components/ui/lazy-json-viewer";
import { matchesNeedle, normalizeNeedle } from "~/lib/list-filter";
import { useObjectInfoCache, type ObjectInfoCacheController } from "../hooks/use-object-info-cache";
import type { ObjectInfoClassView } from "~/lib/comfyui/object-info-disk-cache";

/** 空类表的稳定引用（避免 `?? []` 每次 render 新建数组让 useMemo 失效）。 */
const EMPTY_CLASSES: ReadonlyArray<ObjectInfoClassView> = [];

/** 时间戳 → 本地可读串；0 表示从未命中。 */
function formatAt(at: number): string {
  if (!at) {
    return "从未";
  }
  return new Date(at).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function SourceBadge({ source }: { source: "baseline" | "local" }) {
  return source === "local" ? (
    <Badge size="xs" tone="success" variant="outline">
      本机快照
    </Badge>
  ) : (
    <Badge size="xs" variant="outline">
      编译基线
    </Badge>
  );
}

/** 宿主容器（唯一持有 IO 的一层）：调 hook 后把 controller 交给纯展示视图。 */
export function ObjectInfoCacheSection() {
  return <ObjectInfoCacheView c={useObjectInfoCache()} />;
}

/** 纯展示视图（规范 17 §17.3.1）：只收 controller，不挂 TRPCProvider 也能渲染。 */
export function ObjectInfoCacheView({ c }: { c: ObjectInfoCacheController }) {
  const [query, setQuery] = useState("");
  const needle = normalizeNeedle(query);
  /* `?? []` 每次 render 新建数组会让 useMemo 恒定重算：空表走一个模块级常量。 */
  const classes = c.status?.disk.classes ?? EMPTY_CLASSES;
  const filtered = useMemo(
    () =>
      classes.filter((item) => matchesNeedle(needle, `${item.name} ${item.pythonModule ?? ""}`)),
    [classes, needle],
  );
  const disk = c.status?.disk;
  const memory = c.status?.memory;

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard
        description="COMBO 候选的权威来源是 ComfyUI 的 /api/object_info；离线时回落编译基线 + 本机快照。"
        title="三层缓存概览"
      >
        {c.loading && <p className="text-muted-foreground text-xs">读取中…</p>}
        {c.error && (
          <p className="text-danger-strong text-xs" role="alert">
            {c.error}
          </p>
        )}
        {disk && (
          <div className="grid gap-2 sm:grid-cols-2">
            <div className={SETTINGS_ROW_CLASS}>
              <div className="text-ink text-sm font-medium">编译期基线</div>
              <div className="text-muted-foreground mt-1 text-xs">
                {disk.baseline.classCount} 类 · 播种版本{" "}
                {disk.baseline.meta.comfyuiVersion ?? "未知"} ·{" "}
                {formatAt(disk.baseline.meta.generatedAt)}
              </div>
            </div>
            <div className={SETTINGS_ROW_CLASS}>
              <div className="text-ink text-sm font-medium">本机快照</div>
              <div className="text-muted-foreground mt-1 text-xs">
                {disk.local.classCount} 类 · 最近刷新 {formatAt(disk.local.updatedAt)}
              </div>
            </div>
            <div className={SETTINGS_ROW_CLASS}>
              <div className="text-ink text-sm font-medium">合并生效</div>
              <div className="text-muted-foreground mt-1 text-xs">
                {disk.merged.classCount} 类（本机按新鲜度盖过基线）
              </div>
            </div>
            <div className={SETTINGS_ROW_CLASS}>
              <div className="text-ink text-sm font-medium">运行时内存</div>
              <div className="text-muted-foreground mt-1 text-xs">
                全量 {memory?.full.cached ? `${memory.full.classCount} 类` : "未命中"} · 按类{" "}
                {memory?.perClass.count ?? 0} 条
                {memory?.negativeCache.active ? " · 负缓存生效中" : ""}
              </div>
            </div>
          </div>
        )}
        {disk && (
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="text-muted-foreground text-xs">
              共 {classes.length} 类，展开查看该类的完整定义与候选。
            </p>
            <Button
              onClick={() => {
                c.refetch();
              }}
              size="sm"
              variant="outline"
            >
              刷新
            </Button>
          </div>
        )}
      </SettingsCard>

      <SettingsCard title="节点类清单">
        <Input
          aria-label="搜索节点类"
          className="mb-3"
          onChange={(e) => {
            setQuery(e.target.value);
          }}
          placeholder="搜索类名或 python 模块…"
          value={query}
        />
        <ul className="flex flex-col gap-1">
          {filtered.map((item) => (
            <li key={item.name}>
              <Button
                aria-expanded={c.expanded === item.name}
                className={`${SETTINGS_ROW_CLASS} hover:bg-surface-2! h-auto! w-full! shrink! items-center justify-between gap-3 text-left`}
                onClick={() => {
                  c.setExpanded(c.expanded === item.name ? null : item.name);
                }}
                type="button"
                variant="ghost"
              >
                <span className="min-w-0">
                  <span className="text-ink block truncate text-sm font-medium">{item.name}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {item.pythonModule ?? "未知模块"} · {item.comboFieldCount} 个候选字段 ·{" "}
                    {formatAt(item.at)}
                  </span>
                </span>
                <SourceBadge source={item.source} />
              </Button>
              {c.expanded === item.name && (
                <div className="border-border-subtle mt-1 rounded-lg border p-2">
                  {c.expandedLoading && (
                    <p className="text-muted-foreground text-xs">读取定义中…</p>
                  )}
                  {c.expandedError && (
                    <p className="text-danger-strong text-xs" role="alert">
                      {c.expandedError}
                    </p>
                  )}
                  {c.expandedDef !== null && (
                    <LazyJsonViewer data={c.expandedDef} title={`${item.name} 定义`} />
                  )}
                </div>
              )}
            </li>
          ))}
          {filtered.length === 0 && (
            <li className="text-muted-foreground py-4 text-center text-xs">没有匹配的节点类</li>
          )}
        </ul>
      </SettingsCard>
    </div>
  );
}
