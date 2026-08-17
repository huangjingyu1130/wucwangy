use actix_web::{get, post, put, delete, web, HttpResponse, Responder};
use crate::db::AppState;
use crate::models::{Region, CreateRegionReq, UpdateRegionReq, QueryRegionParams};

/// 健康检查
#[get("/api/regions/health")]
pub async fn region_health() -> impl Responder {
    HttpResponse::Ok().body("region service ok")
}

/// 创建地域
#[post("/api/regions")]
pub async fn create_region(
    state: web::Data<AppState>,
    req: web::Json<CreateRegionReq>
) -> impl Responder {
    // 参数校验
    if req.region_code.trim().is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "地域代码不能为空"
        }));
    }
    if req.region_name.trim().is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "地域名称不能为空"
        }));
    }
    
    // 校验地域代码唯一性
    let exists: Option<(i64,)> = sqlx::query_as(
        "SELECT id FROM regions WHERE region_code = ?"
    )
    .bind(&req.region_code)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    if exists.is_some() {
        return HttpResponse::Conflict().json(serde_json::json!({
            "message": format!("地域代码 {} 已存在", req.region_code)
        }));
    }
    
    // 插入数据
    let res = sqlx::query(
        "INSERT INTO regions (region_code, region_name, sort_order, notes) VALUES (?, ?, ?, ?)"
    )
    .bind(&req.region_code)
    .bind(&req.region_name)
    .bind(req.sort_order)
    .bind(&req.notes)
    .execute(&state.pool)
    .await;
    
    match res {
        Ok(r) => HttpResponse::Created().json(serde_json::json!({
            "id": r.last_insert_id(),
            "region_code": req.region_code,
            "region_name": req.region_name,
            "message": "地域创建成功"
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": e.to_string()
        }))
    }
}

/// 获取地域列表
#[get("/api/regions")]
pub async fn list_regions(
    state: web::Data<AppState>,
    q: web::Query<QueryRegionParams>
) -> impl Responder {
    let mut sql = String::from("SELECT * FROM regions WHERE 1=1");
    
    if let Some(status) = q.status {
        sql.push_str(&format!(" AND status = {}", status));
    }
    
    if let Some(ref keyword) = q.keyword {
        let keyword_escaped = keyword.replace("%", "\\%").replace("_", "\\_");
        sql.push_str(&format!(" AND (region_code LIKE '%{}%' OR region_name LIKE '%{}%')", keyword_escaped, keyword_escaped));
    }
    
    sql.push_str(" ORDER BY sort_order ASC, id ASC");
    
    let items = sqlx::query_as::<_, Region>(&sql)
        .fetch_all(&state.pool)
        .await;
    
    match items {
        Ok(v) => HttpResponse::Ok().json(v),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": e.to_string()
        }))
    }
}

/// 获取地域详情
#[get("/api/regions/{id}")]
pub async fn get_region(
    state: web::Data<AppState>,
    path: web::Path<i64>
) -> impl Responder {
    let id = path.into_inner();
    let item: Option<Region> = sqlx::query_as("SELECT * FROM regions WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap();
    
    match item {
        Some(r) => HttpResponse::Ok().json(r),
        None => HttpResponse::NotFound().json(serde_json::json!({
            "message": "地域不存在"
        }))
    }
}

/// 更新地域
#[put("/api/regions/{id}")]
pub async fn update_region(
    state: web::Data<AppState>,
    path: web::Path<i64>,
    req: web::Json<UpdateRegionReq>
) -> impl Responder {
    let id = path.into_inner();
    
    // 检查地域是否存在
    let exists: Option<(i64,)> = sqlx::query_as("SELECT id FROM regions WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);
    
    if exists.is_none() {
        return HttpResponse::NotFound().json(serde_json::json!({
            "message": "地域不存在"
        }));
    }
    
    // 如果传入了新的 region_code，检查是否与其他地域冲突
    if let Some(ref new_code) = req.region_code {
        if !new_code.is_empty() {
            let existing: Option<(i64,)> = sqlx::query_as(
                "SELECT id FROM regions WHERE region_code = ? AND id != ?"
            )
            .bind(new_code)
            .bind(id)
            .fetch_optional(&state.pool)
            .await
            .unwrap_or(None);
            
            if existing.is_some() {
                return HttpResponse::BadRequest().json(serde_json::json!({
                    "message": format!("地域代码 {} 已存在", new_code)
                }));
            }
        }
    }
    
    let res = sqlx::query(
        "UPDATE regions SET 
         region_code = COALESCE(?, region_code),
         region_name = COALESCE(?, region_name),
         status = COALESCE(?, status),
         sort_order = COALESCE(?, sort_order),
         notes = COALESCE(?, notes)
         WHERE id = ?"
    )
    .bind(&req.region_code)
    .bind(&req.region_name)
    .bind(req.status)
    .bind(req.sort_order)
    .bind(&req.notes)
    .bind(id)
    .execute(&state.pool)
    .await;
    
    match res {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "id": id,
            "message": "地域更新成功"
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": e.to_string()
        }))
    }
}

/// 删除地域
#[delete("/api/regions/{id}")]
pub async fn delete_region(
    state: web::Data<AppState>,
    path: web::Path<i64>
) -> impl Responder {
    let id = path.into_inner();
    
    // 先获取地域信息，用于返回
    let region: Option<Region> = sqlx::query_as("SELECT * FROM regions WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap();
    
    let Some(reg) = region else {
        return HttpResponse::NotFound().json(serde_json::json!({
            "message": "地域不存在"
        }));
    };
    
    // 检查是否有关联数据
    let inventory_count: (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM inventory WHERE region_id = ?"
    )
    .bind(id)
    .fetch_one(&state.pool)
    .await
    .unwrap();
    
    let sku_count: (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM sku_catalog WHERE region_id = ?"
    )
    .bind(id)
    .fetch_one(&state.pool)
    .await
    .unwrap();
    
    if inventory_count.0 > 0 || sku_count.0 > 0 {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": format!("该地域下存在 {} 条库存记录和 {} 条SKU记录，无法删除", inventory_count.0, sku_count.0)
        }));
    }
    
    // 执行删除
    let res = sqlx::query("DELETE FROM regions WHERE id = ?")
        .bind(id)
        .execute(&state.pool)
        .await;
    
    match res {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "message": "地域删除成功",
            "deleted": reg
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": e.to_string()
        }))
    }
}

