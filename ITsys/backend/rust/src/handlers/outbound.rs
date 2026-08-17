use actix_web::{get, post, put, delete, web, HttpResponse, Responder, HttpRequest};
use sqlx::Pool;
use sqlx::MySql;
use chrono::Utc;

use crate::db::AppState;
use crate::models::{
    Outbound, CreateOutboundReq, UpdateOutboundReq, QueryOutboundParams, OutboundListResponse,
    OutboundStats, OutboundStatsParams, CreateOutboundResponse,
    OutboundsByInventoryResponse
};

/// 生成出库单编号: OUTYYYYMMDDNNNNNN
async fn generate_out_code(pool: &Pool<MySql>) -> Result<String, sqlx::Error> {
    let today = Utc::now().format("%Y%m%d").to_string();
    let prefix = format!("OUT{}", today);
    
    let last_code: Option<(String,)> = sqlx::query_as(
        "SELECT out_code FROM outbound WHERE out_code LIKE ? ORDER BY out_code DESC LIMIT 1"
    )
    .bind(format!("{}%", prefix))
    .fetch_optional(pool)
    .await?;
    
    let seq = if let Some((code,)) = last_code {
        if let Some(seq_str) = code.strip_prefix(&prefix) {
            seq_str.parse::<u32>().unwrap_or(0) + 1
        } else {
            1
        }
    } else {
        1
    };
    
    Ok(format!("{}{:06}", prefix, seq))
}

/// 健康检查
#[get("/api/outbound/health")]
pub async fn outbound_health() -> impl Responder {
    HttpResponse::Ok().body("outbound service ok")
}

/// 创建出库记录
#[post("/api/outbound")]
pub async fn create_outbound(
    state: web::Data<AppState>,
    req: web::Json<CreateOutboundReq>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    use crate::handlers::{check_permission_for_request, check_is_employee, check_is_stock_keeper, check_is_purchaser, check_is_admin};
    
    // 检查用户角色
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工只能查看库存和发起出库申请，不能直接执行出库
    if is_employee && !is_stock_keeper && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无直接出库权限，请提交出库申请"
        }));
    }
    
    // 采购员禁止出库
    if is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "采购员禁止执行出库操作"
        }));
    }
    
    // 库管或管理员需要具体的出库权限
    if !is_admin {
        match check_permission_for_request(&state, &http_req, "outbound:create").await {
            Ok(true) => {},
            Ok(false) => return HttpResponse::Forbidden().json(serde_json::json!({
                "message": "没有出库权限"
            })),
            Err(e) => return HttpResponse::Unauthorized().json(serde_json::json!({
                "message": e.to_string()
            })),
        }
    }

    // 参数校验
    if req.sku_code.trim().is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "SKU编码不能为空"
        }));
    }
    if req.quantity <= 0 {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "出库数量必须大于0"
        }));
    }
    if req.applicant.trim().is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "申请人不能为空"
        }));
    }

    let mut tx = match state.pool.begin().await {
        Ok(t) => t,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("开启事务失败: {}", e)
        }))
    };

    let (inventory_code, current_qty, auto_selected) = 
        match resolve_inventory_by_sku(&mut tx, &req.sku_code, req.quantity, req.inventory_code.as_ref()).await {
            Ok(result) => result,
            Err(e) => {
                let _ = tx.rollback().await;
                return HttpResponse::BadRequest().json(serde_json::json!({ "message": e }));
            }
        };

    let out_code = match generate_out_code(&state.pool).await {
        Ok(code) => code,
        Err(e) => {
            let _ = tx.rollback().await;
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "message": format!("生成出库单号失败: {}", e)
            }));
        }
    };

    let insert_result = sqlx::query(
        "INSERT INTO outbound(out_code, applicant, executor, out_at, inventory_code, quantity, notes)
         VALUES(?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(&out_code)
    .bind(&req.applicant)
    .bind(&req.executor)
    .bind(Utc::now())
    .bind(&inventory_code)
    .bind(req.quantity)
    .bind(&req.notes)
    .execute(&mut *tx)
    .await;

    let outbound_id = match insert_result {
        Ok(r) => r.last_insert_id(),
        Err(e) => {
            let _ = tx.rollback().await;
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "message": format!("创建出库记录失败: {}", e)
            }));
        }
    };

    let new_qty = current_qty - req.quantity;
    if let Err(e) = sqlx::query("UPDATE inventory SET current_qty = ? WHERE inventory_code = ?")
        .bind(new_qty)
        .bind(&inventory_code)
        .execute(&mut *tx)
        .await
    {
        let _ = tx.rollback().await;
        return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("扣减库存失败: {}", e)
        }));
    }

    let _ = sqlx::query(
        "UPDATE inventory SET lock_status = 1 WHERE inventory_code = ? AND lock_status = 0"
    )
    .bind(&inventory_code)
    .execute(&mut *tx)
    .await;

    if let Err(e) = tx.commit().await {
        return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("提交事务失败: {}", e)
        }));
    }

    HttpResponse::Created().json(CreateOutboundResponse {
        id: outbound_id as i64,
        out_code: Some(out_code),
        message: if auto_selected { "出库成功（系统自动分配批次）" } else { "出库成功" }.to_string(),
        sku_code: req.sku_code.clone(),
        inventory_code,
        quantity: req.quantity,
        remaining_qty: new_qty,
        auto_selected,
    })
}

