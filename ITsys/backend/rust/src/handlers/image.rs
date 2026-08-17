use actix_web::{web, HttpResponse, Error};
use actix_multipart::Multipart;
use futures_util::StreamExt;
use uuid::Uuid;
use chrono::Utc;

use crate::db::AppState;
use crate::models::{
    Image, QueryEntityImagesParams, ImageListResponse,
    ImageWithUrl, UploadImageResponse,
};
use crate::services::{MinioService, ImageProcessor};
use crate::config::Config;

/// 上传图片
pub async fn upload_image(
    mut payload: Multipart,
    state: web::Data<AppState>,
    minio: web::Data<MinioService>,
    config: web::Data<Config>,
) -> Result<HttpResponse, Error> {
    eprintln!("========== 进入 upload_image 处理函数 ==========");
    eprintln!("开始解析multipart数据...");
    
    // 测试：先不解析multipart，直接返回成功
    // return Ok(HttpResponse::Ok().body("upload handler reached"));
    
    let mut file_data: Option<Vec<u8>> = None;
    let mut filename: Option<String> = None;
    let mut entity_type: Option<String> = None;
    let mut entity_id: Option<i64> = None;
    let mut is_primary: i8 = 0;
    let mut description: Option<String> = None;

    // 解析multipart数据
    while let Some(item) = payload.next().await {
        let mut field = item.map_err(actix_web::error::ErrorBadRequest)?;
        let content_disposition = field.content_disposition();
        let field_name = content_disposition.get_name().unwrap_or("");

        match field_name {
            "file" => {
                filename = content_disposition
                    .get_filename()
                    .map(|s| s.to_string());
                
                let mut data = Vec::new();
                while let Some(chunk) = field.next().await {
                    let chunk = chunk.map_err(actix_web::error::ErrorBadRequest)?;
                    data.extend_from_slice(&chunk);
                }
                file_data = Some(data);
            }
            "entity_type" => {
                let mut data = Vec::new();
                while let Some(chunk) = field.next().await {
                    let chunk = chunk.map_err(actix_web::error::ErrorBadRequest)?;
                    data.extend_from_slice(&chunk);
                }
                entity_type = Some(String::from_utf8_lossy(&data).to_string());
            }
            "entity_id" => {
                let mut data = Vec::new();
                while let Some(chunk) = field.next().await {
                    let chunk = chunk.map_err(actix_web::error::ErrorBadRequest)?;
                    data.extend_from_slice(&chunk);
                }
                let id_str = String::from_utf8_lossy(&data);
                entity_id = id_str.parse().ok();
            }
            "is_primary" => {
                let mut data = Vec::new();
                while let Some(chunk) = field.next().await {
                    let chunk = chunk.map_err(actix_web::error::ErrorBadRequest)?;
                    data.extend_from_slice(&chunk);
                }
                let val_str = String::from_utf8_lossy(&data);
                is_primary = val_str.parse().unwrap_or(0);
            }
            "description" => {
                let mut data = Vec::new();
                while let Some(chunk) = field.next().await {
                    let chunk = chunk.map_err(actix_web::error::ErrorBadRequest)?;
                    data.extend_from_slice(&chunk);
                }
                description = Some(String::from_utf8_lossy(&data).to_string());
            }
            _ => {}
        }
    }

    // 验证必填字段
    let file_data = file_data.ok_or_else(|| {
        actix_web::error::ErrorBadRequest("文件不能为空")
    })?;
    let filename = filename.ok_or_else(|| {
        actix_web::error::ErrorBadRequest("文件名不能为空")
    })?;
    let entity_type = entity_type.ok_or_else(|| {
        actix_web::error::ErrorBadRequest("entity_type不能为空")
    })?;
    let entity_id = entity_id.ok_or_else(|| {
        actix_web::error::ErrorBadRequest("entity_id不能为空")
    })?;

    // 验证文件大小
    if file_data.len() as u64 > config.image.max_size {
        return Err(actix_web::error::ErrorBadRequest(
            format!("文件大小超过限制：{} bytes", config.image.max_size)
        ));
    }

    // 检测MIME类型
    let mime_type = mime_guess::from_path(&filename)
        .first_or_octet_stream()
        .to_string();

    // 验证文件类型
    if !config.image.allowed_types.contains(&mime_type) {
        return Err(actix_web::error::ErrorBadRequest(
            format!("不支持的文件类型：{}", mime_type)
        ));
    }

    // 获取图片尺寸
    let (width, height) = ImageProcessor::get_dimensions(&file_data)
        .map_err(|e| actix_web::error::ErrorBadRequest(format!("无效的图片文件：{}", e)))?;

    // 生成唯一文件名
    let timestamp = Utc::now().format("%Y%m%d%H%M%S").to_string();
    let uuid = Uuid::new_v4().to_string();
    let ext = std::path::Path::new(&filename)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("jpg");
    
    // 构建object_key: entity_type/entity_id/timestamp_uuid.ext
    let object_key = format!("{}/{}/{}_{}.{}", entity_type, entity_id, timestamp, uuid, ext);

    // 上传原图到MinIO
    log::info!("开始上传图片到MinIO: bucket={}, key={}", config.minio.bucket, object_key);
    match minio.upload_file(&object_key, &file_data, &mime_type).await {
        Ok(_) => log::info!("MinIO上传成功: {}", object_key),
        Err(e) => {
            log::error!("MinIO上传失败: {}", e);
            return Err(actix_web::error::ErrorInternalServerError(format!("MinIO上传失败：{}", e)));
        }
    }

    // 生成缩略图
    let thumbnail_key = match ImageProcessor::generate_thumbnail(
        &file_data,
        config.image.thumbnail_width,
        config.image.thumbnail_height,
        config.image.thumbnail_quality,
    ) {
        Ok(thumb_data) => {
            let thumb_key = format!("{}/{}/thumbnails/{}_{}_thumb.jpg", 
                entity_type, entity_id, timestamp, uuid);
            
            minio.upload_file(&thumb_key, &thumb_data, "image/jpeg")
                .await
                .ok();
            
            Some(thumb_key)
        }
        Err(e) => {
            log::warn!("生成缩略图失败：{}", e);
            None
        }
    };

    // 生成图片编号
    log::info!("开始生成图片编号");
    let image_code = match generate_image_code(&state.pool).await {
        Ok(code) => {
            log::info!("图片编号生成成功: {}", code);
            code
        }
        Err(e) => {
            log::error!("生成图片编号失败: {}", e);
            return Err(actix_web::error::ErrorInternalServerError(format!("生成编号失败：{}", e)));
        }
    };

    // 开始事务（如果设置为主图，需要取消其他主图）
    log::info!("开始数据库事务");
    let mut tx = match state.pool.begin().await {
        Ok(transaction) => transaction,
        Err(e) => {
            log::error!("事务开始失败: {}", e);
            return Err(actix_web::error::ErrorInternalServerError(format!("事务开始失败：{}", e)));
        }
    };

    // 如果设置为主图，先取消同实体的其他主图
    if is_primary == 1 {
        sqlx::query("UPDATE images SET is_primary = 0 WHERE entity_type = ? AND entity_id = ? AND status = 1")
            .bind(&entity_type)
            .bind(entity_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| actix_web::error::ErrorInternalServerError(format!("取消主图失败：{}", e)))?;
    }

    // 获取当前实体的最大sort_order，新图片排在最后
    let max_sort_order: Option<(i32,)> = sqlx::query_as(
        "SELECT COALESCE(MAX(sort_order), -1) FROM images WHERE entity_type = ? AND entity_id = ? AND status = 1"
    )
    .bind(&entity_type)
    .bind(entity_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| actix_web::error::ErrorInternalServerError(format!("查询sort_order失败：{}", e)))?;
    
    let next_sort_order = max_sort_order.map(|(max,)| max + 1).unwrap_or(0);

    // 保存到数据库
    log::info!("开始插入数据库: image_code={}, entity_type={}, entity_id={}", image_code, entity_type, entity_id);
    let query = r#"
        INSERT INTO images (
            image_code, original_filename, file_size, mime_type,
            width, height, bucket_name, object_key, thumbnail_key,
            entity_type, entity_id, is_primary, sort_order, description, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    "#;

    let result = match sqlx::query(query)
        .bind(&image_code)
        .bind(&filename)
        .bind(file_data.len() as i64)
        .bind(&mime_type)
        .bind(width as i32)
        .bind(height as i32)
        .bind(&config.minio.bucket)
        .bind(&object_key)
        .bind(&thumbnail_key)
        .bind(&entity_type)
        .bind(entity_id)
        .bind(is_primary)
        .bind(next_sort_order)
        .bind(&description)
        .execute(&mut *tx)
        .await
    {
        Ok(r) => r,
        Err(e) => {
            log::error!("数据库插入失败: {}", e);
            let _ = tx.rollback().await;
            return Err(actix_web::error::ErrorInternalServerError(format!("数据库错误：{}", e)));
        }
    };
    log::info!("数据库插入成功, id={}", result.last_insert_id());

    let image_id = result.last_insert_id() as i64;

    // 提交事务
    tx.commit()
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("事务提交失败：{}", e)))?;

    // 构建响应
    let url = minio.get_file_url(&config.minio.bucket, &object_key);
    let thumbnail_url = thumbnail_key.as_ref().map(|key| {
        minio.get_file_url(&config.minio.bucket, key)
    });

    Ok(HttpResponse::Created().json(UploadImageResponse {
        id: image_id,
        image_code,
        object_key,
        thumbnail_key,
        url,
        thumbnail_url,
    }))
}

