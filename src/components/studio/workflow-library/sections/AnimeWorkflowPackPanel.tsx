"use client";

/* 漫剧推荐包面板：上半区是显式可下载推荐目录（带许可证 / 显存 / 模型大小 / 必需节点 /
 * local_check 与一键导入并设项目默认）；下半区保留只读扫描本地工作流的一键导入口。
 * 业务逻辑在 hooks/use-anime-workflow-pack，本文件只做展示与动作触发。 */
import { fireAndForget } from "~/lib/async/async-action";
import { Button } from "~/components/ui/button";
import { SelectMenu } from "~/components/ui/select-menu";
import { ReadErrorState } from "~/components/ui/read-error-state";

import {
  ANIME_ROLE_LABELS,
  useAnimeWorkflowPack,
  type AnimeRecommendedPackView,
} from "../hooks/use-anime-workflow-pack";

function readinessSummary(pack: AnimeRecommendedPackView): string {
  const { local_check: check } = pack;
  if (check.runnable) {
    return "本机可运行：节点、模型、显存、磁盘均已满足";
  }
  const missing: Array<string> = [];
  if (check.missing_nodes.length > 0) {
    missing.push(`缺节点 ${check.missing_nodes.join("、")}`);
  }
  if (check.missing_models.length > 0) {
    missing.push(`缺模型 ${check.missing_models.join("、")}`);
  }
  if (!check.vram.ok) {
    missing.push("显存不足");
  }
  if (!check.disk.ok) {
    missing.push("磁盘不足");
  }
  return `暂不可运行：${missing.join("；")}`;
}

const RecommendedPackCard = ({
  busy,
  onImport,
  pack,
}: {
  busy: boolean;
  onImport: (pack: AnimeRecommendedPackView) => void;
  pack: AnimeRecommendedPackView;
}) => {
  const { local_check: check } = pack;
  const roleLabel = ANIME_ROLE_LABELS[pack.role];
  return (
    <li className="border-border-subtle flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-medium">
            {pack.name}
            <span className="text-ink-muted">
              {" "}
              · {roleLabel}
              {pack.mode === null ? "" : ` / ${pack.mode}`}
            </span>
          </div>
          <div className="text-ink-muted">{pack.description}</div>
        </div>
        <Button
          disabled={!check.runnable || busy}
          onClick={() => {
            onImport(pack);
          }}
          size="sm"
        >
          {busy ? "下载中…" : check.runnable ? "下载并导入" : "条件未满足"}
        </Button>
      </div>
      <div className="text-ink-muted flex flex-wrap gap-x-3 gap-y-1">
        <span>许可证：{pack.license}</span>
        <span>显存约 {pack.vramGb} GiB</span>
        <span>模型约 {pack.modelSizeGb} GiB</span>
      </div>
      <div className="text-ink-muted">必需节点：{pack.requiredNodes.join("、")}</div>
      <div className={check.runnable ? "text-success" : "text-destructive"}>
        {readinessSummary(pack)}
      </div>
      <div className="text-ink-muted">
        显存读数：{check.vram.available_gb === null ? "未知" : `${check.vram.available_gb} GiB`} /
        需要 {check.vram.required_gb} GiB；磁盘可用：
        {check.disk.free_gb === null ? "未知" : `${check.disk.free_gb} GiB`} / 需要{" "}
        {check.disk.required_gb} GiB
      </div>
      <div className="text-ink-muted">安装指引：{check.install_hint}</div>
      <a
        className="text-primary-500 text-xs underline-offset-2 hover:underline"
        href={pack.downloadUrl}
        rel="noreferrer"
        target="_blank"
      >
        查看推荐包来源
      </a>
    </li>
  );
};

