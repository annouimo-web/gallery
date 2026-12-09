// 陈列室的核心业务对象。这里只表达业务认识，不绑定 D1 表、API 或页面。
// 当前为研究中的模型；经历结束事实及日期的具体表示尚未定稿。

/** 作品类型由后端维护，前端读取；不限定为图书、教材、动画。 */
export interface WorkType {
    id: string;
    name: string;
}

/** 作品是被收录的对象，不因尚未阅读而具有“想读”状态。 */
export interface Work {
    id: string;
    title: string;
    typeId: string;
}

/** 一段经历的进度计量方式，例如 20 章、86 节、24 集或 100 %。 */
export interface ProgressScale {
    unit: string;
    total: number | null; // 总量未知时为 null，不使用特殊数值代替。
}

/** 一次独立的接触经历；重读时建立新经历，不覆盖原来的经历。 */
export interface Experience {
    id: string;
    workId: string;
    startedAt: string | null; // 历史开始日期可能未知；日期精度待定。
    endedAt: string | null;   // 当前草稿：null 表示尚未结束。
    progressScale: ProgressScale | null; // 每段经历采用一种计量方式；可不记录中间进度。
}

/** 每次确认记录当前位置；一次可以跨越多个章节，也可以只读完半章。 */
export interface ProgressRecord {
    id: string;
    experienceId: string;
    occurredAt: string | null;
    progress: number; // 可为小数；单位和总量来自所属经历，不逐条复制。
}

/** 清单独立组织作品，可同时收录同一作品，不改变经历。 */
export interface Collection {
    id: string;
    name: string;
    workIds: string[];
}