/// 批量上传图片
pub async fn batch_upload_images(
    mut payload: Multipart,
    state: web::Data<AppState>,
    minio: web::Data<MinioService>,
    config: web::Data<Config>,
) -> Result<HttpResponse, Error> {
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut entity_type: Option<String> = None;
    let mut entity_id: Option<i64> = None;
    let mut description: Option<String> = None;

    // 解析multipart数据
    while let Some(item) = payload.next().await {
        let mut field = item.map_err(actix_web::error::ErrorBadRequest)?;
        let content_disposition = field.content_disposition();
        let field_name = content_disposition.get_name().unwrap_or("");

        match field_name {
            "files" => {
                // 多个文件字段
                let filename = content_disposition.get_filename().map(|s| s.to_string());
                if let Some(filename) = filename {
                    let mut data = Vec::new();
                    while let Some(chunk) = field.next().await {
                        let chunk = chunk.map_err(actix_web::error::ErrorBadRequest)?;
                        data.extend_from_slice(&chunk);
                    }
                    files.push((filename, data));
                }
            }
            "entity_type" => {
                let mut data = Vec::new();
                while let Some(chunk) = field.next().await {
                    let chunk = chunk.map_err(actix_web::error::ErrorBadRequest)?;
                    data.extend_from_slice(&chunk);
                }
                entity_type = Some(String::from_utf8_lossy(&data).to_string());
            }
            "entity_id" => {
                let mut data = Vec::new();
                while let Some(chunk) = field.next().await {
                    let chunk = chunk.map_err(actix_web::error::ErrorBadRequest)?;
                    data.extend_from_slice(&chunk);
                }
                let id_str = String::from_utf8_lossy(&data);
                entity_id = id_str.parse().ok();
            }
            "description" => {
                let mut data = Vec::new();
                while let Some(chunk) = field.next().await {
                    let chunk = chunk.map_err(actix_web::error::ErrorBadRequest)?;
                    data.extend_from_slice(&chunk);
                }
                description = Some(String::from_utf8_lossy(&data).to_string());
            }
            _ => {}
        }
    }

    // 验证必填字段
    if files.is_empty() {
        return Err(actix_web::error::ErrorBadRequest("至少需要上传一个文件"));
    }
    let entity_type = entity_type.ok_or_else(|| {
        actix_web::error::ErrorBadRequest("entity_type不能为空")
    })?;
    let entity_id = entity_id.ok_or_else(|| {
        actix_web::error::ErrorBadRequest("entity_id不能为空")
    })?;

    let mut results = Vec::new();
    let mut success_count = 0;
    let mut fail_count = 0;

    // 开始事务
    let mut tx = state.pool.begin()
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("事务开始失败：{}", e)))?;

    // 处理每个文件
    for (index, (filename, file_data)) in files.into_iter().enumerate() {
        // 第一张图片设为主图
        let is_primary = if index == 0 { 1 } else { 0 };

        // 如果是第一张图片（主图），取消其他主图
        if is_primary == 1 {
            sqlx::query("UPDATE images SET is_primary = 0 WHERE entity_type = ? AND entity_id = ? AND status = 1")
                .bind(&entity_type)
                .bind(entity_id)
                .execute(&mut *tx)
                .await
                .map_err(|e| actix_web::error::ErrorInternalServerError(format!("取消主图失败：{}", e)))?;
        }

        // 处理单个文件
        match process_single_file(
            &filename,
            &file_data,
            &entity_type,
            entity_id,
            is_primary,
            &description,
            &mut tx,
            &minio,
            &config,
        ).await {
            Ok(response) => {
                success_count += 1;
                results.push(crate::models::BatchUploadResult {
                    filename: filename.clone(),
                    success: true,
                    data: Some(response),
                    error: None,
                });
            }
            Err(e) => {
                fail_count += 1;
                results.push(crate::models::BatchUploadResult {
                    filename: filename.clone(),
                    success: false,
                    data: None,
                    error: Some(e.to_string()),
                });
            }
        }
    }

    // 提交事务
    tx.commit()
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("事务提交失败：{}", e)))?;

    Ok(HttpResponse::Created().json(crate::models::BatchUploadResponse {
        success_count,
        fail_count,
        results,
    }))
}

