use s3::bucket::Bucket;
use s3::creds::Credentials;
use s3::region::Region;

#[derive(Clone)]
pub struct MinioService {
    bucket: Bucket,
    public_url: String,
}

impl MinioService {
    pub fn new(
        endpoint: &str,
        access_key: &str,
        secret_key: &str,
        bucket_name: &str,
        region: &str,
        use_ssl: bool,
        public_url: &str,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        let credentials = Credentials::new(
            Some(access_key),
            Some(secret_key),
            None,
            None,
            None,
        )?;

        // 清理endpoint中可能存在的协议前缀
        let clean_endpoint = endpoint
            .trim_start_matches("http://")
            .trim_start_matches("https://");

        // 根据use_ssl构建完整的endpoint URL
        let full_endpoint = if use_ssl {
            format!("https://{}", clean_endpoint)
        } else {
            format!("http://{}", clean_endpoint)
        };

        let region = Region::Custom {
            region: region.to_string(),
            endpoint: full_endpoint,
        };

        let mut bucket = Bucket::new(bucket_name, region, credentials)?;
        
        // 设置路径风格（MinIO需要）
        bucket = bucket.with_path_style();
        
        Ok(Self {
            bucket,
            public_url: public_url.to_string(),
        })
    }

    /// 上传文件
    pub async fn upload_file(
        &self,
        object_key: &str,
        data: &[u8],
        _content_type: &str,
    ) -> Result<String, Box<dyn std::error::Error>> {
        self.bucket
            .put_object(object_key, data)
            .await?;

        Ok(object_key.to_string())
    }

    /// 删除文件
    #[allow(dead_code)]
    pub async fn delete_file(&self, object_key: &str) -> Result<(), Box<dyn std::error::Error>> {
        self.bucket.delete_object(object_key).await?;
        Ok(())
    }

    /// 获取文件URL
    pub fn get_file_url(&self, bucket_name: &str, object_key: &str) -> String {
        format!("{}/{}/{}", self.public_url, bucket_name, object_key)
    }

    /// 检查文件是否存在
    #[allow(dead_code)]
    pub async fn file_exists(&self, object_key: &str) -> Result<bool, Box<dyn std::error::Error>> {
        match self.bucket.head_object(object_key).await {
            Ok(_) => Ok(true),
            Err(_) => Ok(false),
        }
    }
}
