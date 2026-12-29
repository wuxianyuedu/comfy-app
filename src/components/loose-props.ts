type RequiredKeys<T> = {
  [K in keyof T]-?: Record<string, never> extends Pick<T, K> ? never : K;
}[keyof T];

/** 可选属性显式允许 undefined 的组件入参形状（供第三方 / 热点边界在调用点收口）。 */
export type LooseOptionalProps<T> = Pick<T, RequiredKeys<T>> & {
  [K in Exclude<keyof T, RequiredKeys<T>>]?: T[K] | undefined;
};

/** 去掉值为 undefined 的属性，避免第三方组件收到显式 undefined；调用方显式给出目标类型。 */
export function withoutUndefined<T extends object>(props: object): T {
  const cleaned: Record<string, unknown> = { ...props };
  for (const [key, value] of Object.entries(cleaned)) {
    if (value === undefined) {
      Reflect.deleteProperty(cleaned, key);
    }
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 删除 undefined 键后运行时已收口，泛型无法在类型层表达
  return cleaned as unknown as T;
}