/// 处理单个文件上传（内部函数）
async fn process_single_file(
    filename: &str,
    file_data: &[u8],
    entity_type: &str,
    entity_id: i64,
    is_primary: i8,
    description: &Option<String>,
    tx: &mut sqlx::Transaction<'_, sqlx::MySql>,
    minio: &MinioService,
    config: &Config,
) -> Result<UploadImageResponse, Box<dyn std::error::Error>> {
    // 验证文件大小
    if file_data.len() > config.image.max_size as usize {
        return Err(format!("文件大小超过限制：{} bytes", config.image.max_size).into());
    }

    // 获取图片尺寸
    let (width, height) = ImageProcessor::get_dimensions(file_data)?;

    // 生成唯一文件名
    let uuid = Uuid::new_v4();
    let timestamp = Utc::now().timestamp();
    let ext = std::path::Path::new(filename)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("jpg");

    // 上传原图到MinIO
    let object_key = format!("{}/{}/{}_{}.{}", entity_type, entity_id, timestamp, uuid, ext);
    let mime_type = match ext {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    };

    minio.upload_file(&object_key, file_data, mime_type).await?;

    // 生成缩略图
    let thumbnail_key = match ImageProcessor::generate_thumbnail(
        file_data,
        config.image.thumbnail_width,
        config.image.thumbnail_height,
        config.image.thumbnail_quality,
    ) {
        Ok(thumb_data) => {
            let thumb_key = format!("{}/{}/thumbnails/{}_{}_thumb.jpg", 
                entity_type, entity_id, timestamp, uuid);
            
            minio.upload_file(&thumb_key, &thumb_data, "image/jpeg")
                .await
                .ok();
            
            Some(thumb_key)
        }
        Err(e) => {
            log::warn!("生成缩略图失败：{}", e);
            None
        }
    };

    // 生成图片编号
    let image_code = generate_image_code_in_tx(tx).await?;

    // 保存到数据库
    let query = r#"
        INSERT INTO images (
            image_code, original_filename, file_size, mime_type,
            width, height, bucket_name, object_key, thumbnail_key,
            entity_type, entity_id, is_primary, sort_order, description
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    "#;

    let result = sqlx::query(query)
        .bind(&image_code)
        .bind(filename)
        .bind(file_data.len() as i64)
        .bind(mime_type)
        .bind(width as i32)
        .bind(height as i32)
        .bind(&config.minio.bucket)
        .bind(&object_key)
        .bind(&thumbnail_key)
        .bind(entity_type)
        .bind(entity_id)
        .bind(is_primary)
        .bind(description)
        .execute(&mut **tx)
        .await?;

    let image_id = result.last_insert_id() as i64;

    // 构建响应
    let url = minio.get_file_url(&config.minio.bucket, &object_key);
    let thumbnail_url = thumbnail_key.as_ref().map(|key| {
        minio.get_file_url(&config.minio.bucket, key)
    });

    Ok(UploadImageResponse {
        id: image_id,
        image_code,
        object_key,
        thumbnail_key,
        url,
        thumbnail_url,
    })
}

/// 在事务中生成图片编号
async fn generate_image_code_in_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::MySql>,
) -> Result<String, Box<dyn std::error::Error>> {
    let today = Utc::now().format("%Y%m%d").to_string();
    let prefix = format!("IMG{}", today);

    let last_code: Option<(String,)> = sqlx::query_as(
        "SELECT image_code FROM images WHERE image_code LIKE ? ORDER BY image_code DESC LIMIT 1"
    )
    .bind(format!("{}%", prefix))
    .fetch_optional(&mut **tx)
    .await?;

    let sequence = if let Some((code,)) = last_code {
        let seq_str = &code[11..];
        seq_str.parse::<i32>().unwrap_or(0) + 1
    } else {
        1
    };

    Ok(format!("{}{:06}", prefix, sequence))
}

