/**
 * tests/helpers/render-with-providers.tsx — 兼容转发层（实现已迁入 `tests/harness/render-with-providers`）。
 *
 * @deprecated 新用例从 `tests/harness` 取 `renderFeature(ui, options)`（真实 QueryClient +
 * tRPC 管线，默认包 `ToastProvider`）或同名的 `createTestQueryClient`；本文件只保留旧路径转发，
 * 不再承载实现（`scripts/gates/check-legacy-test-helpers.cjs` 按引用只减不增判）。
 */
export {
  createTestQueryClient,
  renderWithProviders,
  type ProvidersOptions,
} from "../harness/render-with-providers";
