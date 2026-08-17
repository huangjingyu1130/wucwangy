use actix_web::{get, post, put, delete, web, HttpResponse, Responder};
use sqlx::Pool;
use sqlx::MySql;
use chrono::Utc;

use crate::db::AppState;
use crate::models::{
    Inventory, CreateInventoryReq, UpdateInventoryReq,
    QueryInventoryParams, InventoryListResponse, InventoryStats,
    SkuInventorySummary, LowStockItem, LowStockResponse,
    InvUpdateLockStatusReq
};

/// 生成库存编号: {地域代码}-{分类前缀}-{3位递增序号}
async fn generate_inventory_code(pool: &Pool<MySql>, region_id: i64, category_id: Option<i64>) -> Result<String, sqlx::Error> {
    // 1. 获取地域代码
    let region: Option<(String,)> = sqlx::query_as(
        "SELECT region_code FROM regions WHERE id = ?"
    )
    .bind(region_id)
    .fetch_optional(pool)
    .await?;
    
    let Some((region_code,)) = region else {
        return Err(sqlx::Error::RowNotFound);
    };
    
    // 2. 获取分类的full_symbol（允许为空）
    let category_symbol = if let Some(cat_id) = category_id {
        let category: Option<(String,)> = sqlx::query_as(
            "SELECT COALESCE(full_symbol, symbol_code) FROM categories WHERE id = ?"
        )
        .bind(cat_id)
        .fetch_optional(pool)
        .await?;
        
        category.map(|(s,)| s)
    } else {
        None
    };
    
    let category_symbol = category_symbol.unwrap_or_else(|| "NOCAT".to_string());
    
    // 3. 生成序号
    let prefix = format!("{}-{}", region_code, category_symbol);
    let last: Option<(String,)> = sqlx::query_as(
        "SELECT inventory_code FROM inventory WHERE inventory_code LIKE CONCAT(?, '-%') ORDER BY inventory_code DESC LIMIT 1"
    )
    .bind(&prefix)
    .fetch_optional(pool)
    .await?;

    let seq = last
        .and_then(|(code,)| {
            code.rsplit('-')
                .next()?
                .parse::<u32>()
                .ok()
        })
        .unwrap_or(0) + 1;

    Ok(format!("{}-{:03}", prefix, seq))
}

/// 健康检查
#[get("/api/inventory/health")]
pub async fn inventory_health() -> impl Responder {
    HttpResponse::Ok().body("inventory service ok")
}

