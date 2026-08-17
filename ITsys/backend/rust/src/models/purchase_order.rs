use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_repr::{Deserialize_repr, Serialize_repr};

/// 采购类型
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize_repr, Deserialize_repr, sqlx::Type)]
#[repr(i8)]
pub enum PurchaseType {
    /// 普通采购
    Normal = 0,
    /// 淘宝采购
    Taobao = 1,
    /// 1688采购
    Alibaba1688 = 2,
}

impl PurchaseType {
    /// 获取类型描述
    pub fn description(&self) -> &'static str {
        match self {
            PurchaseType::Normal => "普通采购",
            PurchaseType::Taobao => "淘宝采购",
            PurchaseType::Alibaba1688 => "1688采购",
        }
    }

    /// 从i8转换
    pub fn from_i8(value: i8) -> Option<Self> {
        match value {
            0 => Some(PurchaseType::Normal),
            1 => Some(PurchaseType::Taobao),
            2 => Some(PurchaseType::Alibaba1688),
            _ => None,
        }
    }
}

impl Default for PurchaseType {
    fn default() -> Self {
        PurchaseType::Normal
    }
}

/// 采购单锁定状态
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize_repr, Deserialize_repr, sqlx::Type)]
#[repr(i8)]
pub enum LockStatus {
    /// 未锁定：允许更改、删除
    Unlocked = 0,
    /// 锁定1级：禁止删除，允许更改
    Level1 = 1,
    /// 锁定2级：禁止更改、删除
    Level2 = 2,
}

impl LockStatus {
    /// 是否允许更新
    #[allow(dead_code)]
    pub fn can_update(&self) -> bool {
        matches!(self, LockStatus::Unlocked | LockStatus::Level1)
    }

    /// 是否允许删除
    #[allow(dead_code)]
    pub fn can_delete(&self) -> bool {
        matches!(self, LockStatus::Unlocked)
    }

    /// 获取状态描述
    #[allow(dead_code)]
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

/// 采购申请表主结构
#[derive(Serialize, sqlx::FromRow)]
pub struct PurchaseOrder {
    pub id: i64,
    pub po_code: String,
    pub status: String,
    pub purchase_type: i8, // 【新增】采购类型：0-普通, 1-淘宝, 2-1688
    pub sku_code: String,
    pub quantity: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit_price: Option<Decimal>,
    pub requested_by: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub executed_by: Option<String>,
    pub requested_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub purchase_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remarks: Option<String>,
    pub lock_status: LockStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<DateTime<Utc>>,
}

/// 创建采购申请请求
#[derive(Deserialize)]
pub struct CreatePurchaseOrderReq {
    #[serde(default)]
    pub purchase_type: Option<i8>, // 【新增】采购类型，默认0
    pub sku_code: String,
    pub quantity: i32,
    #[serde(default)]
    pub unit_price: Option<Decimal>,
    pub requested_by: String,
    #[serde(default)]
    pub executed_by: Option<String>,
    #[serde(default)]
    pub remarks: Option<String>,
    #[serde(default)]
    pub purchase_at: Option<String>,
}

/// 批量创建采购申请请求（同一采购单号下多个物料）
#[derive(Deserialize)]
pub struct BatchCreatePurchaseOrderReq {
    pub items: Vec<BatchCreateItem>,
    pub purchase_at: String,
}

/// 批量创建物料项
#[derive(Deserialize)]
pub struct BatchCreateItem {
    pub sku_code: String,
    pub quantity: i32,
    #[serde(default)]
    pub purchase_type: Option<i8>,
    #[serde(default)]
    pub unit_price: Option<Decimal>,
    pub requested_by: String,
    #[serde(default)]
    pub executed_by: Option<String>,
    #[serde(default)]
    pub remarks: Option<String>,
}

/// 更新采购申请请求
#[derive(Deserialize)]
pub struct UpdatePurchaseOrderReq {
    pub status: Option<String>,
    #[serde(default)]
    pub purchase_type: Option<i8>, // 【新增】采购类型
    pub quantity: Option<i32>,
    pub unit_price: Option<Decimal>,
    pub executed_by: Option<String>,
    pub purchase_at: Option<String>,
    pub remarks: Option<String>,
}

/// 更新锁定状态请求
#[derive(Deserialize)]
pub struct UpdateLockStatusReq {
    pub lock_status: i8,
    #[serde(default)]
    pub reason: Option<String>,
}

/// 查询采购申请参数
#[derive(Deserialize)]
pub struct QueryPurchaseOrderParams {
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub purchase_type: Option<i8>, // 【新增】按采购类型筛选
    #[serde(default)]
    pub sku_code: Option<String>,
    #[serde(default)]
    pub sku_name: Option<String>,
    #[serde(default)]
    pub requested_by: Option<String>,
    #[serde(default)]
    pub executed_by: Option<String>,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub end_date: Option<String>,
    #[serde(default)]
    pub keyword: Option<String>,
    #[serde(default)]
    pub lock_status: Option<i8>,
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

/// 采购申请列表响应
#[derive(Serialize)]
pub struct PurchaseOrderListResponse {
    pub items: Vec<PurchaseOrder>,
    pub total: i64,
    pub page: u32,
    pub page_size: u32,
    pub total_pages: u32,
}

/// 采购统计信息
#[derive(Serialize)]
pub struct PurchaseOrderStats {
    pub total_orders: i64,
    pub pending_count: i64,
    pub in_progress_count: i64,
    pub purchased_count: i64,
    pub in_transit_count: i64,
    pub received_count: i64,
    pub total_amount: Decimal,
    // 【可选新增】按采购类型统计
    pub normal_count: i64,  // 普通采购数量
    pub taobao_count: i64,  // 淘宝采购数量
    pub alibaba_count: i64, // 1688采购数量
}
