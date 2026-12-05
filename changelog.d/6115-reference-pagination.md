## Fixed

参考素材库分页（#6115）：「下一页」不再按「本页满 60 条」推断 —— 资产列表接口回**总条数**（与列表同一套过滤），controller 用 `referencePagination` 派生 `hasMore` / `totalPages`；末页（哪怕正好 60 条）即禁用，页码显示「第 N / M 页 · 共 X 条」，翻页不会翻出空页并误报「没有匹配的参考素材」。
