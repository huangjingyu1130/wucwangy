use std::env;

#[derive(Clone)]
pub struct Config {
    pub database_url: String,
    pub bind_addr: String,
    pub minio: MinioConfig,
    pub image: ImageConfig,
    pub feishu: FeishuConfig,
}

#[derive(Clone)]
pub struct MinioConfig {
    pub endpoint: String,
    pub access_key: String,
    pub secret_key: String,
    pub bucket: String,
    pub use_ssl: bool,
    pub region: String,
    pub public_url: String,
}

#[derive(Clone)]
pub struct ImageConfig {
    pub max_size: u64,
    pub allowed_types: Vec<String>,
    pub thumbnail_width: u32,
    pub thumbnail_height: u32,
    pub thumbnail_quality: u8,
}

#[derive(Clone)]
pub struct FeishuConfig {
    pub app_id: String,
    pub app_secret: String,
    pub redirect_uri: String,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let database_url = env::var("DATABASE_URL")
            .map_err(|_| "DATABASE_URL must be set in .env file".to_string())?;
        let bind_addr =
            env::var("BIND").map_err(|_| "BIND must be set in .env file".to_string())?;

        // MinIO配置
        let minio = MinioConfig {
            endpoint: env::var("MINIO_ENDPOINT").unwrap_or_else(|_| "localhost:9000".to_string()),
            access_key: env::var("MINIO_ACCESS_KEY").unwrap_or_else(|_| "minioadmin".to_string()),
            secret_key: env::var("MINIO_SECRET_KEY").unwrap_or_else(|_| "minioadmin".to_string()),
            bucket: env::var("MINIO_BUCKET").unwrap_or_else(|_| "itsys-assets".to_string()),
            use_ssl: env::var("MINIO_USE_SSL")
                .unwrap_or_else(|_| "false".to_string())
                .parse()
                .unwrap_or(false),
            region: env::var("MINIO_REGION").unwrap_or_else(|_| "us-east-1".to_string()),
            public_url: env::var("MINIO_PUBLIC_URL")
                .unwrap_or_else(|_| "http://localhost:9000".to_string()),
        };

        // 图片配置
        let image = ImageConfig {
            max_size: env::var("MAX_IMAGE_SIZE")
                .unwrap_or_else(|_| "10485760".to_string())
                .parse()
                .unwrap_or(10485760),
            allowed_types: env::var("ALLOWED_IMAGE_TYPES")
                .unwrap_or_else(|_| "image/jpeg,image/png,image/gif,image/webp".to_string())
                .split(',')
                .map(|s| s.trim().to_string())
                .collect(),
            thumbnail_width: env::var("THUMBNAIL_WIDTH")
                .unwrap_or_else(|_| "300".to_string())
                .parse()
                .unwrap_or(300),
            thumbnail_height: env::var("THUMBNAIL_HEIGHT")
                .unwrap_or_else(|_| "300".to_string())
                .parse()
                .unwrap_or(300),
            thumbnail_quality: env::var("THUMBNAIL_QUALITY")
                .unwrap_or_else(|_| "80".to_string())
                .parse()
                .unwrap_or(80),
        };

        // 飞书配置
        let feishu = FeishuConfig {
            app_id: env::var("FEISHU_APP_ID").unwrap_or_default(),
            app_secret: env::var("FEISHU_APP_SECRET").unwrap_or_default(),
            redirect_uri: env::var("FEISHU_REDIRECT_URI")
                .unwrap_or_else(|_| "http://localhost:8090/api/auth/feishu/callback".to_string()),
        };

        Ok(Config {
            database_url,
            bind_addr,
            minio,
            image,
            feishu,
        })
    }
}