const ProjectDefaultPicker = ({
  defaultProjectId,
  projects,
  setDefaultProjectId,
}: {
  defaultProjectId: string;
  projects: Array<{ id: string; name: string }>;
  setDefaultProjectId: (id: string) => void;
}) => {
  const options = ["__none__", ...projects.map((project) => project.id)];
  const labels: Record<string, string> = { __none__: "不设为项目默认" };
  for (const project of projects) {
    labels[project.id] = project.name;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-ink-soft">导入后设为项目默认：</span>
      <SelectMenu
        aria-label="导入后设为项目默认"
        labels={labels}
        onChange={(value) => {
          setDefaultProjectId(value === "__none__" ? "" : value);
        }}
        options={options}
        value={defaultProjectId === "" ? "__none__" : defaultProjectId}
      />
    </div>
  );
};

export const AnimeWorkflowPackPanel = () => {
  const {
    busyPath,
    candidates,
    catalog,
    catalogError,
    catalogLoading,
    defaultProjectId,
    error,
    importPack,
    importRecommendedPack,
    isPackBusy,
    isLoading,
    projects,
    retry,
    retryCatalog,
    setDefaultProjectId,
  } = useAnimeWorkflowPack();

  return (
    <div className="border-border-subtle flex flex-col gap-4 rounded-lg border p-4 text-sm">
      <div>
        <div className="font-medium">漫剧推荐工作流包</div>
        <p className="text-ink-soft mt-1">
          显式可下载的推荐清单（图像 / 视频 / 对口型 /
          语音合成）。目录只是推荐，不会自动写进工作流库或下载模型；导入前按本机节点、模型、显存、磁盘给出可运行检查。
        </p>
      </div>

      <ProjectDefaultPicker
        defaultProjectId={defaultProjectId}
        projects={projects}
        setDefaultProjectId={setDefaultProjectId}
      />

      {catalogLoading ? (
        <div className="text-ink-muted">读取推荐包目录并检查本机环境…</div>
      ) : catalogError !== null && catalog.length === 0 ? (
        <ReadErrorState
          description={catalogError}
          minHeightClass="min-h-32"
          onRetry={retryCatalog}
          title="推荐包目录读取失败"
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {catalog.map((pack) => (
            <RecommendedPackCard
              busy={isPackBusy(pack.id)}
              key={pack.id}
              onImport={(item) => {
                fireAndForget(importRecommendedPack(item), () => undefined);
              }}
              pack={pack}
            />
          ))}
        </ul>
      )}

      <div className="border-border-subtle border-t pt-3">
        <div className="font-medium">已导入的本地工作流</div>
        <p className="text-ink-soft mt-1 mb-2">
          只读扫描你已导入的 ComfyUI 工作流，按镜头模式标注用途与缺件；不内置模板、不自动下载模型。
        </p>
        {isLoading ? (
          <div className="text-ink-muted">扫描本地工作流…</div>
        ) : error !== null && candidates.length === 0 ? (
          <ReadErrorState
            description={error}
            minHeightClass="min-h-40"
            onRetry={retry}
            title="漫剧工作流包扫描失败"
          />
        ) : candidates.length === 0 ? (
          <div className="text-ink-muted">
            未发现可识别的漫剧工作流。先把 .json 放进配置的工作流目录，再点「导入」重新扫描。
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {candidates.map((candidate) => (
              <li
                className="border-border-subtle flex flex-col gap-2 rounded-lg border p-3"
                key={candidate.path}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium">
                      {candidate.name}
                      <span className="text-ink-muted"> · {candidate.analysis.mode}</span>
                    </div>
                    <div className="text-ink-muted">{candidate.analysis.purpose}</div>
                  </div>
                  <Button
                    disabled={!candidate.analysis.ok || busyPath !== ""}
                    onClick={() => {
                      fireAndForget(importPack(candidate), () => undefined);
                    }}
                    size="sm"
                  >
                    {busyPath === candidate.path
                      ? "导入中…"
                      : candidate.analysis.ok
                        ? "一键导入"
                        : "缺节点"}
                  </Button>
                </div>
                {candidate.analysis.missingNodes.length > 0 && (
                  <div className="text-destructive">
                    缺必需节点：{candidate.analysis.missingNodes.join("、")}
                  </div>
                )}
                {candidate.analysis.dependencies.length > 0 && (
                  <div className="text-ink-muted">
                    依赖模型：{candidate.analysis.dependencies.join("、")}
                    （请自行确认，不会自动下载）
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
