## Fixed

- `db:cas-gc` 的引用面补上备份快照清单（blobs + artifacts）的哈希，避免只被产物清单引用的 CAS 对象被误判孤儿并删除。