/// 根据SKU解析库存批次
async fn resolve_inventory_by_sku(
    tx: &mut sqlx::Transaction<'_, sqlx::MySql>,
    sku_code: &str,
    quantity: i32,
    specified_inv: Option<&String>,
) -> Result<(String, i32, bool), String> {
    
    if let Some(inv_code) = specified_inv {
        let inventory: Option<(String, String, i32)> = sqlx::query_as(
            "SELECT inventory_code, sku_code, current_qty FROM inventory 
             WHERE inventory_code = ? FOR UPDATE"
        )
        .bind(inv_code)
        .fetch_optional(&mut **tx)
        .await
        .map_err(|e| format!("查询库存失败: {}", e))?;

        let Some((code, db_sku, qty)) = inventory else {
            return Err(format!("库存批次 {} 不存在", inv_code));
        };

        if db_sku != sku_code {
            return Err(format!("库存批次 {} 不属于SKU {}（实际为{}）", code, sku_code, db_sku));
        }

        if qty < quantity {
            return Err(format!("库存批次 {} 库存不足。当前: {}, 需要: {}", code, qty, quantity));
        }

        Ok((code, qty, false))
    } else {
        let batches: Vec<(String, i32)> = sqlx::query_as(
            "SELECT inventory_code, current_qty FROM inventory 
             WHERE sku_code = ? AND current_qty > 0 
             ORDER BY id ASC
             FOR UPDATE"
        )
        .bind(sku_code)
        .fetch_all(&mut **tx)
        .await
        .map_err(|e| format!("查询SKU库存失败: {}", e))?;

        if batches.is_empty() {
            return Err(format!("SKU {} 无可用库存批次", sku_code));
        }

        for (code, qty) in &batches {
            if *qty >= quantity {
                return Ok((code.clone(), *qty, true));
            }
        }

        let total_qty: i32 = batches.iter().map(|(_, qty)| qty).sum();
        if total_qty >= quantity {
            return Err(format!(
                "单个批次库存不足，建议分批次出库。SKU总库存: {}, 最大单批次: {}", 
                total_qty,
                batches.iter().map(|(_, q)| *q).max().unwrap_or(0)
            ));
        } else {
            return Err(format!(
                "SKU {} 总库存不足。当前总库存: {}, 请求出库: {}", 
                sku_code, total_qty, quantity
            ));
        }
    }
}

