# Gallery

Annouimo 陈列室的独立业务后端。公开展示与私人管理前端归 [website](https://github.com/annouimo-web/website)，业务数据归 [gallery-storage](https://github.com/annouimo-web/gallery-storage)。

## 当前主线

重新研究数据模型和核心业务规则，采用 GitHub 作为权威数据源。本分支从干净的代码树开始，尚未建设正式后端、接口或迁移程序。旧业务设计待研究者逐项讨论，不直接继承。

- [组织级架构](https://github.com/annouimo-web/.github/blob/main/docs/architecture.md) · [协作约定](https://github.com/annouimo-web/.github/blob/main/docs/collaboration.md)
- [GitHub 写入性能实验](docs/agents/github-storage-benchmark/README.md)
- [旧实现归档](https://github.com/annouimo-web/gallery/tree/eb2d8862c0d339a9902c7cb9c734740305ec756c)：仅用于按需查阅和迁移，旧 Worker 和 D1 在完成迁移前保留。

`dev` 为新后端的长期开发分支；重要阶段经人工明确批准后才合入 `main`。当前 main 为旧实现归档，不代表新后端已上线。
