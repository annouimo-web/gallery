// 陈列室的核心业务对象。这里只表达业务认识，不绑定 D1 表、API 或页面。
// 日期时间使用 UTC ISO 8601；未知历史日期为 null。
// ID 是稳定字符串；日常新增由后端生成 UUID，维护方案可预先生成 UUID，历史 ID 保留。

/** 作品类型由后端维护，前端读取；不限定为图书、教材、动画。 */
export interface WorkType {
    id: string;
    name: string;
}

/** 作品表示内容本身，而不是某个译本、排版或载体；收录不表示阅读承诺。 */
export interface Work {
    id: string;
    title: string;
    typeId: string;
    creator: string | null; // 作者、导演等创作者，用普通文本表达。
    releaseYear: number | null; // 原著首次出版或作品首次发行的年份。
    progressScale: ProgressScale | null; // 作品统一计量；null 表示不记录中间进度。
}

/** 作品的进度计量方式，例如 20 章、86 节、24 集或 100 %。 */
export interface ProgressScale {
    unit: string;
    total: number | null; // 总量未知时为 null，不使用特殊数值代替。
}

/** 一次独立的接触经历；重读时建立新经历，不覆盖原来的经历。 */
export interface Experience {
    id: string;
    workId: string;
    startedAt: string | null; // 历史开始日期可能未知。
    completed: boolean; // 完成事实独立于时间：历史完成日期可以未知。
    completedAt: string | null; // 未完成或完成日期未知时为 null。
}

/** 每次确认记录当前位置；一次可以跨越多个章节，也可以只读完半章。 */
export interface ProgressRecord {
    id: string;
    experienceId: string;
    occurredAt: string | null; // 日常自动取当前时间；历史日期确实未知时保留 null。
    progress: number; // 可为小数；单位和总量来自所属作品，不逐条复制。
}

/** 管理端唯一首页，由人维护有序作品引用；不改变作品经历。 */
export interface Home {
    workIds: string[];
}

/** 私人清单以 Markdown 表达结构，用 {{work:ID}} 引用真实作品。 */
export interface Collection {
    id: string;
    name: string;
    content: string; // Markdown 正文是引用与组织结构的唯一来源。
    archived: boolean; // 归档只改变清单的展示位置，可恢复。
}
