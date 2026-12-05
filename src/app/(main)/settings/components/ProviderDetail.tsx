"use client";

/**
 * 供应商详情（规范 17 §17.2 第③层，#3501）：内联可编辑的连接参数 + 该供应商下的
 * 模型清单。
 *
 * 为什么详情是内联表单而不是又一个弹窗：用户对照截图里的「左列供应商、右列详情」
 * 心智模型改 Base URL / 密钥；开弹窗会把这层对照关系挡掉。表单草稿是组件本地态，
 * 父级用 `key={provider.id}` 挂载 —— 切供应商时整棵重建，不需要 effect 同步。
 *
 * #3517 起**没有「保存」按钮**：字段失焦即落库（判据是「与库里那份有无差异」，
 * 无差异不写）。最容易出事的顺序是「改完 Base URL 直接点测试连接」—— 有保存按钮时
 * 用户会忘了点，探测拿的是旧地址，界面于是自相矛盾。接口格式也不再属于供应商，
 * 而是模型级配置（同一供应商下文本 / 图片 / 视频模型可能各用一套协议）。
 *
 * 本组件只留「草稿状态 + 落库 / 探测 / 存为预置」这一层：连接参数那一块与一行
 * 模型各自的 JSX 都在同目录的子组件里（函数长度硬闸，规范 §12.13）。所有读写都经
 * `use-settings-providers`（第②层）与 `use-provider-model-dialogs`（弹窗态）；
 * 本组件不直接发请求。
 *
 * 「保存为预置」（ISSUE #5880）与失焦即保存是**两档不同的落点**：前者写进入库的
 * `builtin-providers.json`（跟代码走、要随代码提交才能到别人机器），后者只落本机
 * 数据库。所以前者是一颗显式按钮、只在开发检出出现（`presetEditable`，与写入侧
 * 同一条 isDevCheckout），并且把**还没失焦落库的草稿**一起写进基线。
 */

import { useState } from "react";
import { Plus } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { EmptyState } from "~/components/ui/empty-state";
import {
  providerFormFromView,
  providerSaveDraft,
  validateProviderForm,
  type ProviderFormErrors,
  type ProviderFormValues,
} from "~/lib/llm/provider-form";
import { REMOTE_MODEL_KINDS, type RemoteModelKind } from "~/lib/llm/types";
import {
  parseCapabilities,
  parseInputTypes,
  parseOutputTypes,
  parseReasoningLevels,
  parseReasoningParamMapping,
} from "~/lib/llm/provider-types";

import type { ProviderModelDialogs } from "../hooks/use-provider-model-dialogs";
import type {
  ProviderActionResult,
  ProviderView,
  SettingsProviders,
} from "../hooks/use-settings-providers";
import type { UsageTestDialogs } from "../hooks/use-usage-test-dialogs";

import { ProviderConnectionFields, type ProviderProbeMsg } from "./ProviderConnectionFields";
import { ProviderModelRow } from "./ProviderModelRow";

/** 库列里的 `kind` 收窄成词表值（认不出 ⇒ 文本模型）。 */
function isRemoteModelKindValue(value: string): value is RemoteModelKind {
  const kinds: ReadonlyArray<string> = REMOTE_MODEL_KINDS;
  return kinds.includes(value);
}

