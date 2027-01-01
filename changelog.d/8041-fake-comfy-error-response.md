## Fixed

- 测试 harness 的 fake ComfyUI HTTP 服务 500 回包不再透传捕获到的异常 message / 堆栈（CodeQL
  `js/stack-trace-exposure`，`tests/harness/fakes.ts`），改为固定文案「fake comfy 处理请求失败」；
  失败仍按 500 状态返回，只是不再把异常对象的信息回给调用方。