/// 获取出库列表
#[get("/api/outbound")]
pub async fn list_outbound(
    state: web::Data<AppState>,
    query: web::Query<QueryOutboundParams>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    use crate::handlers::{check_is_employee, check_is_admin, get_user_id_from_request};
    
    // 检查用户角色
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 获取当前用户ID（用于普通员工的数据隔离）
    let current_user_id: Option<i32> = get_user_id_from_request(&http_req);
    
    let page = if query.page == 0 { 1 } else { query.page };
    let page_size = if query.page_size == 0 { 20 } else { query.page_size };
    let offset = (page - 1) * page_size;

    let base_query = "FROM outbound o 
        INNER JOIN inventory i ON o.inventory_code = i.inventory_code 
        LEFT JOIN sku_catalog sc ON i.sku_code = sc.sku_code 
        WHERE 1=1".to_string();

    let mut where_clauses = Vec::new();
    let mut count_query = format!("SELECT COUNT(*) {}", base_query);
    let mut list_query = format!(
        "SELECT o.*, i.sku_code, sc.name as sku_name {}", 
        base_query
    );

    // 普通员工只能查看自己申请的出库记录
    if is_employee && !is_admin {
        where_clauses.push(" AND o.applicant = ?");
    }

    if query.sku_code.is_some() {
        where_clauses.push(" AND i.sku_code = ?");
    }
    if query.inventory_code.is_some() {
        where_clauses.push(" AND o.inventory_code = ?");
    }
    if query.applicant.is_some() {
        where_clauses.push(" AND o.applicant = ?");
    }
    if query.executor.is_some() {
        where_clauses.push(" AND o.executor = ?");
    }
    if query.start_date.is_some() {
        where_clauses.push(" AND DATE(o.out_at) >= ?");
    }
    if query.end_date.is_some() {
        where_clauses.push(" AND DATE(o.out_at) <= ?");
    }
    if query.keyword.is_some() {
        where_clauses.push(" AND (o.out_code LIKE ? OR o.notes LIKE ?)");
    }
    if query.sku_name.is_some() {
        where_clauses.push(" AND sc.name LIKE ?");
    }

    for clause in &where_clauses {
        count_query.push_str(clause);
        list_query.push_str(clause);
    }
    list_query.push_str(" ORDER BY o.out_at DESC, o.id DESC LIMIT ? OFFSET ?");

    let keyword_pattern = query.keyword.as_ref().map(|k| format!("%{}%", k));
    let sku_name_pattern = query.sku_name.as_ref().map(|k| format!("%{}%", k));

    // 执行count查询
    let mut count_q = sqlx::query_as::<_, (i64,)>(&count_query);
    
    // 普通员工绑定自己的ID
    if is_employee && !is_admin {
        if let Some(uid) = current_user_id {
            let uid_str = uid.to_string();
            count_q = count_q.bind(uid_str);
        }
    }
    
    if let Some(ref sku) = query.sku_code {
        count_q = count_q.bind(sku);
    }
    if let Some(ref inv) = query.inventory_code {
        count_q = count_q.bind(inv);
    }
    if let Some(ref applicant) = query.applicant {
        count_q = count_q.bind(applicant);
    }
    if let Some(ref executor) = query.executor {
        count_q = count_q.bind(executor);
    }
    if let Some(ref start_date) = query.start_date {
        count_q = count_q.bind(start_date);
    }
    if let Some(ref end_date) = query.end_date {
        count_q = count_q.bind(end_date);
    }
    if let Some(ref pattern) = keyword_pattern {
        count_q = count_q.bind(pattern).bind(pattern);
    }
    if let Some(ref pattern) = sku_name_pattern {
        count_q = count_q.bind(pattern);
    }

    let total = match count_q.fetch_one(&state.pool).await {
        Ok((count,)) => count,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("查询失败: {}", e)
        }))
    };

    // 执行list查询
    let mut list_q = sqlx::query_as::<_, Outbound>(&list_query);
    
    // 普通员工绑定自己的ID
    if is_employee && !is_admin {
        if let Some(uid) = current_user_id {
            let uid_str = uid.to_string();
            list_q = list_q.bind(uid_str);
        }
    }
    
    if let Some(ref sku) = query.sku_code {
        list_q = list_q.bind(sku);
    }
    if let Some(ref inv) = query.inventory_code {
        list_q = list_q.bind(inv);
    }
    if let Some(ref applicant) = query.applicant {
        list_q = list_q.bind(applicant);
    }
    if let Some(ref executor) = query.executor {
        list_q = list_q.bind(executor);
    }
    if let Some(ref start_date) = query.start_date {
        list_q = list_q.bind(start_date);
    }
    if let Some(ref end_date) = query.end_date {
        list_q = list_q.bind(end_date);
    }
    if let Some(ref pattern) = keyword_pattern {
        list_q = list_q.bind(pattern).bind(pattern);
    }
    if let Some(ref pattern) = sku_name_pattern {
        list_q = list_q.bind(pattern);
    }
    list_q = list_q.bind(page_size).bind(offset);

    let items = match list_q.fetch_all(&state.pool).await {
        Ok(v) => v,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("查询失败: {}", e)
        }))
    };

    let total_pages = ((total as f64) / (page_size as f64)).ceil() as u32;

    HttpResponse::Ok().json(OutboundListResponse {
        items,
        total,
        page,
        page_size,
        total_pages,
    })
}

