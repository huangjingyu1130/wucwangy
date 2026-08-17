/// 图片处理服务 - 提供高性能异步图片处理能力
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use uuid::Uuid;
use chrono;

use crate::services::image_processor::{AsyncImageProcessor, ImageProcessingConfig};
use crate::services::MinioService;

/// 图片处理任务状态
#[derive(Debug, Clone)]
pub enum ProcessingStatus {
    Pending,
    Processing,
    Completed,
    Failed(String),
}

/// 图片处理任务
#[derive(Debug, Clone)]
pub struct ImageProcessingTask {
    pub id: String,
    pub status: ProcessingStatus,
    pub original_url: Option<String>,
    pub thumbnail_urls: HashMap<String, String>,
    pub progress: f32, // 0.0 - 1.0
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

/// 批量图片处理请求
#[derive(Debug, Clone)]
pub struct BatchImageProcessingRequest {
    pub image_data: Vec<u8>,
    pub entity_type: String,
    pub entity_id: i64,
    pub generate_thumbnails: bool,
    pub optimize_size: bool,
    pub max_size_mb: f64,
}

/// 批量图片处理结果
#[derive(Debug, Clone)]
pub struct BatchImageProcessingResult {
    pub task_id: String,
    pub original_url: String,
    pub thumbnail_urls: HashMap<String, String>,
    pub processing_time: std::time::Duration,
    pub file_size_optimized: Option<usize>,
}

/// 图片处理服务
#[derive(Clone)]
pub struct ImageProcessingService {
    minio: Arc<MinioService>,
    config: ImageProcessingConfig,
    tasks: Arc<RwLock<HashMap<String, ImageProcessingTask>>>,
}

impl ImageProcessingService {
    pub fn new(minio: Arc<MinioService>, config: ImageProcessingConfig) -> Self {
        Self {
            minio,
            config,
            tasks: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    /// Process a single image asynchronously
    pub async fn process_image(
        &self,
        image_data: Vec<u8>,
        filename: &str,
        entity_type: &str,
        entity_id: i64,
    ) -> Result<BatchImageProcessingResult, String> {
        let start_time = std::time::Instant::now();
        let task_id = Uuid::new_v4().to_string();
        
        // 创建任务记录
        let task = ImageProcessingTask {
            id: task_id.clone(),
            status: ProcessingStatus::Processing,
            original_url: None,
            thumbnail_urls: HashMap::new(),
            progress: 0.0,
            created_at: chrono::Utc::now(),
            updated_at: chrono::Utc::now(),
        };
        
        self.tasks.write().await.insert(task_id.clone(), task);
        
        // 生成文件路径
        let timestamp = chrono::Utc::now().format("%Y%m%d%H%M%S").to_string();
        let ext = std::path::Path::new(filename)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("jpg");
            
        let original_key = format!("{}/{}/original/{}_{}.{}", 
            entity_type, entity_id, timestamp, task_id, ext);
        
        // 上传原图
        self.minio.upload_file(&original_key, &image_data, "image/jpeg")
            .await
            .map_err(|e| format!("上传原图失败: {}", e))?;
        
        // 更新任务状态
        {
            let mut tasks = self.tasks.write().await;
            if let Some(task) = tasks.get_mut(&task_id) {
                task.status = ProcessingStatus::Processing;
                task.original_url = Some(original_key.clone());
                task.progress = 0.3;
                task.updated_at = chrono::Utc::now();
            }
        }
        
        // 异步生成缩略图
        let mut thumbnail_urls = HashMap::new();
        if self.config.max_width > 0 && self.config.max_height > 0 {
            match AsyncImageProcessor::generate_thumbnail(
                image_data.clone(),
                self.config.max_width,
                self.config.max_height,
                self.config.quality,
            ).await {
                Ok(thumbnail_data) => {
                    let thumbnail_key = format!("{}/{}/thumbnails/{}_{}_thumb.jpg", 
                        entity_type, entity_id, timestamp, task_id);
                    
                    if let Ok(_) = self.minio.upload_file(&thumbnail_key, &thumbnail_data, "image/jpeg").await {
                        thumbnail_urls.insert("thumbnail".to_string(), thumbnail_key);
                    }
                }
                Err(e) => {
                    log::warn!("生成缩略图失败：{}", e);
                }
            }
        }
        
        // 更新任务状态为完成
        {
            let mut tasks = self.tasks.write().await;
            if let Some(task) = tasks.get_mut(&task_id) {
                task.status = ProcessingStatus::Completed;
                task.thumbnail_urls = thumbnail_urls.clone();
                task.progress = 1.0;
                task.updated_at = chrono::Utc::now();
            }
        }
        
        let processing_time = start_time.elapsed();
        
        Ok(BatchImageProcessingResult {
            task_id,
            original_url: original_key,
            thumbnail_urls,
            processing_time,
            file_size_optimized: None,
        })
    }

    /// 批量处理图片（支持并发）
    pub async fn batch_process_images(
        &self,
        requests: Vec<BatchImageProcessingRequest>,
    ) -> Result<Vec<BatchImageProcessingResult>, String> {
        use futures_util::future;
        
        let futures = requests.into_iter().enumerate().map(|(index, request)| {
            let service = self.clone();
            async move {
                let _start_time = std::time::Instant::now();
                
                // 验证图片
                if let Err(e) = AsyncImageProcessor::validate_image(request.image_data.clone()).await {
                    log::error!("图片验证失败: {}", e);
                    return None;
                }
                
                // 获取图片尺寸
                let (width, height) = match AsyncImageProcessor::get_dimensions(request.image_data.clone()).await {
                    Ok(dim) => dim,
                    Err(e) => {
                        log::error!("获取图片尺寸失败: {}", e);
                        return None;
                    }
                };
                
                // 生成文件名
                let filename = format!("image_{}_{}x{}.jpg", index, width, height);
                
                // 处理图片
                match service.process_image(
                    request.image_data,
                    &filename,
                    &request.entity_type,
                    request.entity_id,
                ).await {
                    Ok(result) => Some(result),
                    Err(e) => {
                        log::error!("图片处理失败: {}", e);
                        None
                    }
                }
            }
        });
        
        let results: Vec<Option<BatchImageProcessingResult>> = future::join_all(futures).await;
        let successful_results: Vec<BatchImageProcessingResult> = results.into_iter().filter_map(|r| r).collect();
        
        Ok(successful_results)
    }

    /// 异步优化图片大小
    pub async fn optimize_image_size(
        &self,
        image_data: Vec<u8>,
        max_size_mb: f64,
    ) -> Result<(Vec<u8>, usize), String> {
        let (optimized_data, saved_bytes) = AsyncImageProcessor::optimize_image(image_data, max_size_mb).await?;
        
        Ok((optimized_data, saved_bytes))
    }

    /// 获取任务状态
    pub async fn get_task_status(&self, task_id: &str) -> Option<ImageProcessingTask> {
        let tasks = self.tasks.read().await;
        tasks.get(task_id).cloned()
    }

    /// 清理已完成的任务
    pub async fn cleanup_completed_tasks(&self) -> usize {
        let mut tasks = self.tasks.write().await;
        let initial_count = tasks.len();
        
        tasks.retain(|_, task| {
            !matches!(task.status, ProcessingStatus::Completed)
        });
        
        initial_count - tasks.len()
    }

    /// 获取处理统计信息
    pub async fn get_processing_stats(&self) -> HashMap<String, i64> {
        let tasks = self.tasks.read().await;
        let mut stats = HashMap::new();
        
        stats.insert("total".to_string(), tasks.len() as i64);
        stats.insert("pending".to_string(), 0);
        stats.insert("processing".to_string(), 0);
        stats.insert("completed".to_string(), 0);
        stats.insert("failed".to_string(), 0);
        
        for task in tasks.values() {
            let key = match task.status {
                ProcessingStatus::Pending => "pending",
                ProcessingStatus::Processing => "processing",
                ProcessingStatus::Completed => "completed",
                ProcessingStatus::Failed(_) => "failed",
            };
            
            if let Some(count) = stats.get_mut(key) {
                *count += 1;
            }
        }
        
        stats
    }

    /// 预热图片处理器（提前初始化线程池）
    pub async fn warm_up(&self) {
        log::info!("预热图片处理器...");
        
        // 创建一个小的测试图片进行预热
        let test_image = vec![0u8; 1024]; // 小的测试数据
        
        if let Err(e) = AsyncImageProcessor::validate_image(test_image).await {
            log::warn!("图片处理器预热失败: {}", e);
        } else {
            log::info!("图片处理器预热完成");
        }
    }

    /// 设置图片处理配置
    pub async fn update_config(&mut self, config: ImageProcessingConfig) {
        self.config = config.clone();
        log::info!("图片处理配置已更新");
    }
}

// 简化的使用示例
/*
use crate::services::{MinioService, ImageProcessingService, ImageProcessingConfig};
use std::sync::Arc;

async fn example_usage() -> Result<(), String> {
    // 注意：这里需要实际的MinioService构造参数
    // let minio = Arc::new(MinioService::new(/* 参数 */)?);
    
    let config = ImageProcessingConfig::default();
    // let service = ImageProcessingService::new(minio, config);
    
    // 预热服务
    // service.warm_up().await;
    
    // 处理单张图片
    // let image_data = tokio::fs::read("test.jpg").await?;
    // let result = service.process_image(
    //     image_data,
    //     "test.jpg",
    //     "product",
    //     123,
    // ).await?;
    
    // println!("处理完成: {:?}", result);
    
    // 批量处理示例
    // let requests = vec![
    //     BatchImageProcessingRequest {
    //         image_data: tokio::fs::read("test1.jpg").await?,
    //         entity_type: "product".to_string(),
    //         entity_id: 123,
    //         generate_thumbnails: true,
    //         optimize_size: false,
    //         max_size_mb: 5.0,
    //     },
    // ];
    
    // let batch_results = service.batch_process_images(requests).await?;
    // println!("批量处理完成: {} 张图片", batch_results.len());
    
    Ok(())
}
*/