/// 获取实体的图片列表
pub async fn get_entity_images(
    path: web::Path<(String, i64)>,
    query: web::Query<QueryEntityImagesParams>,
    state: web::Data<AppState>,
    _minio: web::Data<MinioService>,
    config: web::Data<Config>,
) -> Result<HttpResponse, Error> {
    let (entity_type, entity_id) = path.into_inner();
    eprintln!("========== 查询图片: entity_type={}, entity_id={} ==========", entity_type, entity_id);

    let mut sql = String::from(
        "SELECT * FROM images WHERE entity_type = ? AND entity_id = ? AND status = 1"
    );

    if query.primary_only {
        sql.push_str(" AND is_primary = 1");
    }

    sql.push_str(" ORDER BY is_primary DESC, sort_order ASC, created_at DESC");

    let images: Vec<Image> = sqlx::query_as(&sql)
        .bind(&entity_type)
        .bind(entity_id)
        .fetch_all(&state.pool)
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("数据库错误：{}", e)))?;
    
    eprintln!("查询到 {} 条图片记录", images.len());
    for img in &images {
        eprintln!("  - id={}, image_code={}, entity_type={}, entity_id={}, status={}", 
                 img.id, img.image_code, img.entity_type, img.entity_id, img.status);
    }

    let total = images.len() as i64;

    let items: Vec<ImageWithUrl> = images
        .into_iter()
        .map(|img| {
            eprintln!("转换图片: id={}, bucket={}, object_key={}, public_url={}", 
                     img.id, img.bucket_name, img.object_key, config.minio.public_url);
            ImageWithUrl::from_image(img, &config.minio.public_url)
        })
        .collect();

    eprintln!("返回 {} 条图片记录", items.len());
    for item in &items {
        eprintln!("  - id={}, url={}", item.id, item.url);
    }

    Ok(HttpResponse::Ok().json(ImageListResponse { items, total }))
}

