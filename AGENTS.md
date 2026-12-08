# AI 协作

遵循组织级[协作约定](https://github.com/annouimo-web/.github/blob/main/docs/collaboration.md)及[架构总纲](https://github.com/annouimo-web/.github/blob/main/docs/architecture.md)。接手时先读 README，核对 dev/main、未合并变更及实际运行状态。

- 本工程负责陈列室的完整业务后端，不维护公开或管理前端。通过 Cloudflare Service Bindings 提供分离的公开读取、私人管理入口；不提供公网入口。凭证仅存在服务端，预览不得读取或写入生产私人数据。
- GitHub 文件与原生 Git 历史是权威数据。日常写入采用 GraphQL createCommitOnBranch 直接提交、检查版本；缓存仅为派生数据，不建设双写、队列或自建版本控制。正式数据仓库私有化后才能导入真实数据。
- 与研究者共同讨论数据结构和重要业务规则；用真实高层代码表达已确认的规则。复杂实现按职责组织，按需放入就近 agents/；工程级自治资料放入 docs/agents/。不预建尚未需要的接口、框架、目录和规范。
- 旧代码只按需查阅，旧具体设计不视为新系统要求；不擅自迁移、覆盖或删除历史数据。
- 小步成果进入 dev，独立较大任务按需开短期分支。仅经明确人工授权合入 main 或操作生产。说明实际验证、阻碍和待讨论问题；正式研究记录由研究者触发。
