"use client";

/**
 * `form-rhf.tsx` —— react-hook-form（RHF）绑定层 · shadcn `form.tsx` 改名而来。为何改名：项目早有自立的 `ui/form-field.tsx` 导出同名 `FormField`（`ui/field` 薄封装，补 `htmlFor` / `aria-describedby` / 错误行三件套，见 §16.2.4.26），两个同名只要 import 错模块就会静默用错实现。
 * 为何不删：`docs/standards/16-shadcn-ui与表单校验.md` §16.2.4.8 与 §16.5 已把「不接入 RHF · 字段级校验住 `src/lib/<domain>/*-schema.ts` · 集合级留 controller」作为决策登记，并把这份 `form.tsx` 记为「已装、代码保留以便未来接入 RHF 时不用重新装」；当前 src 内 **0 消费点**，是为将来预留、不是死代码。
 */
import * as React from "react";
import {
  Controller,
  type ControllerProps,
  type FieldPath,
  type FieldValues,
  FormProvider,
  useFormContext,
} from "react-hook-form";

import { cn } from "~/lib/utils";
import { Label } from "~/components/ui/label";

const Form = FormProvider;

type FormFieldContextValue<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
> = {
  name: TName;
};

export const FormFieldContext = React.createContext<FormFieldContextValue | null>(null);

const FormField = <
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
>({
  ...props
}: ControllerProps<TFieldValues, TName>) => {
  /* Context value 每次渲染现造对象会让所有消费者重渲（E4）；name 是原始值，
   * 依赖写清后只有字段名变化才换引用。 */
  const contextValue = React.useMemo<FormFieldContextValue>(
    () => ({ name: props.name }),
    [props.name],
  );
  return (
    <FormFieldContext.Provider value={contextValue}>
      <Controller {...props} />
    </FormFieldContext.Provider>
  );
};

type FormItemContextValue = {
  id: string;
};

export const FormItemContext = React.createContext<FormItemContextValue | null>(null);

function useFormField() {
  const fieldContext = React.useContext(FormFieldContext);
  const itemContext = React.useContext(FormItemContext);
  const { getFieldState, formState } = useFormContext();

  if (fieldContext === null) {
    throw new Error("useFormField should be used within <FormField>");
  }
  if (itemContext === null) {
    throw new Error("useFormField should be used within <FormItem>");
  }

  const fieldState = getFieldState(fieldContext.name, formState);

  const { id } = itemContext;

  return {
    id,
    name: fieldContext.name,
    formItemId: `${id}-form-item`,
    formDescriptionId: `${id}-form-item-description`,
    formMessageId: `${id}-form-item-message`,
    ...fieldState,
  };
}

const FormItem = ({ className, ...props }: React.ComponentProps<"div">) => {
  const id = React.useId();
  /* useId 在组件生命周期内稳定，value 只需算一次；每次重渲换引用会让字段下所有消费者跟着重渲。 */
  const contextValue = React.useMemo<FormItemContextValue>(() => ({ id }), [id]);

  return (
    <FormItemContext.Provider value={contextValue}>
      <div className={cn("grid gap-2", className)} data-slot="form-item" {...props} />
    </FormItemContext.Provider>
  );
};

const FormLabel = ({ className, ...props }: React.ComponentProps<typeof Label>) => {
  const { error, formItemId } = useFormField();

  return (
    <Label
      className={cn(error && "text-destructive", className)}
      data-slot="form-item-label"
      htmlFor={formItemId}
      {...props}
    />
  );
};

function FormControl(props: React.PropsWithChildren) {
  const { error, formItemId, formDescriptionId, formMessageId } = useFormField();

  const child = React.Children.only(props.children);
  if (!React.isValidElement<Record<string, unknown>>(child)) {
    throw new Error("FormControl 需要一个 React 元素子节点");
  }
  // oxlint-disable-next-line no-clone-element -- FormControl 的契约就是「把 id / aria-* 合并进调用方给的单个子元素」（Radix Form 同一形态），子元素类型由调用处决定；不 clone 就得要求每个调用处自己拼字段
  return React.cloneElement(child, {
    id: formItemId,
    "aria-describedby": error ? `${formDescriptionId} ${formMessageId}` : formDescriptionId,
    "aria-invalid": !!error,
  });
}

const FormDescription = ({ className, ...props }: React.ComponentProps<"p">) => {
  const { formDescriptionId } = useFormField();

  return (
    <p
      className={cn("text-ink-soft text-sm", className)}
      data-slot="form-item-description"
      id={formDescriptionId}
      {...props}
    />
  );
};

const FormMessage = ({ className, ...props }: React.ComponentProps<"p">) => {
  const { error, formMessageId } = useFormField();
  const body = error ? String(error.message ?? "") : props.children;

  const hasBody = Boolean(body);
  if (!hasBody) {
    return null;
  }

  return (
    <p
      className={cn("text-destructive text-sm", className)}
      data-slot="form-item-message"
      id={formMessageId}
      {...props}
    >
      {body}
    </p>
  );
};

export {
  useFormField,
  Form,
  FormItem,
  FormLabel,
  FormControl,
  FormDescription,
  FormMessage,
  FormField,
};