export function ProviderDetail({
  d,
  p,
  provider,
  usage,
}: {
  d: ProviderModelDialogs;
  p: SettingsProviders;
  provider: ProviderView;
  usage: UsageTestDialogs;
}) {
  const [form, setForm] = useState(() => providerFormFromView(provider));
  const [errors, setErrors] = useState<ProviderFormErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saved" | "saving">("idle");
  const [probing, setProbing] = useState(false);
  const [probeMsg, setProbeMsg] = useState<ProviderProbeMsg>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [presetState, setPresetState] = useState<"idle" | "saved" | "saving">("idle");
  const [presetMsg, setPresetMsg] = useState<string | null>(null);

  const models = p.models.filter((model) => model.providerId === provider.id);

  /** 受控输入的统一更新口：改字就把「已保存」提示收回去（它只对上一次提交成立）。 */
  function updateForm(patch: Partial<ProviderFormValues>) {
    setSaveState("idle");
    setForm((prev) => ({ ...prev, ...patch }));
  }

  /** 失焦即保存（#3517）：详情页不再有「保存」按钮 —— 用户改完 Base URL 直接点
   *  「测试连接」时，最容易发生的正是忘了保存、拿旧地址去探。
   *  判据是「与库里那份有没有差异」：没有差异就不写库（切个焦点不该产生写操作）；
   *  字段不合法时只报错、不写库（半截地址落库比不保存更难查）。 */
  async function commit(next: ProviderFormValues = form) {
    const nextErrors = validateProviderForm(next);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    const draft = providerSaveDraft(next, provider.id);
    if (
      draft.name === provider.name &&
      draft.baseUrl === provider.baseUrl &&
      draft.apiKey === undefined
    ) {
      return;
    }
    setError(null);
    setSaveState("saving");
    const result = await p.saveProvider(draft);
    if (!result.ok) {
      setSaveState("idle");
      setError(result.error ?? "保存失败");
      return;
    }
    setSaveState("saved");
    /* 密钥写进去之后立刻清空输入框：明文只该在这次提交里存在，留在框里会让
     * 「已保存密钥；留空保持不变」的提示与画面自相矛盾。 */
    if (draft.apiKey !== undefined) {
      setForm((prev) => ({ ...prev, apiKey: "", clearApiKey: false }));
    }
  }

  /** 详情页「测试连接」：带上当前草稿（尚未保存的 Base URL / 密钥也生效）；
   *  密钥留空时服务端按 `providerId` 取已保存值，浏览器始终拿不到明文。
   *  接口格式由服务端按「该供应商下各模型用到的格式」逐个试（#3517）。
   *  成功后重取一次清单（#3577）：服务端已把探测到的模型目录补进名下
   *  （缺的插成停用行），不重取的话新行要点别处才出现。 */
  async function testProvider() {
    setProbing(true);
    setProbeMsg(null);
    try {
      const typedKey = form.apiKey.trim();
      const out = await p.probe({
        providerId: provider.id,
        baseUrl: form.baseUrl.trim() || undefined,
        ...(typedKey === "" ? {} : { apiKey: typedKey }),
      });
      setProbeMsg({ kind: out.ok ? "ok" : "err", text: out.detail });
      if (out.ok) {
        p.refetch();
      }
    } finally {
      setProbing(false);
    }
  }

  /** 保存为预置（ISSUE #5880）：把**这一屏**写进入库基线 `builtin-providers.json`。
   *  与失焦即保存刻意分开 —— 那颗按钮是开发期显式动作，写完还要随代码提交才到
   *  别人机器；所以它一并把界面上的草稿（改名 / 改 Base URL / 加删改模型）写进基线，
   *  不等失焦。显隐与写入同一条判据（`presetEditable` ⇔ 服务端 isDevCheckout）。 */
  async function saveAsPreset() {
    const nextErrors = validateProviderForm(form);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    setPresetMsg(null);
    setPresetState("saving");
    const result = await p.saveAsPreset({
      id: provider.id,
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim().replace(/\/$/, ""),
      /* 视图里的 JSON 列是 `unknown`（`modelView` 原样下发），写回基线前要按
       * 同一套解析器收窄一次 —— 与设置页模型弹窗吃的是同一把尺。
       *
       * **`apiFormat` 不下发**：视图给的是**生效值**（模型自己的 → 供应商默认），
       * 而基线只该存「模型自己声明的那一格」。把生效值写回去，等于给每条模型
       * 钉死一份供应商默认格式 —— 供应商换格式时它不会跟着走，界面上又看不出
       * 来那份声明是模型自己的还是继承来的。
       *
       * 视图下发的 `kind` 是宽 `string`（库列），按词表收窄一次：认不出的那一格
       * 按文本模型落盘，与模型弹窗的回落口径一致。 */
      models: models.map((model) => ({
        name: model.name,
        kind: isRemoteModelKindValue(model.kind) ? model.kind : "chat",
        enabled: model.enabled,
        capabilities: parseCapabilities(model.capabilities),
        contextWindow: model.contextWindow,
        inputTypes: parseInputTypes(model.inputTypes),
        maxOutputTokens: model.maxOutputTokens,
        outputTypes: parseOutputTypes(model.outputTypes),
        reasoningLevels: parseReasoningLevels(model.reasoningLevels),
        reasoningParamMapping: parseReasoningParamMapping(model.reasoningParamMapping),
      })),
    });
    if (!result.ok) {
      setPresetState("idle");
      setPresetMsg(result.error ?? "保存为预置失败");
      return;
    }
    setPresetState("saved");
    /* 先把当前草稿落回本机（这一步原本由失焦触发），否则界面显示「已存为预置」
     * 而本机库还是旧的，两边自相矛盾。失败不影响「已写入基线」这个事实。 */
    void commit();
    setPresetMsg(
      `已把「${form.name.trim()}」存为预置（${result.relPath ?? ""}）· 记得随代码提交。`,
    );
  }

  async function runModelAction(action: Promise<ProviderActionResult>) {
    const result = await action;
    setError(result.ok ? null : (result.error ?? "操作失败"));
  }

  return (
    <div className="min-w-0">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="u-title truncate">供应商详情</h3>
          {provider.builtIn && (
            <Badge size="xs" tone="primary">
              预置
            </Badge>
          )}
        </div>
        {provider.builtIn && p.presetEditable && (
          <Button
            className="text-muted-foreground hover:text-ink shrink-0 rounded-lg"
            disabled={presetState === "saving"}
            onClick={() => {
              void saveAsPreset();
            }}
            size="xs"
            variant="outline"
          >
            {presetState === "saving" ? "写入中…" : "保存为预置"}
          </Button>
        )}
        {!provider.builtIn && (
          <Button
            className="text-muted-foreground hover:text-danger-strong shrink-0 rounded-lg"
            onClick={() => {
              setConfirmDelete(true);
            }}
            size="xs"
            variant="outline"
          >
            删除供应商
          </Button>
        )}
      </div>

      {provider.builtIn && (
        <p className="text-muted-foreground text-2xs mb-3 leading-relaxed">
          预置供应商：在下方填好 API Key 即可使用；Base URL 与模型清单随应用预置，
          升级时只补缺、不会覆盖你的密钥 / 启停 / 改名。模型可以停用，供应商本身不可删除。
          {p.presetEditable && (
            <> 你在这里的改动只落本机；要让改动随代码到别人机器，点「保存为预置」。</>
          )}
        </p>
      )}

      {presetMsg !== null && (
        <p
          className={
            presetState === "saved"
              ? "text-2xs text-ink-fainter mb-3 leading-relaxed"
              : "text-2xs text-danger-strong mb-3 leading-relaxed"
          }
        >
          {presetMsg}
        </p>
      )}

      <ProviderConnectionFields
        error={error}
        errors={errors}
        form={form}
        onChange={updateForm}
        onClearKey={() => {
          const next = { ...form, clearApiKey: true };
          setForm(next);
          void commit(next);
        }}
        onCommit={() => {
          void commit();
        }}
        onTest={() => {
          void testProvider();
        }}
        onUndoClearKey={() => {
          setForm((prev) => ({ ...prev, clearApiKey: false }));
        }}
        probeMsg={probeMsg}
        probing={probing}
        provider={provider}
        saveState={saveState}
      />

      <div className="border-border-subtle mb-2 flex items-center gap-2 border-b pb-1.5">
        <h3 className="u-title">模型列表</h3>
        <span className="text-ink-fainter text-2xs tabular-nums">{models.length}</span>
        <Button
          aria-label="添加模型到当前供应商"
          className="text-muted-foreground hover:text-ink text-2xs ml-auto rounded-md px-2"
          onClick={() => {
            d.openAddModel(provider.id);
          }}
          size="xs"
          variant="outline"
        >
          <Plus aria-hidden className="size-4" data-icon="inline-start" />
          添加模型
        </Button>
      </div>

      {models.length === 0 ? (
        <EmptyState
          action={
            <Button
              onClick={() => {
                d.openAddModel(provider.id);
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              添加模型
            </Button>
          }
          description="点「添加模型」加入模型 ID 与窗口配置。"
          title="这个供应商下还没有模型"
          variant="panel"
        />
      ) : (
        <div className="flex flex-col gap-1.5">
          {models.map((model) => (
            <ProviderModelRow
              d={d}
              key={model.id}
              model={model}
              onAction={runModelAction}
              p={p}
              provider={provider}
              usage={usage}
            />
          ))}
        </div>
      )}

      <ConfirmDialog
        confirmLabel="删除"
        danger
        description={`删除后，「${provider.name}」下的 ${String(models.length)} 个模型会一并移除，且无法恢复。`}
        onClose={() => {
          setConfirmDelete(false);
        }}
        onConfirm={() => {
          void (async () => {
            const result = await p.deleteProvider(provider.id);
            setConfirmDelete(false);
            if (!result.ok) {
              setError(result.error ?? "删除失败");
            }
          })();
        }}
        open={confirmDelete}
        pending={p.busy}
        title="删除供应商？"
      />
    </div>
  );
}