/// 入库（创建库存记录）
#[post("/api/inventory")]
pub async fn create_inventory(
    state: web::Data<AppState>,
    req: web::Json<CreateInventoryReq>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：只有采购员或管理员可以创建入库
    use crate::handlers::{check_is_purchaser, check_is_admin};
    
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "只有采购员或管理员可以创建入库"
        }));
    }
    
    // 参数校验
    if req.received_qty <= 0 {
        return HttpResponse::BadRequest().json(serde_json::json!({"message": "入库数量必须大于0"}));
    }
    
    // 验证地域是否存在
    let region_exists: Option<(i64,)> = sqlx::query_as(
        "SELECT id FROM regions WHERE id = ?"
    )
    .bind(req.region_id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    if region_exists.is_none() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": format!("地域ID {} 不存在", req.region_id)
        }));
    }
    
    // 如果提供了SKU，检查是否存在并获取SKU的category_id
    let mut final_category_id = req.category_id;
    
    if let Some(ref sku_code) = req.sku_code {
        if !sku_code.trim().is_empty() {
            let sku_info: Option<(i64, Option<i64>)> = sqlx::query_as(
                "SELECT id, category_id FROM sku_catalog WHERE sku_code = ?"
            )
            .bind(sku_code)
            .fetch_optional(&state.pool)
            .await
            .unwrap_or(None);
            
            if let Some((_, sku_category_id)) = sku_info {
                final_category_id = match (sku_category_id, req.category_id) {
                    (Some(sku_cat_id), _) => Some(sku_cat_id),
                    (None, Some(req_cat_id)) => Some(req_cat_id),
                    (None, None) => None,
                };
            }
            // SKU不存在时，使用用户提供的category_id，不报错
        }
    }
    
    // 如果有分类，检查分类是否存在
    if let Some(cat_id) = final_category_id {
        let category_exists: Option<(i64,)> = sqlx::query_as(
            "SELECT id FROM categories WHERE id = ?"
        )
        .bind(cat_id)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);
        
        if category_exists.is_none() {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": format!("分类ID {} 不存在", cat_id)
            }));
        }
    }
    
    // 确定质检类型，默认为仓库质检(0)
    let qc_type = req.qc_type.unwrap_or_default();
    
    // 如果提供了采购单号，检查是否存在并验证数量
    if let Some(ref po_code) = req.po_code {
        let po_info: Option<(i64, String, i32)> = sqlx::query_as(
            "SELECT id, sku_code, quantity FROM purchase_orders WHERE po_code = ?"
        )
        .bind(po_code)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);
        
        let Some((_, po_sku_code, po_quantity)) = po_info else {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": format!("采购单号 {} 不存在", po_code)
            }));
        };
        
        // 只有当入库提供了 sku_code 且采购单也有 sku_code 时才验证匹配
        if let Some(req_sku) = &req.sku_code {
            if req_sku != &po_sku_code {
                return HttpResponse::BadRequest().json(serde_json::json!({
                    "message": format!(
                        "SKU不匹配：采购单的SKU是 {}，但入库的SKU是 {}",
                        po_sku_code, req_sku
                    )
                }));
            }
        }
        
        let already_received_result = sqlx::query_as::<_, (i64,)>(
            "SELECT CAST(COALESCE(SUM(received_qty), 0) AS SIGNED) FROM inventory WHERE po_code = ?"
        )
        .bind(po_code)
        .fetch_one(&state.pool)
        .await;
        
        let already_received = match already_received_result {
            Ok((qty,)) => qty as i32,
            Err(e) => {
                eprintln!("Error querying already received quantity: {}", e);
                return HttpResponse::InternalServerError().json(serde_json::json!({
                    "message": format!("查询已入库数量失败: {}", e)
                }));
            }
        };
        
        let total_will_be = already_received + req.received_qty;
        
        if total_will_be > po_quantity {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": format!(
                    "入库数量超出采购数量。采购数量: {}, 已入库: {}, 本次入库: {}, 总计: {} (超出 {})",
                    po_quantity, already_received, req.received_qty, total_will_be, total_will_be - po_quantity
                )
            }));
        }
    }
    
    // 生成库存编号
    let inventory_code = match generate_inventory_code(&state.pool, req.region_id, final_category_id).await {
        Ok(code) => code,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("生成库存编号失败: {}", e)
        }))
    };
    
    // 插入数据库（添加 qc_type 字段和 received_by 入库人）
    // 插入数据库（添加 item_name 字段）
let res = sqlx::query(
    "INSERT INTO inventory(
        inventory_code, sku_code, region_id, category_id, location, 
        received_date, received_qty, current_qty, po_code, notes, lock_status, qc_type, received_by, item_name
     ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)"
)
.bind(&inventory_code)
.bind(&req.sku_code)
.bind(req.region_id)
.bind(final_category_id)
.bind(&req.location)
.bind(Utc::now())
.bind(req.received_qty)
.bind(req.received_qty)
.bind(&req.po_code)
.bind(&req.notes)
.bind(qc_type as i8)
.bind(&req.received_by)
.bind(&req.item_name)  // ✅ 新增：绑定物品名称
.execute(&state.pool)
.await;

    
    match res {
        Ok(r) => {
            let inventory_id = r.last_insert_id();
            
            // 如果有采购单号，自动更新采购单状态
            if let Some(ref po_code) = req.po_code {
                let update_res = sqlx::query(
                    "UPDATE purchase_orders SET status = '已入库', lock_status = 2 WHERE po_code = ?"
                )
                .bind(po_code)
                .execute(&state.pool)
                .await;
                
                if let Err(e) = update_res {
                    eprintln!("Warning: 更新采购单状态失败: {}", e);
                }
            }
            
            HttpResponse::Created().json(serde_json::json!({
                "id": inventory_id,
                "inventory_code": inventory_code,
                "qc_type": qc_type as i8,
                "qc_type_desc": qc_type.description(),
                "message": "入库成功"
            }))
        },
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("入库失败: {}", e)
        }))
    }
}