/// 删除图片
pub async fn delete_image(
    path: web::Path<i64>,
    state: web::Data<AppState>,
    _minio: web::Data<MinioService>,
) -> Result<HttpResponse, Error> {
    let image_id = path.into_inner();

    // 查询图片信息
    let _image: Image = sqlx::query_as("SELECT * FROM images WHERE id = ?")
        .bind(image_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("数据库错误：{}", e)))?
        .ok_or_else(|| actix_web::error::ErrorNotFound("图片不存在"))?;

    // 软删除（更新状态）
    sqlx::query("UPDATE images SET status = 0 WHERE id = ?")
        .bind(image_id)
        .execute(&state.pool)
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("数据库错误：{}", e)))?;

    // 可选：删除MinIO中的文件（这里注释掉，保留文件）
    // minio.delete_file(&image.object_key).await.ok();
    // if let Some(thumb_key) = &image.thumbnail_key {
    //     minio.delete_file(thumb_key).await.ok();
    // }

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "message": "图片删除成功",
        "id": image_id
    })))
}

/// 图片排序
pub async fn reorder_images(
    body: web::Json<crate::models::ReorderImagesReq>,
    state: web::Data<AppState>,
) -> Result<HttpResponse, Error> {
    let req = body.into_inner();
    let orders_count = req.orders.len();

    // 开始事务
    let mut tx = state.pool.begin()
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("事务开始失败：{}", e)))?;

    // 批量更新排序
    for order in &req.orders {
        // 验证图片存在且属于指定实体
        let exists: Option<(i64,)> = sqlx::query_as(
            "SELECT id FROM images WHERE id = ? AND entity_type = ? AND entity_id = ? AND status = 1"
        )
        .bind(order.id)
        .bind(&req.entity_type)
        .bind(req.entity_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("查询图片失败：{}", e)))?;

        if exists.is_none() {
            return Err(actix_web::error::ErrorNotFound(format!("图片ID {} 不存在或不属于该实体", order.id)));
        }

        // 更新排序
        sqlx::query("UPDATE images SET sort_order = ? WHERE id = ?")
            .bind(order.sort_order)
            .bind(order.id)
            .execute(&mut *tx)
            .await
            .map_err(|e| actix_web::error::ErrorInternalServerError(format!("更新排序失败：{}", e)))?;
    }

    // 提交事务
    tx.commit()
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("事务提交失败：{}", e)))?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "message": "排序更新成功",
        "count": orders_count
    })))
}

