"use client";

// 控制台顶部的「AI 自主成片」最小表单（视图第③层，纯展示 + 回调，不做 IO）。
// 给不写代码的用户一条最短路径：选项目 → 一句话创意 → 是否自动评审 → 发起。
// 发起动作由 `useConsoleAgentFilm` 触发 tRPC，成功后视图跳到项目主页操纵台看进度。

import { Clapperboard, Play, RotateCw } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { FormField } from "~/components/ui/form-field";
import { Label } from "~/components/ui/label";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { Textarea } from "~/components/ui/textarea";

import type { ConsoleAgentFilmController } from "./hooks/use-console-agent-film";

export type ConsoleAgentFilmFormProps = {
  controller: ConsoleAgentFilmController;
  onSubmit: () => void;
};

export const ConsoleAgentFilmForm = ({ controller, onSubmit }: ConsoleAgentFilmFormProps) => {
  const a = controller;
  return (
    <section
      aria-labelledby="console-ai-film-heading"
      className="border-border-subtle bg-card mb-4 rounded-xl border p-4"
      data-testid="console-agent-film-form"
    >
      <div className="flex flex-col gap-1">
        <h2
          className="text-ink flex items-center gap-1.5 text-sm font-semibold"
          id="console-ai-film-heading"
        >
          <Clapperboard aria-hidden size={16} />
          AI 自主成片
        </h2>
        <p className="text-ink-muted text-xs leading-relaxed">
          不想开终端也能做片：选项目、写一句话创意即可发起。run 在服务端持续推进，不受控制台单条命令
          10 分钟上限与切页回收影响；进度、暂停与审批都在项目主页的「AI 自主成片」操纵台。
        </p>
      </div>

      <form
        className="mt-3 grid gap-3 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_auto] md:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <FormField
          id="console-agent-film-project"
          label="项目"
          labelClassName="text-ink-muted text-2xs mb-1 font-medium"
        >
          {(a11y) => (
            <NativeSelect
              {...a11y}
              aria-label="自主成片项目"
              className="w-full"
              disabled={a.busy || a.projectsLoading || a.projects.length === 0}
              onChange={(event) => {
                a.setProjectId(event.target.value);
              }}
              value={a.projectId}
            >
              {a.projects.length === 0 ? (
                <NativeSelectOption value="">
                  {a.projectsLoading ? "正在读取项目…" : "还没有可用项目"}
                </NativeSelectOption>
              ) : (
                a.projects.map((project) => (
                  <NativeSelectOption key={project.id} value={project.id}>
                    {project.name}
                  </NativeSelectOption>
                ))
              )}
            </NativeSelect>
          )}
        </FormField>

        <FormField
          id="console-agent-film-idea"
          label="一句话创意"
          labelClassName="text-ink-muted text-2xs mb-1 font-medium"
        >
          {(a11y) => (
            <Textarea
              {...a11y}
              aria-label="一句话创意"
              className="min-h-8 px-2.5 py-1.5 text-xs md:text-xs"
              disabled={a.busy}
              maxLength={a.ideaMaxChars}
              onChange={(event) => {
                a.setIdea(event.target.value);
              }}
              placeholder="例如：一个月球修理工捡到旧飞船的治愈短片"
              value={a.idea}
            />
          )}
        </FormField>

        <Button
          className="h-8 shrink-0 justify-self-start md:justify-self-auto"
          data-testid="console-agent-film-start"
          disabled={!a.canStart}
          size="sm"
          type="submit"
          variant="primary"
        >
          <Play data-icon="inline-start" size={16} />
          {a.busy ? "正在发起…" : "发起自主成片"}
        </Button>
      </form>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Checkbox
            aria-label="自动评审"
            checked={a.autoReview}
            disabled={a.busy}
            id="console-auto-review"
            onCheckedChange={(checked) => {
              a.setAutoReview(checked === true);
            }}
          />
          <Label
            className="text-ink-muted cursor-pointer text-xs font-normal"
            htmlFor="console-auto-review"
          >
            生图后自动逐镜评审（不合格自动抽卡重生成）
          </Label>
        </div>
        <span className="text-ink-fainter text-2xs tabular-nums">
          {a.idea.length}/{a.ideaMaxChars}
        </span>
      </div>

      {a.projectsError !== "" && (
        <div
          className="border-destructive/30 bg-destructive/5 mt-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2"
          role="alert"
        >
          <span className="text-destructive text-xs">{a.projectsError}</span>
          <Button
            className="ml-auto"
            onClick={a.reloadProjects}
            size="xs"
            type="button"
            variant="outline"
          >
            <RotateCw data-icon="inline-start" size={14} />
            重试
          </Button>
        </div>
      )}

      {!a.projectsLoading && a.projects.length === 0 && a.projectsError === "" && (
        <p className="text-ink-muted mt-2 text-xs">
          还没有可用项目：先到首页新建一个项目（会自动同步到服务端），再回来发起。
        </p>
      )}

      {a.error !== "" && (
        <p className="text-destructive mt-2 text-xs" role="alert">
          {a.error}
        </p>
      )}
    </section>
  );
};