/// 获取库存列表
#[get("/api/inventory")]
pub async fn list_inventory(
    state: web::Data<AppState>,
    query: web::Query<QueryInventoryParams>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：普通员工、库管、采购员、管理员都可以查看
    use crate::handlers::{check_is_employee, check_is_stock_keeper, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 所有角色都可以查看库存列表
    if !is_employee && !is_stock_keeper && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "无权限查看库存列表"
        }));
    }
    
    // 使用常量替代魔法数字
    const DEFAULT_PAGE_SIZE: u32 = 20;
    const MAX_PAGE_SIZE: u32 = 100;
    
    let page = if query.page == 0 { 1 } else { query.page };
    let page_size = if query.page_size == 0 { DEFAULT_PAGE_SIZE } else { query.page_size.min(MAX_PAGE_SIZE) };
    let offset = (page - 1) * page_size;
    
    // 构建动态查询条件
    let mut conditions = Vec::new();
    let mut params = Vec::new();
    
    // SKU代码筛选（需要指定表别名避免歧义）
    if let Some(ref sku_code) = query.sku_code {
        conditions.push("i.sku_code = ?");
        params.push(sku_code.clone());
    }
    
    // 分类ID筛选（需要指定表别名避免歧义）
    if let Some(category_id) = query.category_id {
        conditions.push("i.category_id = ?");
        params.push(category_id.to_string());
    }
    
    // 库位筛选（模糊搜索，需要指定表别名避免歧义）
    if let Some(ref location) = query.location {
        conditions.push("i.location LIKE ?");
        params.push(format!("%{}%", location));
    }
    
    // 采购单号筛选（需要指定表别名避免歧义）
    if let Some(ref po_code) = query.po_code {
        conditions.push("i.po_code = ?");
        params.push(po_code.clone());
    }
    
    // 日期范围筛选
    if let Some(ref start_date) = query.start_date {
        conditions.push("i.received_date >= ?");
        params.push(start_date.clone());
    }
    if let Some(ref end_date) = query.end_date {
        conditions.push("i.received_date <= ?");
        params.push(end_date.clone());
    }
    
    // 库存筛选
    if query.has_stock.unwrap_or(false) {
        conditions.push("i.current_qty > 0");
    }
    
    // 关键词搜索
    if let Some(ref keyword) = query.keyword {
        conditions.push("(i.inventory_code LIKE ? OR i.notes LIKE ? OR i.sku_code LIKE ? OR i.location LIKE ? OR i.po_code LIKE ? OR s.name LIKE ?)");
        params.push(format!("%{}%", keyword));
        params.push(format!("%{}%", keyword));
        params.push(format!("%{}%", keyword));
        params.push(format!("%{}%", keyword));
        params.push(format!("%{}%", keyword));
        params.push(format!("%{}%", keyword));
    }
    
    // 锁定状态筛选（需要指定表别名避免歧义）
    if let Some(lock_status) = query.lock_status {
        conditions.push("i.lock_status = ?");
        params.push(lock_status.to_string());
    }
    
    // 构建SQL查询
    let where_clause = if conditions.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", conditions.join(" AND "))
    };
    
    let count_sql = format!("SELECT COUNT(*) FROM inventory i LEFT JOIN sku_catalog s ON i.sku_code = s.sku_code {}", where_clause);
    let list_sql = format!(
        "SELECT i.*, s.name as sku_name FROM inventory i LEFT JOIN sku_catalog s ON i.sku_code = s.sku_code {} ORDER BY i.received_date DESC, i.id DESC LIMIT ? OFFSET ?",
        where_clause
    );
    
    // 执行计数查询
    let mut count_query = sqlx::query_as::<_, (i64,)>(&count_sql);
    for param in &params {
        count_query = count_query.bind(param);
    }
    
    let total = match count_query.fetch_one(&state.pool).await {
        Ok((count,)) => count,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("查询失败: {}", e)
        }))
    };
    
    // 执行分页查询
    let mut list_query = sqlx::query_as::<_, Inventory>(&list_sql);
    for param in &params {
        list_query = list_query.bind(param);
    }
    list_query = list_query.bind(page_size as i64).bind(offset as i64);
    
    let items = match list_query.fetch_all(&state.pool).await {
        Ok(v) => v,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("查询失败: {}", e)
        }))
    };
    
    let total_pages = ((total as f64) / (page_size as f64)).ceil() as u32;
    
    HttpResponse::Ok().json(InventoryListResponse {
        items,
        total,
        page,
        page_size,
        total_pages,
    })
}