/// 设置主图
pub async fn set_primary_image(
    path: web::Path<i64>,
    body: web::Json<crate::models::SetPrimaryImageReq>,
    state: web::Data<AppState>,
) -> Result<HttpResponse, Error> {
    let image_id = path.into_inner();
    let req = body.into_inner();

    // 开始事务
    let mut tx = state.pool.begin()
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("事务开始失败：{}", e)))?;

    // 1. 验证图片存在且属于指定实体
    let image: Option<Image> = sqlx::query_as(
        "SELECT * FROM images WHERE id = ? AND entity_type = ? AND entity_id = ? AND status = 1"
    )
    .bind(image_id)
    .bind(&req.entity_type)
    .bind(req.entity_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| actix_web::error::ErrorInternalServerError(format!("查询图片失败：{}", e)))?;

    if image.is_none() {
        return Err(actix_web::error::ErrorNotFound("图片不存在或不属于该实体"));
    }

    // 2. 取消同实体的其他主图
    sqlx::query("UPDATE images SET is_primary = 0 WHERE entity_type = ? AND entity_id = ? AND status = 1")
        .bind(&req.entity_type)
        .bind(req.entity_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("取消主图失败：{}", e)))?;

    // 3. 设置新主图
    sqlx::query("UPDATE images SET is_primary = 1 WHERE id = ?")
        .bind(image_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("设置主图失败：{}", e)))?;

    // 提交事务
    tx.commit()
        .await
        .map_err(|e| actix_web::error::ErrorInternalServerError(format!("事务提交失败：{}", e)))?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "message": "主图设置成功",
        "id": image_id
    })))
}

/// 生成图片编号：IMG{YYYYMMDD}{6位序号}
async fn generate_image_code(pool: &sqlx::MySqlPool) -> Result<String, sqlx::Error> {
    let today = Utc::now().format("%Y%m%d").to_string();
    let prefix = format!("IMG{}", today);

    let last_code: Option<(String,)> = sqlx::query_as(
        "SELECT image_code FROM images WHERE image_code LIKE ? ORDER BY image_code DESC LIMIT 1"
    )
    .bind(format!("{}%", prefix))
    .fetch_optional(pool)
    .await?;

    let next_num = if let Some((code,)) = last_code {
        let num_str = &code[11..]; // 跳过"IMG20251121"
        num_str.parse::<u32>().unwrap_or(0) + 1
    } else {
        1
    };

    Ok(format!("{}{:06}", prefix, next_num))
}
