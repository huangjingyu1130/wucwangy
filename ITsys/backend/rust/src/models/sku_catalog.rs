use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use serde_repr::{Deserialize_repr, Serialize_repr};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize_repr, Deserialize_repr, sqlx::Type)]
#[repr(u8)]
pub enum Zone {
    Normal = 0,
    Quarantine = 1,
    Dead = 2,
}

/// SKU锁定状态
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

#[derive(Serialize, sqlx::FromRow)]
pub struct SkuCatalog {
    pub id: i64,
    pub sku_code: String,
    pub name: String,
    pub vendor: String,
    pub unit_price: Decimal,
    #[serde(default)]
    pub is_gift: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub purchase_channels: Option<JsonValue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub params: Option<JsonValue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sku_params: Option<JsonValue>, // 仅用于SKU编号的参数
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spec: Option<String>,
    pub category_id: Option<i64>, // ← 统一 Option
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vendor_item_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub lock_status: LockStatus,
    pub warehouse_zone: Zone,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quarantine_reason: Option<String>,
    pub last_move_date: chrono::DateTime<chrono::Utc>,
}

#[derive(Deserialize)]
pub struct CreateSkuReq {
    pub name: String,
    pub vendor: String,
    pub unit_price: Decimal,
    #[serde(default)]
    pub is_gift: bool,
    #[serde(default)]
    pub purchase_channels: Option<JsonValue>,
    #[serde(default)]
    pub params: Option<JsonValue>,
    #[serde(default)]
    pub sku_params: Option<JsonValue>, // 仅用于SKU编号的参数
    #[serde(default)]
    pub spec: Option<String>,
    #[serde(default)]
    pub category_id: Option<i64>, // ← Option
    #[serde(default)]
    pub vendor_item_code: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub warehouse_zone: Option<Zone>,
    #[serde(default)]
    pub quarantine_reason: Option<String>,
}

#[derive(Deserialize)]
pub struct UpdateSkuReq {
    pub name: Option<String>,
    pub vendor: Option<String>,
    pub unit_price: Option<Decimal>,
    pub purchase_channels: Option<JsonValue>,
    pub params: Option<JsonValue>,
    pub sku_params: Option<JsonValue>, // 仅用于SKU编号的参数
    pub spec: Option<String>,
    pub category_id: Option<Option<i64>>,
    pub vendor_item_code: Option<String>,
    pub notes: Option<String>,
    pub warehouse_zone: Option<Zone>,
    pub quarantine_reason: Option<String>,
}

/// 更新锁定状态请求
#[derive(Deserialize)]
pub struct UpdateLockStatusReq {
    pub lock_status: i8,
    #[serde(default)]
    pub reason: Option<String>, // 修改原因（可选）
}

#[derive(Deserialize)]
pub struct QuerySkuParams {
    #[serde(default)]
    pub category_id: Option<i64>, // ← Option
    #[serde(default)]
    pub vendor: Option<String>,
    #[serde(default)]
    pub keyword: Option<String>,
    #[serde(default)]
    pub lock_status: Option<i8>,
    #[serde(default)]
    pub zone: Option<Zone>,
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

#[derive(Deserialize)]
pub struct SkuUpdateLockStatusReq {
    pub lock_status: i8,
    pub reason: Option<String>,
}

#[derive(Serialize)]
pub struct SkuListResponse {
    pub items: Vec<SkuCatalog>,
    pub total: i64,
    pub page: u32,
    pub page_size: u32,
    pub total_pages: u32,
}