/// 根据ID获取出库详情
#[get("/api/outbound/{id}")]
pub async fn get_outbound(
    state: web::Data<AppState>,
    path: web::Path<i64>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    use crate::handlers::{check_is_employee, check_is_admin, get_user_id_from_request};
    
    let id = path.into_inner();
    
    // 检查用户角色
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    let current_user_id: Option<i32> = get_user_id_from_request(&http_req);
    
    let item: Option<Outbound> = sqlx::query_as(
        "SELECT o.*, i.sku_code, sc.name as sku_name 
         FROM outbound o 
         INNER JOIN inventory i ON o.inventory_code = i.inventory_code 
         LEFT JOIN sku_catalog sc ON i.sku_code = sc.sku_code 
         WHERE o.id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    match item {
        Some(outbound) => {
            // 普通员工只能查看自己的出库记录
            if is_employee && !is_admin {
                if let Some(uid) = current_user_id {
                    let uid_str = uid.to_string();
                    if outbound.applicant != uid_str {
                        return HttpResponse::Forbidden().json(serde_json::json!({
                            "message": "无权查看他人的出库记录"
                        }));
                    }
                }
            }
            HttpResponse::Ok().json(outbound)
        },
        None => HttpResponse::NotFound().json(serde_json::json!({
            "message": "出库记录不存在"
        }))
    }
}

/// 根据出库单号获取详情
#[get("/api/outbound/code/{out_code}")]
pub async fn get_outbound_by_code(
    state: web::Data<AppState>,
    path: web::Path<String>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    use crate::handlers::{check_is_employee, check_is_admin, get_user_id_from_request};
    
    let out_code = path.into_inner();
    
    // 检查用户角色
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    let current_user_id: Option<i32> = get_user_id_from_request(&http_req);
    
    let item: Option<Outbound> = sqlx::query_as(
        "SELECT * FROM outbound WHERE out_code = ?"
    )
    .bind(&out_code)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    match item {
        Some(outbound) => {
            // 普通员工只能查看自己的出库记录
            if is_employee && !is_admin {
                if let Some(uid) = current_user_id {
                    let uid_str = uid.to_string();
                    if outbound.applicant != uid_str {
                        return HttpResponse::Forbidden().json(serde_json::json!({
                            "message": "无权查看他人的出库记录"
                        }));
                    }
                }
            }
            HttpResponse::Ok().json(outbound)
        },
        None => HttpResponse::NotFound().json(serde_json::json!({
            "message": format!("出库单 {} 不存在", out_code)
        }))
    }
}

/// 根据库存编号获取出库记录
#[get("/api/outbound/by-inventory/{inventory_code}")]
pub async fn get_outbound_by_inventory(
    state: web::Data<AppState>,
    path: web::Path<String>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    use crate::handlers::{check_is_employee, check_is_stock_keeper, check_is_admin};
    
    let inventory_code = path.into_inner();
    
    // 检查用户角色 - 普通员工不能查看
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if is_employee && !is_stock_keeper && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无权限查看库存出库记录"
        }));
    }
    
    let outbounds: Result<Vec<Outbound>, _> = sqlx::query_as(
        "SELECT * FROM outbound WHERE inventory_code = ? ORDER BY out_at DESC"
    )
    .bind(&inventory_code)
    .fetch_all(&state.pool)
    .await;
    
    match outbounds {
        Ok(items) => {
            let total_quantity: i32 = items.iter().map(|o| o.quantity).sum();
            
            HttpResponse::Ok().json(OutboundsByInventoryResponse {
                inventory_code,
                total_records: items.len(),
                total_quantity,
                outbounds: items,
            })
        },
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("查询失败: {}", e)
        }))
    }
}