/// 根据ID获取库存详情
#[get("/api/inventory/{id}")]
pub async fn get_inventory(
    state: web::Data<AppState>,
    path: web::Path<i64>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：所有角色都可以查看库存详情
    use crate::handlers::{check_is_employee, check_is_stock_keeper, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if !is_employee && !is_stock_keeper && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "无权限查看库存详情"
        }));
    }
    
    let id = path.into_inner();
    let item: Option<Inventory> = sqlx::query_as(
        "SELECT i.*, s.name as sku_name FROM inventory i 
         LEFT JOIN sku_catalog s ON i.sku_code = s.sku_code 
         WHERE i.id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    match item {
        Some(inv) => HttpResponse::Ok().json(inv),
        None => HttpResponse::NotFound().json(serde_json::json!({
            "message": "库存记录不存在"
        }))
    }
}

/// 根据库存编号获取详情
#[get("/api/inventory/code/{inventory_code}")]
pub async fn get_inventory_by_code(
    state: web::Data<AppState>,
    path: web::Path<String>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：所有角色都可以查看
    use crate::handlers::{check_is_employee, check_is_stock_keeper, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if !is_employee && !is_stock_keeper && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "无权限查看库存详情"
        }));
    }
    
    let inventory_code = path.into_inner();
    let item: Option<Inventory> = sqlx::query_as(
        "SELECT i.*, s.name as sku_name FROM inventory i 
         LEFT JOIN sku_catalog s ON i.sku_code = s.sku_code 
         WHERE i.inventory_code = ?"
    )
    .bind(&inventory_code)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    match item {
        Some(inv) => HttpResponse::Ok().json(inv),
        None => HttpResponse::NotFound().json(serde_json::json!({
            "message": format!("库存编号 {} 不存在", inventory_code)
        }))
    }
}

/// 更新库存信息
#[put("/api/inventory/{id}")]
pub async fn update_inventory(
    state: web::Data<AppState>,
    path: web::Path<i64>,
    req: web::Json<UpdateInventoryReq>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：只有库管或管理员可以更新库存信息
    use crate::handlers::{check_is_stock_keeper, check_is_admin};
    
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if !is_stock_keeper && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "只有库管或管理员可以更新库存信息"
        }));
    }
    
    let id = path.into_inner();
    
    // 检查库存记录是否存在并获取锁定状态
    let inv: Option<(i64, String, i8)> = sqlx::query_as(
        "SELECT id, inventory_code, lock_status FROM inventory WHERE id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    let Some((_, inventory_code, lock_status)) = inv else {
        return HttpResponse::NotFound().json(serde_json::json!({
            "message": "库存记录不存在"
        }));
    };
    
    // 检查锁定状态 - Level2(2) 禁止更改
    if lock_status == 2 {
        return HttpResponse::Forbidden()
            .json(serde_json::json!({
                "message": format!("库存 [{}] 已锁定2级，禁止更改操作", inventory_code),
                "lock_status": 2,
                "lock_description": "锁定2级(禁止更改删除)"
            }));
    }
    
    // 更新库存信息（只允许更新location和notes）
    let res = sqlx::query(
        "UPDATE inventory SET 
            location = COALESCE(?, location),
            notes = COALESCE(?, notes)
         WHERE id = ?"
    )
    .bind(&req.location)
    .bind(&req.notes)
    .bind(id)
    .execute(&state.pool)
    .await;
    
    match res {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "id": id,
            "message": "库存信息更新成功"
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("更新失败: {}", e)
        }))
    }
}

/// 删除库存记录
#[delete("/api/inventory/{id}")]
pub async fn delete_inventory(
    state: web::Data<AppState>,
    path: web::Path<i64>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：只有库管或管理员可以删除库存
    use crate::handlers::{check_is_stock_keeper, check_is_admin};
    
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if !is_stock_keeper && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "只有库管或管理员可以删除库存"
        }));
    }
    
    let id = path.into_inner();
    
    // 先获取库存信息
    let inv: Option<Inventory> = sqlx::query_as(
        "SELECT i.*, s.name as sku_name FROM inventory i 
         LEFT JOIN sku_catalog s ON i.sku_code = s.sku_code 
         WHERE i.id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    let Some(inv_data) = inv else {
        return HttpResponse::NotFound().json(serde_json::json!({
            "message": "库存记录不存在"
        }));
    };
    
    // 检查锁定状态 - Level1(1) 和 Level2(2) 都禁止删除
    if inv_data.lock_status as i8 >= 1 {
        let description = match inv_data.lock_status as i8 {
            1 => "锁定1级(禁止删除)",
            2 => "锁定2级(禁止更改删除)",
            _ => "锁定状态"
        };
        
        return HttpResponse::Forbidden()
            .json(serde_json::json!({
                "message": format!("库存 [{}] 已{}，禁止删除操作", inv_data.inventory_code, description),
                "inventory_code": inv_data.inventory_code,
                "lock_status": inv_data.lock_status,
                "lock_description": description
            }));
    }
    
    // 业务逻辑检查：当前库存不为0不能删除
    if inv_data.current_qty > 0 {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "当前库存不为0，不能删除。请先出库清空库存。"
        }));
    }
    
    // 执行删除
    let res = sqlx::query("DELETE FROM inventory WHERE id = ?")
        .bind(id)
        .execute(&state.pool)
        .await;
    
    match res {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "message": "库存记录删除成功",
            "deleted": inv_data
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("删除失败: {}", e)
        }))
    }
}

