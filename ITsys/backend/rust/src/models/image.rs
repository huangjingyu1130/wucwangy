use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;

/// 实体类型枚举
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum EntityType {
    Sku,
    PurchaseOrder,
    Inventory,
    Outbound,
    Region,
    Category,
}

impl EntityType {
    #[allow(dead_code)]
    pub fn as_str(&self) -> &str {
        match self {
            EntityType::Sku => "sku",
            EntityType::PurchaseOrder => "purchase_order",
            EntityType::Inventory => "inventory",
            EntityType::Outbound => "outbound",
            EntityType::Region => "region",
            EntityType::Category => "category",
        }
    }

    #[allow(dead_code)]
    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "sku" => Some(EntityType::Sku),
            "purchase_order" => Some(EntityType::PurchaseOrder),
            "inventory" => Some(EntityType::Inventory),
            "outbound" => Some(EntityType::Outbound),
            "region" => Some(EntityType::Region),
            "category" => Some(EntityType::Category),
            _ => None,
        }
    }
}

/// 图片信息
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Image {
    pub id: i64,
    pub image_code: String,
    pub original_filename: String,
    pub file_size: i64,
    pub mime_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<i32>,
    pub bucket_name: String,
    pub object_key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_key: Option<String>,
    pub entity_type: String,
    pub entity_id: i64,
    pub is_primary: i8,
    pub sort_order: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<JsonValue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metadata: Option<JsonValue>,
    pub status: i8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<DateTime<Utc>>,
}

/// 创建图片请求（内部使用，从multipart解析后构建）
#[allow(dead_code)]
#[derive(Debug)]
pub struct CreateImageReq {
    pub original_filename: String,
    pub file_size: i64,
    pub mime_type: String,
    pub width: Option<i32>,
    pub height: Option<i32>,
    pub bucket_name: String,
    pub object_key: String,
    pub thumbnail_key: Option<String>,
    pub entity_type: String,
    pub entity_id: i64,
    pub is_primary: i8,
    pub description: Option<String>,
    pub tags: Option<JsonValue>,
}

/// 查询实体图片参数
#[derive(Debug, Deserialize)]
pub struct QueryEntityImagesParams {
    #[serde(default)]
    pub primary_only: bool, // 只返回主图
}

/// 图片列表响应
#[derive(Debug, Serialize)]
pub struct ImageListResponse {
    pub items: Vec<ImageWithUrl>,
    pub total: i64,
}

/// 带URL的图片信息（用于返回给前端）
#[derive(Debug, Serialize)]
pub struct ImageWithUrl {
    pub id: i64,
    pub image_code: String,
    pub original_filename: String,
    pub file_size: i64,
    pub mime_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<i32>,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_url: Option<String>,
    pub entity_type: String,
    pub entity_id: i64,
    pub is_primary: i8,
    pub sort_order: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<JsonValue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<DateTime<Utc>>,
}

impl ImageWithUrl {
    pub fn from_image(image: Image, base_url: &str) -> Self {
        let url = format!("{}/{}/{}", base_url, image.bucket_name, image.object_key);
        let thumbnail_url = image
            .thumbnail_key
            .as_ref()
            .map(|key| format!("{}/{}/{}", base_url, image.bucket_name, key));

        Self {
            id: image.id,
            image_code: image.image_code,
            original_filename: image.original_filename,
            file_size: image.file_size,
            mime_type: image.mime_type,
            width: image.width,
            height: image.height,
            url,
            thumbnail_url,
            entity_type: image.entity_type,
            entity_id: image.entity_id,
            is_primary: image.is_primary,
            sort_order: image.sort_order,
            description: image.description,
            tags: image.tags,
            created_at: image.created_at,
        }
    }
}

/// 设置主图请求
#[derive(Debug, Deserialize)]
pub struct SetPrimaryImageReq {
    pub entity_type: String,
    pub entity_id: i64,
}

/// 图片排序请求
#[derive(Debug, Deserialize)]
pub struct ReorderImagesReq {
    pub entity_type: String,
    pub entity_id: i64,
    pub orders: Vec<ImageOrder>,
}

#[derive(Debug, Deserialize)]
pub struct ImageOrder {
    pub id: i64,
    pub sort_order: i32,
}

/// 上传图片响应
#[derive(Debug, Serialize)]
pub struct UploadImageResponse {
    pub id: i64,
    pub image_code: String,
    pub object_key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_key: Option<String>,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_url: Option<String>,
}

/// 批量上传响应
#[derive(Debug, Serialize)]
pub struct BatchUploadResponse {
    pub success_count: usize,
    pub fail_count: usize,
    pub results: Vec<BatchUploadResult>,
}

/// 单个上传结果
#[derive(Debug, Serialize)]
pub struct BatchUploadResult {
    pub filename: String,
    pub success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<UploadImageResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}