/// 出库统计
#[get("/api/outbound/stats")]
pub async fn get_outbound_stats(
    state: web::Data<AppState>,
    query: web::Query<OutboundStatsParams>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    use crate::handlers::{check_is_employee, check_is_stock_keeper, check_is_admin};
    
    // 检查用户角色 - 普通员工不能查看统计
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if is_employee && !is_stock_keeper && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无权限查看出库统计"
        }));
    }

    let mut where_clauses = Vec::new();
    if query.start_date.is_some() {
        where_clauses.push("DATE(out_at) >= ?");
    }
    if query.end_date.is_some() {
        where_clauses.push("DATE(out_at) <= ?");
    }
    if query.applicant.is_some() {
        where_clauses.push("applicant = ?");
    }
    
    let where_clause = if where_clauses.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", where_clauses.join(" AND "))
    };
    
    let sql = format!(
        "SELECT 
            COUNT(*) as total_records,
            CAST(COALESCE(SUM(quantity), 0) AS SIGNED) as total_quantity,
            COUNT(DISTINCT applicant) as unique_applicants,
            COUNT(DISTINCT executor) as unique_executors
         FROM outbound {}",
        where_clause
    );
    
    let mut stats_query = sqlx::query_as::<_, (i64, i64, i64, i64)>(&sql);
    if let Some(ref start_date) = query.start_date {
        stats_query = stats_query.bind(start_date);
    }
    if let Some(ref end_date) = query.end_date {
        stats_query = stats_query.bind(end_date);
    }
    if let Some(ref applicant) = query.applicant {
        stats_query = stats_query.bind(applicant);
    }
    
    let stats = match stats_query.fetch_optional(&state.pool).await {
        Ok(Some(s)) => s,
        Ok(None) => (0, 0, 0, 0),
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("统计查询失败: {}", e)
        }))
    };
    
    let (total_records, total_quantity, unique_applicants, unique_executors) = stats;
    
    let date_range = if query.start_date.is_some() || query.end_date.is_some() {
        Some(crate::models::outbound::DateRange {
            start: query.start_date.clone().unwrap_or_else(|| "N/A".to_string()),
            end: query.end_date.clone().unwrap_or_else(|| "N/A".to_string()),
        })
    } else {
        None
    };
    
    HttpResponse::Ok().json(OutboundStats {
        total_records,
        total_quantity,
        unique_applicants,
        unique_executors,
        date_range,
    })
}

/// 删除出库记录
#[delete("/api/outbound/{id}")]
pub async fn delete_outbound(
    state: web::Data<AppState>,
    path: web::Path<i64>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    use crate::handlers::{check_permission_for_request, check_is_employee, check_is_stock_keeper, check_is_purchaser, check_is_admin};
    
    // 检查用户角色
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工禁止删除出库
    if is_employee && !is_stock_keeper && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无删除出库权限"
        }));
    }
    
    // 采购员禁止删除出库
    if is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "采购员禁止执行出库操作"
        }));
    }
    
    // 库管或管理员需要具体的删除权限
    if !is_admin {
        match check_permission_for_request(&state, &http_req, "outbound:delete").await {
            Ok(true) => {},
            Ok(false) => return HttpResponse::Forbidden().json(serde_json::json!({
                "message": "没有删除出库单权限"
            })),
            Err(e) => return HttpResponse::Unauthorized().json(serde_json::json!({
                "message": e.to_string()
            })),
        }
    }

    let id = path.into_inner();
    println!("🗑️ 删除请求: id={}", id);
    
    let outbound: Option<(i64,)> = sqlx::query_as("SELECT id FROM outbound WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);
    
    match outbound {
        None => {
            println!("❌ 记录不存在: id={}", id);
            HttpResponse::NotFound().json(serde_json::json!({
                "message": "出库记录不存在"
            }))
        },
        Some(_) => {
            match sqlx::query("DELETE FROM outbound WHERE id = ?")
                .bind(id)
                .execute(&state.pool)
                .await 
            {
                Ok(result) => {
                    println!("✅ 删除成功: id={}, affected={}", id, result.rows_affected());
                    HttpResponse::Ok().json(serde_json::json!({
                        "message": "删除成功",
                        "id": id
                    }))
                },
                Err(e) => {
                    println!("❌ 删除失败: {}", e);
                    HttpResponse::InternalServerError().json(serde_json::json!({
                        "message": format!("删除失败: {}", e)
                    }))
                }
            }
        }
    }
}