/// 库存统计查询参数
#[derive(serde::Deserialize)]
pub struct StatsQueryParams {
    #[serde(default)]
    pub sku_code: Option<String>,
    #[serde(default)]
    pub category_id: Option<i64>,
}

/// 库存统计
#[get("/api/inventory/stats")]
pub async fn get_inventory_stats(
    state: web::Data<AppState>,
    query: web::Query<StatsQueryParams>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：普通员工不能查看统计
    use crate::handlers::{check_is_employee, check_is_stock_keeper, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工不能查看统计
    if is_employee && !is_stock_keeper && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无权限查看库存统计"
        }));
    }
    
    // 获取查询参数
    let sku_code = query.sku_code.as_deref();
    let category_id = query.category_id;
    
    // 调试输出
    eprintln!("统计查询 - sku_code: {:?}, category_id: {:?}", sku_code, category_id);
    
    // 构建WHERE条件
    let mut where_clause = String::from("WHERE 1=1");
    if sku_code.is_some() {
        where_clause.push_str(" AND sku_code = ?");
    }
    if category_id.is_some() {
        where_clause.push_str(" AND category_id = ?");
    }
    
    // 构建完整SQL
    let sql = format!(
        "SELECT 
            COUNT(*) as total_batches,
            CAST(COALESCE(SUM(received_qty), 0) AS SIGNED) as total_received,
            CAST(COALESCE(SUM(current_qty), 0) AS SIGNED) as total_current,
            CAST(COALESCE(SUM(CASE WHEN current_qty = 0 THEN 1 ELSE 0 END), 0) AS SIGNED) as zero_stock,
            CAST(COALESCE(SUM(CASE WHEN current_qty > 0 THEN 1 ELSE 0 END), 0) AS SIGNED) as active
         FROM inventory {}",
        where_clause
    );
    
    // 调试输出SQL
    eprintln!("执行SQL: {}", sql);
    
    // 绑定参数
    let mut stats_query = sqlx::query_as::<_, (i64, i64, i64, i64, i64)>(&sql);
    if let Some(sku) = sku_code {
        eprintln!("绑定 sku_code: {}", sku);
        stats_query = stats_query.bind(sku);
    }
    if let Some(cat_id) = category_id {
        eprintln!("绑定 category_id: {}", cat_id);
        stats_query = stats_query.bind(cat_id);
    }
    
    let stats_result = stats_query.fetch_optional(&state.pool).await;
    
    let stats = match stats_result {
        Ok(Some(s)) => s,
        Ok(None) => (0, 0, 0, 0, 0),
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("统计查询失败: {}", e)
        }))
    };
    
    let (total_batches, total_received, total_current, zero_stock, active) = stats;
    let total_outbound = total_received - total_current;
    let utilization_rate = if total_received > 0 {
        (total_current as f64 / total_received as f64) * 100.0
    } else {
        0.0
    };
    
    HttpResponse::Ok().json(InventoryStats {
        total_batches,
        total_received_qty: total_received,
        total_current_qty: total_current,
        total_outbound_qty: total_outbound,
        utilization_rate,
        zero_stock_batches: zero_stock,
        active_batches: active,
    })
}

