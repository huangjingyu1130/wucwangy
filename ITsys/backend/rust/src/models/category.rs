use serde::{Deserialize, Serialize};

#[derive(Serialize, sqlx::FromRow)]
pub struct Category {
    pub id: i64,
    pub name: String,
    pub level_code: u8,
    pub symbol_code: String,
    pub parent_id: Option<i64>,
    pub full_symbol: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<chrono::DateTime<chrono::Utc>>,
}

#[derive(Deserialize)]
pub struct CreateCategoryReq {
    pub name: String,
    pub level_code: u8,      // 10/21/22/30
    pub symbol_code: String, // S/AA/C
    pub parent_id: Option<i64>,
}

#[derive(Deserialize)]
pub struct UpdateCategoryReq {
    pub name: Option<String>,
    pub level_code: Option<u8>,
    pub symbol_code: Option<String>,
    pub parent_id: Option<Option<i64>>, // 可显式置空
}

#[derive(Deserialize)]
pub struct QueryChildren {
    pub parent_id: Option<i64>,
    pub level_code: Option<u8>,
}
