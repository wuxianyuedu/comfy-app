"use client";

/**
 * 项目主页的「评审包与项目包」区（FR-TM-02）：导出评审包 / 导回评审意见、
 * 导出 / 导入整项目包。纯视图，动作与反馈状态来自 useReviewPackageActions。
 */
import { Download, FileArchive, Upload } from "lucide-react";

import { Button } from "~/components/ui/button";
import { FilePickerButton } from "~/components/ui/file-picker";
import { fmtBytes } from "~/lib/format-bytes";
import { cn } from "~/lib/utils";
import type {
  ProjectExportNotice,
  ProjectImportNotice,
  ReviewExportNotice,
  ReviewImportNotice,
} from "./hooks/use-review-package-actions";
import { useReviewPackageActions } from "./hooks/use-review-package-actions";

const ZIP_ACCEPT = ".zip,application/zip";

function sizeText(size: number): string {
  return fmtBytes(size) ?? `${String(size)} B`;
}

const MissingAssets = ({ assets }: { assets: Array<string> }) => {
  if (assets.length === 0) {
    return null;
  }
  return (
    <div className="text-warning-strong text-xs" role="alert">
      缺失产物 {String(assets.length)} 个（未打进包内）：
      <ul className="mt-0.5 list-disc pl-5">
        {assets.map((asset) => (
          <li className="break-all" key={asset}>
            {asset}
          </li>
        ))}
      </ul>
    </div>
  );
};

const ResultCard = ({
  children,
  className,
  closeLabel,
  onClose,
  testId,
}: {
  children: React.ReactNode;
  className?: string;
  closeLabel: string;
  onClose: () => void;
  testId: string;
}) => (
  <div
    className={cn(
      "border-border-subtle bg-surface-1 rounded-lg border px-3 py-2 text-xs",
      className,
    )}
    data-testid={testId}
    role="status"
  >
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">{children}</div>
      <Button
        aria-label={closeLabel}
        className="h-6 shrink-0 px-1.5 text-xs"
        onClick={onClose}
        size="xs"
        variant="ghost"
      >
        关闭
      </Button>
    </div>
  </div>
);

const ReviewExportResultView = ({
  notice,
  onClose,
}: {
  notice: ReviewExportNotice;
  onClose: () => void;
}) => (
  <ResultCard closeLabel="关闭评审导出结果" onClose={onClose} testId="review-export-result">
    <p className="text-ink">
      已导出评审包 <span className="font-medium">{notice.fileName}</span>（{sizeText(notice.size)}
      ）：镜头 {String(notice.summary.shots)} · 角色 {String(notice.summary.characters)} · 关键帧{" "}
      {String(notice.summary.frames)}
    </p>
    <MissingAssets assets={notice.missingAssets} />
  </ResultCard>
);

