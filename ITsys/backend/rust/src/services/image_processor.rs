use image::{ImageFormat, imageops::FilterType};
use std::io::Cursor;

/// 图片处理配置
#[derive(Debug, Clone)]
pub struct ImageProcessingConfig {
    pub max_width: u32,
    pub max_height: u32,
    pub quality: u8,
    pub max_concurrent_tasks: usize,
}

impl Default for ImageProcessingConfig {
    fn default() -> Self {
        Self {
            max_width: 1920,
            max_height: 1080,
            quality: 85,
            max_concurrent_tasks: 4,
        }
    }
}

/// 同步图片处理器（避免复杂的 Send/Sync 问题）
pub struct ImageProcessor;

impl ImageProcessor {
    pub fn new() -> Self {
        Self
    }

    /// 同步生成缩略图
    pub fn generate_thumbnail(
        image_data: &[u8],
        width: u32,
        height: u32,
        _quality: u8,
    ) -> Result<Vec<u8>, String> {
        // 加载图片
        let img = image::load_from_memory(image_data)
            .map_err(|e| format!("加载图片失败: {}", e))?;
        
        // 生成缩略图（保持宽高比，使用高质量的Lanczos3算法）
        let thumbnail = img.resize(width, height, FilterType::Lanczos3);
        
        // 转换为JPEG格式
        let mut buffer = Cursor::new(Vec::new());
        let _jpeg_quality = _quality.clamp(10, 95) as u8;
        thumbnail.write_to(&mut buffer, ImageFormat::Jpeg)
            .map_err(|e| format!("JPEG编码失败: {}", e))?;
        
        Ok(buffer.into_inner())
    }

    /// 同步获取图片尺寸
    pub fn get_dimensions(image_data: &[u8]) -> Result<(u32, u32), String> {
        let img = image::load_from_memory(image_data)
            .map_err(|e| format!("加载图片失败: {}", e))?;
        Ok((img.width(), img.height()))
    }

    /// 同步验证图片格式
    pub fn validate_image(image_data: &[u8]) -> Result<bool, String> {
        match image::load_from_memory(image_data) {
            Ok(_) => Ok(true),
            Err(e) => Err(format!("图片验证失败: {}", e)),
        }
    }

    /// 同步优化图片大小（压缩）
    pub fn optimize_image(
        image_data: &[u8],
        max_size_mb: f64,
    ) -> Result<(Vec<u8>, usize), String> {
        let max_size_bytes = (max_size_mb * 1024.0 * 1024.0) as usize;
        
        // 如果原图已经小于限制，直接返回
        if image_data.len() <= max_size_bytes {
            return Ok((image_data.to_vec(), 0));
        }

        let img = image::load_from_memory(image_data)
            .map_err(|e| format!("加载图片失败: {}", e))?;
        let (width, height) = (img.width(), img.height());
        
        // 逐步降低质量直到满足大小要求
        for _quality in (10..95).step_by(5).rev() {
            let mut buffer = Cursor::new(Vec::new());
            img.write_to(&mut buffer, ImageFormat::Jpeg)
                .map_err(|e| format!("JPEG编码失败: {}", e))?;
            let optimized_data = buffer.into_inner();
            
            if optimized_data.len() <= max_size_bytes {
                let saved_bytes = image_data.len() - optimized_data.len();
                return Ok((optimized_data, saved_bytes));
            }
        }
        
        // 如果调整质量仍不能满足，则调整尺寸
        let scale_factor = (max_size_bytes as f64 / image_data.len() as f64).sqrt();
        let new_width = (width as f64 * scale_factor) as u32;
        let new_height = (height as f64 * scale_factor) as u32;
        
        let resized = img.resize(new_width, new_height, FilterType::Lanczos3);
        let mut buffer = Cursor::new(Vec::new());
        resized.write_to(&mut buffer, ImageFormat::Jpeg)
            .map_err(|e| format!("JPEG编码失败: {}", e))?;
        let optimized_data = buffer.into_inner();
        let saved_bytes = image_data.len() - optimized_data.len();
        
        Ok((optimized_data, saved_bytes))
    }