/// 更新出库记录
#[put("/api/outbound/{id}")]
pub async fn update_outbound(
    state: web::Data<AppState>,
    path: web::Path<i64>,
    req: web::Json<UpdateOutboundReq>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    use crate::handlers::{check_permission_for_request, check_is_employee, check_is_stock_keeper, check_is_purchaser, check_is_admin};
    
    // 检查用户角色
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工禁止修改出库
    if is_employee && !is_stock_keeper && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无编辑出库权限"
        }));
    }
    
    // 采购员禁止修改出库
    if is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "采购员禁止执行出库操作"
        }));
    }
    
    // 库管或管理员需要具体的编辑权限
    if !is_admin {
        match check_permission_for_request(&state, &http_req, "outbound:edit").await {
            Ok(true) => {},
            Ok(false) => return HttpResponse::Forbidden().json(serde_json::json!({
                "message": "没有编辑出库单权限"
            })),
            Err(e) => return HttpResponse::Unauthorized().json(serde_json::json!({
                "message": e.to_string()
            })),
        }
    }

    let id = path.into_inner();
    
    let existing: Option<Outbound> = sqlx::query_as("SELECT * FROM outbound WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);
    
    if existing.is_none() {
        return HttpResponse::NotFound().json(serde_json::json!({
            "message": "出库记录不存在"
        }));
    }
    
    let old_outbound = existing.unwrap();
    
    if let Some(new_quantity) = req.quantity {
        if new_quantity <= 0 {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": "出库数量必须大于0"
            }));
        }
        
        let old_quantity = old_outbound.quantity;
        let quantity_diff = new_quantity - old_quantity;
        
        if quantity_diff != 0 {
            let mut tx = match state.pool.begin().await {
                Ok(t) => t,
                Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
                    "message": format!("事务开启失败: {}", e)
                }))
            };
            
            let inventory_change = -quantity_diff;
            
            let update_inventory_res = sqlx::query(
                "UPDATE inventory SET current_qty = current_qty + ? WHERE inventory_code = ?"
            )
            .bind(inventory_change)
            .bind(&old_outbound.inventory_code)
            .execute(&mut *tx)
            .await;
            
            if let Err(e) = update_inventory_res {
                let _ = tx.rollback().await;
                return HttpResponse::InternalServerError().json(serde_json::json!({
                    "message": format!("更新库存失败: {}", e)
                }));
            }
            
            let inventory_check: Option<(i32,)> = sqlx::query_as(
                "SELECT current_qty FROM inventory WHERE inventory_code = ?"
            )
            .bind(&old_outbound.inventory_code)
            .fetch_optional(&mut *tx)
            .await
            .unwrap_or(None);
            
            if let Some((current_qty,)) = inventory_check {
                if current_qty < 0 {
                    let _ = tx.rollback().await;
                    return HttpResponse::BadRequest().json(serde_json::json!({
                        "message": format!("库存不足，当前库存: {}", current_qty + quantity_diff)
                    }));
                }
            }
            
            let update_res = sqlx::query(
                "UPDATE outbound SET quantity = ?, applicant = ?, executor = ?, notes = ? WHERE id = ?"
            )
            .bind(new_quantity)
            .bind(req.applicant.as_ref().unwrap_or(&old_outbound.applicant))
            .bind(req.executor.as_ref().or(old_outbound.executor.as_ref()))
            .bind(req.notes.as_ref().or(old_outbound.notes.as_ref()))
            .bind(id)
            .execute(&mut *tx)
            .await;
            
            if let Err(e) = update_res {
                let _ = tx.rollback().await;
                return HttpResponse::InternalServerError().json(serde_json::json!({
                    "message": format!("更新出库记录失败: {}", e)
                }));
            }
            
            if let Err(e) = tx.commit().await {
                return HttpResponse::InternalServerError().json(serde_json::json!({
                    "message": format!("事务提交失败: {}", e)
                }));
            }
        } else {
            let update_res = sqlx::query(
                "UPDATE outbound SET applicant = ?, executor = ?, notes = ? WHERE id = ?"
            )
            .bind(req.applicant.as_ref().unwrap_or(&old_outbound.applicant))
            .bind(req.executor.as_ref().or(old_outbound.executor.as_ref()))
            .bind(req.notes.as_ref().or(old_outbound.notes.as_ref()))
            .bind(id)
            .execute(&state.pool)
            .await;
            
            if let Err(e) = update_res {
                return HttpResponse::InternalServerError().json(serde_json::json!({
                    "message": format!("更新出库记录失败: {}", e)
                }));
            }
        }
    } else {
        let update_res = sqlx::query(
            "UPDATE outbound SET applicant = ?, executor = ?, notes = ? WHERE id = ?"
        )
        .bind(req.applicant.as_ref().unwrap_or(&old_outbound.applicant))
        .bind(req.executor.as_ref().or(old_outbound.executor.as_ref()))
        .bind(req.notes.as_ref().or(old_outbound.notes.as_ref()))
        .bind(id)
        .execute(&state.pool)
        .await;
        
        if let Err(e) = update_res {
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "message": format!("更新出库记录失败: {}", e)
            }));
        }
    }
    
    let updated: Option<Outbound> = sqlx::query_as("SELECT * FROM outbound WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);
    
    match updated {
        Some(outbound) => HttpResponse::Ok().json(serde_json::json!({
            "message": "出库记录更新成功",
            "data": outbound
        })),
        None => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": "更新成功但无法获取最新数据"
        }))
    }
}