/// 根据采购单获取库存
#[get("/api/inventory/by-po/{po_code}")]
pub async fn get_inventory_by_po(
    state: web::Data<AppState>,
    path: web::Path<String>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：采购员、库管、管理员可以查看，普通员工不能
    use crate::handlers::{check_is_employee, check_is_stock_keeper, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工不能查看
    if is_employee && !is_stock_keeper && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无权限查看采购单入库记录"
        }));
    }
    
    let po_code = path.into_inner();
    
    let inventories: Result<Vec<Inventory>, _> = sqlx::query_as(
        "SELECT i.*, s.name as sku_name FROM inventory i 
         LEFT JOIN sku_catalog s ON i.sku_code = s.sku_code 
         WHERE i.po_code = ? ORDER BY i.received_date DESC"
    )
    .bind(&po_code)
    .fetch_all(&state.pool)
    .await;
    
    match inventories {
        Ok(items) => HttpResponse::Ok().json(serde_json::json!({
            "po_code": po_code,
            "total_batches": items.len(),
            "inventories": items
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("查询失败: {}", e)
        }))
    }
}

/// SKU汇总查询参数
#[derive(serde::Deserialize)]
pub struct SkuSummaryQueryParams {
    #[serde(default)]
    pub category_id: Option<i64>,
    #[serde(default)]
    pub has_stock: Option<bool>,
}

/// 按SKU汇总库存
#[get("/api/inventory/summary/sku")]
pub async fn get_sku_summary(
    state: web::Data<AppState>,
    query: web::Query<SkuSummaryQueryParams>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：普通员工不能查看汇总
    use crate::handlers::{check_is_employee, check_is_stock_keeper, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工不能查看汇总
    if is_employee && !is_stock_keeper && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无权限查看库存汇总"
        }));
    }
    
    // 构建WHERE条件
    let mut where_clauses = Vec::new();
    if query.category_id.is_some() {
        where_clauses.push("i.category_id = ?");
    }
    
    let where_clause = if where_clauses.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", where_clauses.join(" AND "))
    };
    
    // 构建HAVING条件
    let having_clause = if query.has_stock.unwrap_or(false) {
        "HAVING total_current_qty > 0"
    } else {
        ""
    };
    
    // 使用JOIN查询一次性获取所有数据
    let sql = format!(
        r#"SELECT 
            i.sku_code,
            i.category_id,
            CAST(COUNT(*) AS SIGNED) as total_batches,
            CAST(COALESCE(SUM(i.current_qty), 0) AS SIGNED) as total_current_qty,
            CAST(COALESCE(SUM(i.received_qty), 0) AS SIGNED) as total_received_qty,
            s.name as sku_name,
            GROUP_CONCAT(DISTINCT i.location) as locations
         FROM inventory i
         LEFT JOIN sku_catalog s ON i.sku_code = s.sku_code
         {}
         GROUP BY i.sku_code, i.category_id, s.name
         {}
         ORDER BY i.sku_code"#,
        where_clause,
        having_clause
    );
    
    // 绑定参数
    let mut summary_query = sqlx::query_as::<_, (String, Option<i64>, i64, i64, i64, Option<String>, Option<String>)>(&sql);
    if let Some(cat_id) = query.category_id {
        summary_query = summary_query.bind(cat_id);
    }
    
    match summary_query.fetch_all(&state.pool).await {
        Ok(items) => {
            let result: Vec<SkuInventorySummary> = items.into_iter()
                .map(|(sku_code, category_id, total_batches, total_current_qty, total_received_qty, sku_name, locations)| {
                    let location_list = locations
                        .map(|locs| locs.split(',').map(|s| s.trim().to_string()).collect::<Vec<_>>())
                        .unwrap_or_default();
                    
                    SkuInventorySummary {
                        sku_code,
                        sku_name,
                        category_id,
                        total_batches,
                        total_current_qty,
                        total_received_qty,
                        locations: location_list,
                    }
                })
                .collect();
            
            HttpResponse::Ok().json(serde_json::json!({
                "items": result,
                "total": result.len()
            }))
        },
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("统计失败: {}", e)
        }))
    }
}

/// 低库存预警查询参数
#[derive(serde::Deserialize)]
pub struct LowStockQueryParams {
    #[serde(default = "default_threshold")]
    pub threshold: i32,
    #[serde(default)]
    pub category_id: Option<i64>,
}

fn default_threshold() -> i32 {
    10
}