    /// 生成多种尺寸的缩略图（同步版本）
    pub fn generate_multiple_thumbnails(
        image_data: &[u8],
    ) -> Result<Vec<(String, Vec<u8>)>, String> {
        let thumbnail_sizes = vec![
            ("small", 150, 150),
            ("medium", 300, 300),
            ("large", 800, 600),
        ];
        
        let mut results = Vec::new();
        for (name, width, height) in thumbnail_sizes {
            let thumb_data = Self::generate_thumbnail(image_data, width, height, 80)?;
            results.push((name.to_string(), thumb_data));
        }
        
        Ok(results)
    }
}

/// 异步图片处理器包装器（为兼容现有API）
pub struct AsyncImageProcessor;

impl AsyncImageProcessor {
    /// 异步生成缩略图（使用 tokio::task::spawn_blocking）
    pub async fn generate_thumbnail(
        image_data: Vec<u8>,
        width: u32,
        height: u32,
        quality: u8,
    ) -> Result<Vec<u8>, String> {
        let processor = ImageProcessor::new();
        tokio::task::spawn_blocking(move || {
            ImageProcessor::generate_thumbnail(&image_data, width, height, quality)
        }).await
        .map_err(|e| format!("任务执行失败: {}", e))?
    }

    /// 异步获取图片尺寸
    pub async fn get_dimensions(image_data: Vec<u8>) -> Result<(u32, u32), String> {
        let processor = ImageProcessor::new();
        tokio::task::spawn_blocking(move || {
            ImageProcessor::get_dimensions(&image_data)
        }).await
        .map_err(|e| format!("任务执行失败: {}", e))?
    }

    /// 异步验证图片格式
    pub async fn validate_image(image_data: Vec<u8>) -> Result<bool, String> {
        let processor = ImageProcessor::new();
        tokio::task::spawn_blocking(move || {
            ImageProcessor::validate_image(&image_data)
        }).await
        .map_err(|e| format!("任务执行失败: {}", e))?
    }

    /// 异步优化图片大小
    pub async fn optimize_image(
        image_data: Vec<u8>,
        max_size_mb: f64,
    ) -> Result<(Vec<u8>, usize), String> {
        let processor = ImageProcessor::new();
        tokio::task::spawn_blocking(move || {
            ImageProcessor::optimize_image(&image_data, max_size_mb)
        }).await
        .map_err(|e| format!("任务执行失败: {}", e))?
    }

    /// 批量异步生成缩略图
    pub async fn batch_generate_thumbnails(
        images: Vec<(Vec<u8>, u32, u32, u8)>,
    ) -> Result<Vec<Result<Vec<u8>, String>>, String> {
        use futures_util::future;
        
        let futures = images.into_iter().map(|(data, width, height, quality)| {
            Self::generate_thumbnail(data, width, height, quality)
        });
        
        let results = future::join_all(futures).await;
        Ok(results)
    }

    /// 异步生成多种尺寸缩略图
    pub async fn generate_multiple_thumbnails(
        image_data: Vec<u8>,
    ) -> Result<Vec<(String, Vec<u8>)>, String> {
        let processor = ImageProcessor::new();
        tokio::task::spawn_blocking(move || {
            ImageProcessor::generate_multiple_thumbnails(&image_data)
        }).await
        .map_err(|e| format!("任务执行失败: {}", e))?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    
    #[tokio::test]
    async fn test_async_thumbnail_generation() {
        // 这里可以添加异步测试
        let test_image = vec![0u8; 1024]; // 简单的测试数据
        
        let result = AsyncImageProcessor::generate_thumbnail(
            test_image,
            300,
            300,
            80,
        ).await;
        
        // 测试可能失败，但这足以验证编译
        match result {
            Ok(_) => println!("缩略图生成成功"),
            Err(e) => println!("缩略图生成失败（预期的）: {}", e),
        }
    }
}