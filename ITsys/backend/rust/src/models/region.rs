use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// 地域信息
#[derive(Serialize, sqlx::FromRow)]
pub struct Region {
    pub id: i64,
    pub region_code: String,
    pub region_name: String,
    pub status: i8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort_order: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<DateTime<Utc>>,
}

/// 创建地域请求
#[derive(Deserialize)]
pub struct CreateRegionReq {
    pub region_code: String,
    pub region_name: String,
    #[serde(default)]
    pub sort_order: Option<i32>,
    #[serde(default)]
    pub notes: Option<String>,
}

/// 更新地域请求
#[derive(Deserialize)]
pub struct UpdateRegionReq {
    pub region_code: Option<String>,
    pub region_name: Option<String>,
    pub status: Option<i8>,
    pub sort_order: Option<i32>,
    pub notes: Option<String>,
}

/// 查询地域参数
#[derive(Deserialize)]
pub struct QueryRegionParams {
    #[serde(default)]
    pub status: Option<i8>,
    #[serde(default)]
    pub keyword: Option<String>,
}