/// 低库存预警
#[get("/api/inventory/low-stock")]
pub async fn get_low_stock(
    state: web::Data<AppState>,
    query: web::Query<LowStockQueryParams>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：普通员工不能查看
    use crate::handlers::{check_is_employee, check_is_stock_keeper, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工不能查看
    if is_employee && !is_stock_keeper && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无权限查看低库存预警"
        }));
    }
    
    let threshold = query.threshold;
    
    // 构建WHERE条件
    let where_clause = if query.category_id.is_some() {
        "WHERE category_id = ?"
    } else {
        ""
    };
    
    // 构建完整SQL
    let sql = format!(
        "SELECT 
            sku_code,
            CAST(COALESCE(SUM(current_qty), 0) AS SIGNED) as total_qty
         FROM inventory
         {}
         GROUP BY sku_code
         HAVING total_qty < ?
         ORDER BY total_qty ASC",
        where_clause
    );
    
    // 绑定参数
    let mut summary_query = sqlx::query_as::<_, (String, i64)>(&sql);
    if let Some(cat_id) = query.category_id {
        summary_query = summary_query.bind(cat_id);
    }
    summary_query = summary_query.bind(threshold);
    
    let summary: Result<Vec<(String, i64)>, _> = summary_query
        .fetch_all(&state.pool)
        .await;
    
    match summary {
        Ok(items) => {
            let mut result = Vec::new();
            
            for (sku_code, current_qty) in items {
                // 获取SKU名称
                let sku_name: Option<(String,)> = sqlx::query_as(
                    "SELECT name FROM sku_catalog WHERE sku_code = ?"
                )
                .bind(&sku_code)
                .fetch_optional(&state.pool)
                .await
                .unwrap_or(None);
                
                let status = if current_qty == 0 {
                    "out_of_stock".to_string()
                } else {
                    "low_stock".to_string()
                };
                
                result.push(LowStockItem {
                    sku_code,
                    sku_name: sku_name.map(|(name,)| name),
                    current_qty,
                    threshold,
                    status,
                });
            }
            
            HttpResponse::Ok().json(LowStockResponse {
                items: result.clone(),
                total: result.len() as i64,
            })
        },
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("查询失败: {}", e)
        }))
    }
}

/// 更新库存锁定状态
#[put("/api/inventory/{id}/lock-status")]
pub async fn update_inv_lock_status(
    state: web::Data<AppState>,
    path: web::Path<i64>,
    req: web::Json<InvUpdateLockStatusReq>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：只有管理员可以修改锁定状态
    use crate::handlers::check_is_admin;
    
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "只有管理员可以修改库存锁定状态"
        }));
    }
    
    let id = path.into_inner();
    
    // 校验状态值
    if ![0, 1, 2].contains(&req.lock_status) {
        return HttpResponse::BadRequest()
            .json(serde_json::json!({
                "message": "无效的锁定状态，只允许 0(未锁定)/1(锁定1级)/2(锁定2级)",
                "allowed_values": [0, 1, 2]
            }));
    }
    
    // 检查库存是否存在
    let exists: Option<(i64, String, i8)> = sqlx::query_as(
        "SELECT id, inventory_code, lock_status FROM inventory WHERE id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    let Some((_, inventory_code, old_status)) = exists else {
        return HttpResponse::NotFound()
            .json(serde_json::json!({"message": "库存记录不存在"}));
    };
    
    // 如果状态没有变化，直接返回
    if old_status == req.lock_status {
        return HttpResponse::Ok()
            .json(serde_json::json!({
                "message": "锁定状态未变化",
                "id": id,
                "inventory_code": inventory_code,
                "lock_status": old_status
            }));
    }
    
    // 更新锁定状态
    let res = sqlx::query(
        "UPDATE inventory SET lock_status = ? WHERE id = ?"
    )
    .bind(req.lock_status)
    .bind(id)
    .execute(&state.pool)
    .await;
    
    match res {
        Ok(_) => {
            let old_desc = match old_status {
                0 => "未锁定",
                1 => "锁定1级(禁止删除)",
                2 => "锁定2级(禁止更改删除)",
                _ => "未知状态"
            };
            let new_desc = match req.lock_status {
                0 => "未锁定",
                1 => "锁定1级(禁止删除)",
                2 => "锁定2级(禁止更改删除)",
                _ => "未知状态"
            };
            
            HttpResponse::Ok().json(serde_json::json!({
                "message": "锁定状态更新成功",
                "id": id,
                "inventory_code": inventory_code,
                "old_status": old_status,
                "old_description": old_desc,
                "new_status": req.lock_status,
                "new_description": new_desc,
                "reason": req.reason
            }))
        },
        Err(e) => HttpResponse::InternalServerError()
            .json(serde_json::json!({"message": e.to_string()}))
    }
}