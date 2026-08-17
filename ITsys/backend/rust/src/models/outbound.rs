use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_with::serde_as;

/// 出库管理主结构
#[serde_as]
#[derive(Serialize, sqlx::FromRow)]
pub struct Outbound {
    // #[serde_as(as = "serde_with::DisplayFromStr")]
    pub id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub out_code: Option<String>,
    pub applicant: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub executor: Option<String>,
    pub out_at: DateTime<Utc>,
    pub inventory_code: String,
    pub quantity: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    // 以下字段通过JOIN inventory表动态获取，不存储在outbound表
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sku_code: Option<String>, // 关联inventory表获取
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sku_name: Option<String>, // 关联sku_catalog获取（可选）
}

/// 创建出库请求
#[derive(Deserialize)]
pub struct CreateOutboundReq {
    pub sku_code: String, // 新增：SKU编码（必填）
    #[serde(default)]
    pub inventory_code: Option<String>, // 改为可选：指定具体批次
    pub quantity: i32,
    pub applicant: String,
    #[serde(default)]
    pub executor: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

/// 更新出库请求
#[derive(Deserialize)]
pub struct UpdateOutboundReq {
    #[serde(default)]
    pub quantity: Option<i32>,
    #[serde(default)]
    pub applicant: Option<String>,
    #[serde(default)]
    pub executor: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

/// 查询出库参数
#[derive(Deserialize)]
pub struct QueryOutboundParams {
    #[serde(default)]
    pub sku_code: Option<String>, // 新增：按SKU查询（查inventory表）
    #[serde(default)]
    pub inventory_code: Option<String>,
    #[serde(default)]
    pub applicant: Option<String>,
    #[serde(default)]
    pub executor: Option<String>,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub end_date: Option<String>,
    #[serde(default)]
    pub keyword: Option<String>,
    #[serde(default)]
    pub sku_name: Option<String>, // 模糊查询SKU名称
    #[serde(default = "default_page")]
    pub page: u32,
    #[serde(default = "default_page_size")]
    pub page_size: u32,
}

fn default_page() -> u32 {
    1
}

fn default_page_size() -> u32 {
    20
}

/// 出库列表响应
#[derive(Serialize)]
pub struct OutboundListResponse {
    pub items: Vec<Outbound>,
    pub total: i64,
    pub page: u32,
    pub page_size: u32,
    pub total_pages: u32,
}

/// 出库统计参数
#[derive(Deserialize)]
pub struct OutboundStatsParams {
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub end_date: Option<String>,
    #[serde(default)]
    pub applicant: Option<String>,
}

/// 出库统计信息
#[derive(Serialize)]
pub struct OutboundStats {
    pub total_records: i64,
    pub total_quantity: i64,
    pub unique_applicants: i64,
    pub unique_executors: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date_range: Option<DateRange>,
}

#[derive(Serialize)]
pub struct DateRange {
    pub start: String,
    pub end: String,
}

/// 创建出库响应
#[derive(Serialize)]
pub struct CreateOutboundResponse {
    pub id: i64,
    pub out_code: Option<String>,
    pub message: String,
    pub sku_code: String,       // 返回SKU编码（来自请求）
    pub inventory_code: String, // 实际出库的批次号
    pub quantity: i32,
    pub remaining_qty: i32,
    pub auto_selected: bool, // 是否自动分配的批次
}

/// 按库存编号查询出库记录响应
#[derive(Serialize)]
pub struct OutboundsByInventoryResponse {
    pub inventory_code: String,
    pub total_records: usize,
    pub total_quantity: i32,
    pub outbounds: Vec<Outbound>,
}
