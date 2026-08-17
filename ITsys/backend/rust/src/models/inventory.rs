use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_repr::{Deserialize_repr, Serialize_repr};

/// 库存锁定状态
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize_repr, Deserialize_repr, sqlx::Type)]
#[repr(i8)]
pub enum LockStatus {
    Unlocked = 0,
    Level1 = 1,
    Level2 = 2,
}

impl LockStatus {
    pub fn can_update(&self) -> bool {
        matches!(self, LockStatus::Unlocked | LockStatus::Level1)
    }

    pub fn can_delete(&self) -> bool {
        matches!(self, LockStatus::Unlocked)
    }

    pub fn description(&self) -> &'static str {
        match self {
            LockStatus::Unlocked => "未锁定",
            LockStatus::Level1 => "锁定1级(禁止删除)",
            LockStatus::Level2 => "锁定2级(禁止更改删除)",
        }
    }
}

impl Default for LockStatus {
    fn default() -> Self {
        LockStatus::Unlocked
    }
}

/// 质检类型
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize_repr, Deserialize_repr, sqlx::Type)]
#[repr(i8)]
pub enum QualityCheckType {
    /// 0: 仓库质检 - 我司品质质检OK入库
    Warehouse = 0,
    /// 1: 免检 - 行政办公类或TB/1688成品产品
    Exempt = 1,
    /// 2: 预检 - 代工厂采购已检测过的物料
    PreInspected = 2,
}

impl QualityCheckType {
    pub fn description(&self) -> &'static str {
        match self {
            QualityCheckType::Warehouse => "仓库质检",
            QualityCheckType::Exempt => "免检",
            QualityCheckType::PreInspected => "预检",
        }
    }
}

impl Default for QualityCheckType {
    fn default() -> Self {
        QualityCheckType::Warehouse
    }
}

/// 库存管理主结构
#[derive(Serialize, sqlx::FromRow)]
pub struct Inventory {
    pub id: i64,
    pub inventory_code: String,
    pub sku_code: Option<String>,
    pub category_id: Option<i64>,
    pub region_id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    pub received_date: DateTime<Utc>,
    pub received_qty: i32,
    pub current_qty: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub po_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub lock_status: LockStatus,
    /// 质检类型：0-仓库质检, 1-免检, 2-预检
    pub qc_type: QualityCheckType,
    /// 入库人
    #[serde(skip_serializing_if = "Option::is_none")]
    pub received_by: Option<String>,
    /// SKU名称（从sku_catalog关联获取）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sku_name: Option<String>,
    pub item_name: Option<String>,
}

/// 创建库存入库请求
#[derive(Deserialize)]
pub struct CreateInventoryReq {
    pub sku_code: Option<String>,
    pub region_id: i64,
    #[serde(default)]
    pub category_id: Option<i64>,
    #[serde(default)]
    pub location: Option<String>,
    pub received_qty: i32,
    #[serde(default)]
    pub po_code: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    /// 质检类型（可选，默认0-仓库质检）
    #[serde(default)]
    pub qc_type: Option<QualityCheckType>,
    /// 入库人
    #[serde(default)]
    pub received_by: Option<String>,
    pub item_name: Option<String>,
}

/// 更新库存信息请求
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateInventoryReq {
    pub region_id: Option<i64>,
    pub location: Option<String>,
    pub notes: Option<String>,
}

/// 更新锁定状态请求
#[derive(Deserialize)]
pub struct UpdateLockStatusReq {
    pub lock_status: i8,
    #[serde(default)]
    pub reason: Option<String>,
}

/// 查询库存参数
#[derive(Deserialize)]
pub struct QueryInventoryParams {
    #[serde(default)]
    pub sku_code: Option<String>,
    #[serde(default)]
    pub category_id: Option<i64>,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub po_code: Option<String>,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub end_date: Option<String>,
    #[serde(default)]
    pub has_stock: Option<bool>,
    #[serde(default)]
    pub keyword: Option<String>,
    #[serde(default)]
    pub lock_status: Option<i8>,
    /// 质检类型筛选：0-仓库质检, 1-免检, 2-预检
    #[serde(default)]
    pub qc_type: Option<i8>,
    #[serde(default)]
    pub sku_name: Option<String>,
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

/// 库存列表响应
#[derive(Serialize)]
pub struct InventoryListResponse {
    pub items: Vec<Inventory>,
    pub total: i64,
    pub page: u32,
    pub page_size: u32,
    pub total_pages: u32,
}

/// 库存统计信息（简化版，不含质检状态统计）
#[derive(Serialize)]
pub struct InventoryStats {
    pub total_batches: i64,
    pub total_received_qty: i64,
    pub total_current_qty: i64,
    pub total_outbound_qty: i64,
    pub utilization_rate: f64,
    pub zero_stock_batches: i64,
    pub active_batches: i64,
}

/// SKU库存汇总
#[derive(Serialize, sqlx::FromRow)]
pub struct SkuInventorySummary {
    pub sku_code: String,
    pub sku_name: Option<String>,
    pub category_id: Option<i64>,
    pub total_batches: i64,
    pub total_current_qty: i64,
    pub total_received_qty: i64,
    pub locations: Vec<String>,
}

/// 低库存预警项
#[derive(Serialize, Clone)]
pub struct LowStockItem {
    pub sku_code: String,
    pub sku_name: Option<String>,
    pub current_qty: i64,
    pub threshold: i32,
    pub status: String,
}

/// 低库存预警响应
#[derive(Serialize)]
pub struct LowStockResponse {
    pub items: Vec<LowStockItem>,
    pub total: i64,
}