const ReviewImportResultView = ({
  notice,
  onClose,
}: {
  notice: ReviewImportNotice;
  onClose: () => void;
}) => (
  <ResultCard
    className="flex flex-col gap-1.5"
    closeLabel="关闭评审导入结果"
    onClose={onClose}
    testId="review-import-result"
  >
    <div className="flex flex-col gap-1.5">
      <p className="text-ink font-medium">评审意见导入结果</p>
      {notice.stale && (
        <p className="text-warning-strong" data-testid="review-import-stale" role="alert">
          旧版提示：{notice.warning ?? "意见对应的是旧版（项目指纹已变化），请核对后再采用"}
        </p>
      )}
      <p className="text-ink-soft">
        已写回：剧本 {notice.applied.script ? "1 条" : "0 条"} · 镜头裁决{" "}
        {String(notice.applied.shotVerdicts)} 条 · 镜头评分 {String(notice.applied.shotRatings)} 条
        · 角色裁决 {String(notice.applied.characterVerdicts)} 条
      </p>
      {notice.notes.length > 0 && (
        <div>
          <p className="text-ink-muted">说明</p>
          <ul className="text-ink-soft list-disc pl-5" data-testid="review-import-notes">
            {notice.notes.map((note, index) => (
              <li key={`${String(index)}:${note}`}>{note}</li>
            ))}
          </ul>
        </div>
      )}
      {notice.errors.length > 0 && (
        <div>
          <p className="text-destructive">未写回条目（{String(notice.errors.length)} 条）</p>
          <ul className="text-destructive list-disc pl-5" data-testid="review-import-errors">
            {notice.errors.map((error, index) => (
              <li key={`${String(index)}:${error.section}:${error.id}`}>
                {error.section} · {error.id}：{error.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  </ResultCard>
);

const ProjectExportResultView = ({
  notice,
  onClose,
}: {
  notice: ProjectExportNotice;
  onClose: () => void;
}) => (
  <ResultCard closeLabel="关闭项目导出结果" onClose={onClose} testId="project-export-result">
    <p className="text-ink">
      已导出项目包 <span className="font-medium">{notice.fileName}</span>（{sizeText(notice.size)}
      ）· 资产 {String(notice.assets)} 个
    </p>
    <MissingAssets assets={notice.missingAssets} />
  </ResultCard>
);

const ProjectImportResultView = ({
  notice,
  onClose,
  onOpenProject,
}: {
  notice: ProjectImportNotice;
  onClose: () => void;
  onOpenProject?: ((projectId: string) => void) | undefined;
}) => (
  <ResultCard closeLabel="关闭项目导入结果" onClose={onClose} testId="project-import-result">
    <div className="flex flex-col gap-1">
      <p className="text-ink">
        已导入项目「{notice.name}」 · 新项目 id：
        <code className="font-mono">{notice.projectId}</code> · 资产 {String(notice.assetsWritten)}{" "}
        个（项目列表已刷新）
      </p>
      {onOpenProject !== undefined && (
        <div>
          <Button
            className="h-7 px-2 text-xs"
            onClick={() => {
              onOpenProject(notice.projectId);
            }}
            size="xs"
            variant="primary"
          >
            打开项目
          </Button>
        </div>
      )}
      {notice.warnings.length > 0 && (
        <ul className="text-warning-strong list-disc pl-5">
          {notice.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
      <MissingAssets assets={notice.missingAssets} />
    </div>
  </ResultCard>
);

export const ProjectPackageSection = ({
  projectId,
  onOpenProject,
}: {
  onOpenProject?: ((projectId: string) => void) | undefined;
  projectId?: string | undefined;
}) => {
  const c = useReviewPackageActions(projectId);
  const hasProject = projectId !== undefined && projectId !== "";
  return (
    <section className="flex flex-col gap-2" data-component="project-package-section">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="u-title">评审包与项目包</h2>
        <span className="text-ink-faint text-xs">导出评审 zip 交团队批注，或整包迁移项目</span>
      </div>
      <div
        aria-busy={c.busy}
        className="border-border bg-panel flex flex-col gap-3 rounded-2xl border p-4"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={!hasProject || c.busy}
            onClick={() => {
              void c.exportReview();
            }}
            size="sm"
            variant="outline"
          >
            <Download aria-hidden data-icon="inline-start" size={14} />
            导出评审包
          </Button>
          <FilePickerButton
            accept={ZIP_ACCEPT}
            disabled={!hasProject || c.busy}
            onPick={(file) => {
              void c.importReview(file);
            }}
            size="sm"
            variant="outline"
          >
            <Upload aria-hidden data-icon="inline-start" size={14} />
            导入评审意见
          </FilePickerButton>
          <Button
            disabled={!hasProject || c.busy}
            onClick={() => {
              void c.exportProject();
            }}
            size="sm"
            variant="outline"
          >
            <FileArchive aria-hidden data-icon="inline-start" size={14} />
            导出项目包
          </Button>
          <FilePickerButton
            accept={ZIP_ACCEPT}
            disabled={c.busy}
            onPick={(file) => {
              void c.importProject(file);
            }}
            size="sm"
            variant="outline"
          >
            <Upload aria-hidden data-icon="inline-start" size={14} />
            导入项目包
          </FilePickerButton>
        </div>
        {!hasProject && (
          <p className="text-ink-fainter text-xs">
            导出评审包 / 项目包需要先打开一个项目；导入项目包可直接使用。
          </p>
        )}
        {c.reviewExport !== null && (
          <ReviewExportResultView notice={c.reviewExport} onClose={c.clearReviewExport} />
        )}
        {c.reviewImport !== null && (
          <ReviewImportResultView notice={c.reviewImport} onClose={c.clearReviewImport} />
        )}
        {c.projectExport !== null && (
          <ProjectExportResultView notice={c.projectExport} onClose={c.clearProjectExport} />
        )}
        {c.projectImport !== null && (
          <ProjectImportResultView
            notice={c.projectImport}
            onClose={c.clearProjectImport}
            onOpenProject={onOpenProject}
          />
        )}
      </div>
    </section>
  );
};
