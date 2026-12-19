"use client";

import { RotateCcw, Save, Trash2 } from "lucide-react";
import { useState } from "react";

import { clamp, clampInt } from "~/lib/clamp";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FormField } from "~/components/ui/form-field";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { TruncatedText } from "~/components/ui/truncated-text";
import type { ModelCapability } from "~/lib/llm/provider-types";
import type { ModelTestController } from "./hooks/use-model-test";

/** 对话系统提示词、采样参数与预设；不支持的能力显式禁用。 */
export const ModelTestChatParameterControls = ({ c }: { c: ModelTestController }) => {
  const [presetName, setPresetName] = useState("");
  const capabilities = c.selectedCandidate?.capabilities;
  const supports = (capability: ModelCapability) =>
    c.selectedCandidate?.local === true ||
    capabilities === undefined ||
    capabilities.length === 0 ||
    capabilities.includes(capability);
  const supportsSystemMessages = supports("system-messages");
  const supportsTemperature = supports("temperature");
  const supportsTopP = supports("top-p");
  const supportsMaxTokens = supports("max-tokens");
  const parameters = c.chatParameters;
  const patchNumber = <K extends "maxTokens" | "temperature" | "topP">(
    key: K,
    raw: string,
    min: number,
    max: number,
    integer: boolean,
  ) => {
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      return;
    }
    const clamped = integer ? clampInt(value, min, max) : clamp(value, min, max);
    c.patchChatParameter(key, clamped);
  };

  return (
    <div className="border-border bg-surface-1 flex flex-col gap-3 rounded-lg border p-3">
      <FormField
        hint={
          supportsSystemMessages ? "作为 system 消息随本次请求发送" : "当前模型未声明支持系统消息"
        }
        id="model-test-system-prompt"
        label="系统提示词"
        labelClassName="mb-1.5"
      >
        {(a11y) => (
          <Textarea
            {...a11y}
            className="min-h-20 resize-y"
            disabled={!supportsSystemMessages}
            onChange={(event) => {
              c.patchChatParameter("systemPrompt", event.target.value);
            }}
            rows={3}
            value={parameters.systemPrompt}
          />
        )}
      </FormField>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <FormField
          hint={supportsTemperature ? undefined : "当前模型未声明支持 Temperature"}
          id="model-test-temperature"
          label="Temperature"
          labelClassName="mb-1.5"
        >
          {(a11y) => (
            <Input
              {...a11y}
              disabled={!supportsTemperature}
              max={2}
              min={0}
              onChange={(event) => {
                patchNumber("temperature", event.target.value, 0, 2, false);
              }}
              step={0.1}
              type="number"
              value={parameters.temperature}
            />
          )}
        </FormField>
        <FormField
          hint={supportsTopP ? undefined : "当前模型未声明支持 Top P"}
          id="model-test-top-p"
          label="Top P"
          labelClassName="mb-1.5"
        >
          {(a11y) => (
            <Input
              {...a11y}
              disabled={!supportsTopP}
              max={1}
              min={0}
              onChange={(event) => {
                patchNumber("topP", event.target.value, 0, 1, false);
              }}
              step={0.05}
              type="number"
              value={parameters.topP}
            />
          )}
        </FormField>
        <FormField
          hint={supportsMaxTokens ? undefined : "当前模型未声明支持最大 Token"}
          id="model-test-max-tokens"
          label="最大 Token"
          labelClassName="mb-1.5"
        >
          {(a11y) => (
            <Input
              {...a11y}
              disabled={!supportsMaxTokens}
              max={1_000_000}
              min={1}
              onChange={(event) => {
                patchNumber("maxTokens", event.target.value, 1, 1_000_000, true);
              }}
              step={1}
              type="number"
              value={parameters.maxTokens}
            />
          )}
        </FormField>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <FormField
          className="min-w-48 flex-1"
          id="model-test-preset-name"
          label="参数预设"
          labelClassName="mb-1.5"
        >
          {(a11y) => (
            <Input
              {...a11y}
              onChange={(event) => {
                setPresetName(event.target.value);
              }}
              placeholder="预设名称"
              value={presetName}
            />
          )}
        </FormField>
        <Button
          disabled={presetName.trim() === ""}
          onClick={() => {
            c.saveChatPreset(presetName);
            setPresetName("");
          }}
          size="sm"
          variant="outline"
        >
          <Save className="size-3.5" data-icon="inline-start" />
          保存预设
        </Button>
        <Button onClick={c.resetChatParameters} size="sm" variant="ghost">
          <RotateCcw className="size-3.5" data-icon="inline-start" />
          恢复默认
        </Button>
      </div>
      {c.chatPresets.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {c.chatPresets.map((preset) => (
            <Badge className="inline-flex items-center gap-1" key={preset.id} variant="outline">
              <Button
                className="h-auto px-1 py-0"
                onClick={() => {
                  c.applyChatPreset(preset.id);
                }}
                size="sm"
                variant="ghost"
              >
                <TruncatedText className="max-w-40 truncate">{preset.name}</TruncatedText>
              </Button>
              <Button
                aria-label={`删除预设 ${preset.name}`}
                className="h-auto px-1 py-0"
                onClick={() => {
                  c.deleteChatPreset(preset.id);
                }}
                size="sm"
                variant="ghost"
              >
                <Trash2 className="size-3" data-icon="inline-start" />
              </Button>
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
};
