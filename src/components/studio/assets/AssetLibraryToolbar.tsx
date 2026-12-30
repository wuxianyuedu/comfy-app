"use client";

import { Search, Upload } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";

import { AssetSizeSlider } from "./AssetSizeSlider";
import type { AssetLibraryController } from "./hooks/use-asset-library";

export type AssetLibraryToolbarProps = {
  controller: AssetLibraryController;
  onOpenUpload: () => void;
  onSelectAll: () => void;
};

/** 资产库右栏工具行：搜索 + 上传入口 + 选择已加载 + 卡片大小滑块。 */
export const AssetLibraryToolbar = ({
  controller: c,
  onOpenUpload,
  onSelectAll,
}: AssetLibraryToolbarProps) => {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2" data-asset-toolbar="true">
      <div className="relative w-56 max-w-full">
        <Search
          aria-hidden
          className="text-ink-fainter pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
        />
        <Input
          aria-label="搜索资产"
          className="h-8 pl-8 text-xs"
          onChange={(event) => {
            c.setQ(event.target.value);
          }}
          placeholder="搜索名称、提示词…"
          value={c.q}
        />
      </div>
      {/* 项目档必须选定项目才查列表与目录树：未选项目时不显示任何项目资产。 */}
      {c.scope === "project" && (
        <div className="flex items-center gap-1.5">
          <NativeSelect
            aria-label="选择项目"
            className="h-8 w-44 text-xs"
            onChange={(event) => {
              c.setProjectId(event.target.value === "" ? null : event.target.value);
            }}
            value={c.projectId ?? ""}
          >
            <NativeSelectOption value="">请选择项目…</NativeSelectOption>
            {c.projects.map((project) => (
              <NativeSelectOption key={project.id} value={project.id}>
                {project.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {c.projects.length === 0 && (
            <span className="text-warning-strong text-2xs">当前没有可选项目</span>
          )}
        </div>
      )}
      <Button
        disabled={c.uploading}
        onClick={onOpenUpload}
        size="xs"
        type="button"
        variant="outline"
      >
        <Upload className="size-4" data-icon="inline-start" />
        {c.uploading ? "上传中…" : "上传文件"}
      </Button>
      {/* 拖拽区在右上角留一句提示，空态另有主按钮（同一入口）。 */}
      <span className="text-ink-fainter text-2xs">
        {c.scope === "public" ? "也可把图片拖进本页" : "拖入后可选归属与所属项目"}
      </span>
      {/* 大小滑块跟着工具栏走：它不再浮在右下角与执行总控抢位置，
          窄屏换行时仍靠 ml-auto 贴右。 */}
      {/* 「选择已加载的 N 份」而非「全选当前筛选」：c.items 是已加载的那几页；
          N 即按钮上那个数；跨搜索累加由批量条「其中 M 份不在当前列表」披露。 */}
      {!c.loading && c.items.length > 0 && (
        <Button onClick={onSelectAll} size="xs" variant="ghost">
          选择已加载的 {c.items.length} 份
        </Button>
      )}
      {!c.loading && c.items.length > 0 && (
        <span className="text-ink-fainter text-2xs" data-testid="asset-loaded-count">
          已加载 {c.items.length} / 共 {c.total} 份
        </span>
      )}
      <AssetSizeSlider className="ml-auto" onChange={c.setSize} size={c.size} />
    </div>
  );
};
