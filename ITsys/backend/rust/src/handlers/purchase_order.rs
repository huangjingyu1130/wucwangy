use actix_web::{get, post, put, delete, web, HttpResponse, Responder};
use sqlx::Pool;
use sqlx::MySql;
use chrono::{Utc, DateTime};
use rust_decimal::Decimal;

use crate::db::AppState;
use crate::models::{
    PurchaseOrder, CreatePurchaseOrderReq, UpdatePurchaseOrderReq, 
    QueryPurchaseOrderParams, PurchaseOrderListResponse, PurchaseOrderStats,
    BatchCreatePurchaseOrderReq,
};
// 从 purchase_order 子模块单独导入
use crate::models::purchase_order::{UpdateLockStatusReq, PurchaseType};

/// 生成采购单编号: PO{YYYYMMDD}{6位递增序列号}
async fn generate_po_code(pool: &Pool<MySql>, date_prefix: &str) -> Result<String, sqlx::Error> {
    let prefix = format!("PO{}", date_prefix);
    
    println!("DEBUG: 生成单号前缀: {}", prefix);
    
    // 只查询不带连字符的基础单号
    let last_code: Option<(String,)> = sqlx::query_as(
        "SELECT po_code FROM purchase_orders WHERE po_code LIKE ? AND po_code NOT LIKE '%-%' ORDER BY po_code DESC LIMIT 1"
    )
    .bind(format!("{}%", prefix))
    .fetch_optional(pool)
    .await?;
    
    let seq = if let Some((code,)) = last_code {
        println!("DEBUG: 找到已有单号: {}", code);
        
        if code.len() >= prefix.len() {
            let seq_str = &code[prefix.len()..];
            seq_str.parse::<u32>().unwrap_or(0) + 1
        } else {
            1
        }
    } else {
        println!("DEBUG: 未找到该日期已有单号，从1开始");
        1
    };
    
    let result = format!("{}{:06}", prefix, seq);
    println!("DEBUG: 生成新单号: {}", result);
    
    Ok(result)
}

/// 健康检查
#[get("/api/purchase-order/health")]
pub async fn po_health() -> impl Responder {
    HttpResponse::Ok().body("purchase order service ok")
}

/// 创建采购申请
#[post("/api/purchase-orders")]
pub async fn create_purchase_order(
    state: web::Data<AppState>, 
    req: web::Json<CreatePurchaseOrderReq>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：只有采购员或管理员可以创建采购订单
    use crate::handlers::{check_is_purchaser, check_is_admin};
    
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "只有采购员或管理员可以创建采购订单"
        }));
    }
    
    // 参数校验
    if req.sku_code.trim().is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({"message": "SKU编号不能为空"}));
    }
    if req.requested_by.trim().is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({"message": "采购申请人不能为空"}));
    }
    if req.quantity <= 0 {
        return HttpResponse::BadRequest().json(serde_json::json!({"message": "采购数量必须大于0"}));
    }
    
    // 处理采购类型，默认0（普通采购）
    let purchase_type = req.purchase_type.unwrap_or(0);
    if let Some(pt) = PurchaseType::from_i8(purchase_type) {
        println!("DEBUG: 采购类型: {} - {}", purchase_type, pt.description());
    } else {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "无效的采购类型，只允许 0(普通采购)/1(淘宝采购)/2(1688采购)"
        }));
    }
    
    // 解析 purchase_at 时间，生成日期前缀
    let (date_prefix, purchase_at_datetime) = match &req.purchase_at {
        Some(dt_str) => {
            match chrono::NaiveDateTime::parse_from_str(dt_str, "%Y-%m-%d %H:%M:%S") {
                Ok(ndt) => {
                    let date_str = ndt.format("%Y%m%d").to_string();
                    let dt = DateTime::<Utc>::from_naive_utc_and_offset(ndt, Utc);
                    println!("DEBUG: 使用传入时间 {}，生成前缀: {}", dt_str, date_str);
                    (date_str, Some(dt))
                },
                Err(e) => {
                    println!("DEBUG: 时间解析失败: {}", e);
                    return HttpResponse::BadRequest().json(serde_json::json!({
                        "message": format!("采购执行时间格式错误: {}，应为: YYYY-MM-DD HH:MM:SS", e)
                    }));
                }
            }
        },
        None => {
            let now = Utc::now();
            let date_str = now.format("%Y%m%d").to_string();
            println!("DEBUG: 未提供时间，使用当前日期: {}", date_str);
            (date_str, None)
        }
    };
    
    let po_code = match generate_po_code(&state.pool, &date_prefix).await {
        Ok(code) => code,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("生成采购单编号失败: {}", e)
        }))
    };

    // 检查SKU是否存在
    let sku_exists: Option<(i64, Decimal)> = sqlx::query_as(
        "SELECT id, unit_price FROM sku_catalog WHERE sku_code = ?"
    )
    .bind(&req.sku_code)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    let Some((_, catalog_price)) = sku_exists else {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": format!("SKU编号 {} 不存在于目录中", req.sku_code)
        }));
    };
    
    let final_unit_price = req.unit_price.or(Some(catalog_price));

    // 插入数据库SQL增加 purchase_type 字段
    let res = sqlx::query(
        "INSERT INTO purchase_orders(po_code, status, purchase_type, sku_code, quantity, unit_price, requested_by, executed_by, requested_at, purchase_at, remarks) 
         VALUES(?, '待审批', ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(&po_code)
    .bind(purchase_type)  
    .bind(&req.sku_code)
    .bind(req.quantity)
    .bind(final_unit_price)
    .bind(&req.requested_by)
    .bind(&req.executed_by)
    .bind(Utc::now())
    .bind(purchase_at_datetime)
    .bind(&req.remarks)
    .execute(&state.pool)
    .await;
    
    match res {
        Ok(r) => {
            let po_id = r.last_insert_id();
            
            // 自动锁定SKU逻辑
            let _ = sqlx::query(
                "UPDATE sku_catalog SET lock_status = 1 WHERE sku_code = ? AND lock_status = 0"
            )
            .bind(&req.sku_code)
            .execute(&state.pool)
            .await;
            
            // 返回结果增加采购类型信息
            HttpResponse::Created().json(serde_json::json!({
                "id": po_id,
                "po_code": po_code,
                "message": "采购申请创建成功",
                "purchase_type": purchase_type,
                "purchase_type_desc": PurchaseType::from_i8(purchase_type).map(|t| t.description()),
                "date_prefix_used": date_prefix,
                "purchase_at": req.purchase_at
            }))
        },
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("创建采购申请失败: {}", e)
        }))
    }
}

/// 批量创建采购申请（同一采购单号下多个物料）
#[post("/api/purchase-orders/batch")]
pub async fn batch_create_purchase_orders(
    state: web::Data<AppState>, 
    req: web::Json<BatchCreatePurchaseOrderReq>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：只有采购员或管理员可以批量创建采购订单
    use crate::handlers::{check_is_purchaser, check_is_admin};
    
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "只有采购员或管理员可以批量创建采购订单"
        }));
    }
    
    // 参数校验
    if req.items.is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({"message": "物料列表不能为空"}));
    }
    
    // 解析 purchase_at 时间，生成日期前缀
    let (date_prefix, purchase_at_datetime) = match chrono::NaiveDateTime::parse_from_str(&req.purchase_at, "%Y-%m-%d %H:%M:%S") {
        Ok(ndt) => {
            let date_str = ndt.format("%Y%m%d").to_string();
            let dt = DateTime::<Utc>::from_naive_utc_and_offset(ndt, Utc);
            println!("DEBUG: 使用传入时间 {}，生成前缀: {}", req.purchase_at, date_str);
            (date_str, Some(dt))
        },
        Err(e) => {
            println!("DEBUG: 时间解析失败: {}", e);
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": format!("采购执行时间格式错误: {}，应为: YYYY-MM-DD HH:MM:SS", e)
            }));
        }
    };
    
    // 生成统一的采购单号
    let po_code = match generate_po_code(&state.pool, &date_prefix).await {
        Ok(code) => code,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("生成采购单编号失败: {}", e)
        }))
    };
    
    println!("DEBUG: 批量创建采购单号: {}", po_code);
    
    let mut success_count = 0;
    let mut failed_items: Vec<String> = Vec::new();
    let base_po_code = po_code.clone();
    
    println!("DEBUG: 收到批量导入请求，共{}条", req.items.len());
    println!("DEBUG: purchase_at = {}", req.purchase_at);
    
    // 逐个插入物料
    for (index, item) in req.items.iter().enumerate() {
        // 为每个物料生成带序号的po_code
        let item_po_code = if index == 0 {
            base_po_code.clone()
        } else {
            format!("{}-{}", base_po_code, index)
        };
        
        println!("DEBUG: 处理第{}条: SKU={}, quantity={}, requested_by={}, po_code={}", index + 1, item.sku_code, item.quantity, item.requested_by, item_po_code);
        
        // 参数校验
        if item.sku_code.trim().is_empty() {
            failed_items.push(format!("第{}条: SKU编号为空", index + 1));
            continue;
        }
        if item.requested_by.trim().is_empty() {
            failed_items.push(format!("第{}条: 采购申请人为空", index + 1));
            continue;
        }
        if item.quantity <= 0 {
            failed_items.push(format!("第{}条: 采购数量必须大于0", index + 1));
            continue;
        }
        
        // 采购类型默认值
        let purchase_type = item.purchase_type.unwrap_or(0);
        if PurchaseType::from_i8(purchase_type).is_none() {
            failed_items.push(format!("第{}条: 无效的采购类型", index + 1));
            continue;
        }
        
        // 检查SKU是否存在
        println!("DEBUG: 查询SKU: {}", item.sku_code);
        let sku_exists: Option<(i64, Decimal)> = sqlx::query_as(
            "SELECT id, unit_price FROM sku_catalog WHERE sku_code = ?"
        )
        .bind(&item.sku_code)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);
        
        println!("DEBUG: SKU查询结果: {:?}", sku_exists);
        
        let catalog_price = match sku_exists {
            Some((_, price)) => {
                println!("DEBUG: SKU {} 存在，价格={}", item.sku_code, price);
                price
            },
            None => {
                println!("DEBUG: SKU {} 不存在！", item.sku_code);
                failed_items.push(format!("第{}条: SKU编号 {} 不存在", index + 1, item.sku_code));
                continue;
            }
        };
        
        let final_unit_price = item.unit_price.or(Some(catalog_price));
        
        // 插入数据库
        println!("DEBUG: 开始插入: po_code={}, sku={}, qty={}, price={:?}", item_po_code, item.sku_code, item.quantity, final_unit_price);
        
        let res = sqlx::query(
            "INSERT INTO purchase_orders(po_code, status, purchase_type, sku_code, quantity, unit_price, requested_by, executed_by, requested_at, purchase_at, remarks) 
             VALUES(?, '待审批', ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(&item_po_code)
        .bind(purchase_type)  
        .bind(&item.sku_code)
        .bind(item.quantity)
        .bind(final_unit_price)
        .bind(&item.requested_by)
        .bind(&item.executed_by)
        .bind(Utc::now())
        .bind(purchase_at_datetime)
        .bind(&item.remarks)
        .execute(&state.pool)
        .await;
        
        match res {
            Ok(_) => {
                println!("DEBUG: 插入成功!");
                // 自动锁定SKU逻辑
                let _ = sqlx::query(
                    "UPDATE sku_catalog SET lock_status = 1 WHERE sku_code = ? AND lock_status = 0"
                )
                .bind(&item.sku_code)
                .execute(&state.pool)
                .await;
                
                success_count += 1;
            },
            Err(e) => {
                println!("DEBUG: 插入失败: {}", e);
                failed_items.push(format!("第{}条: 插入失败 - {}", index + 1, e));
            }
        }
    }
    
    println!("DEBUG: 批量导入完成，成功{}条，失败{}条", success_count, failed_items.len());
    
    // 返回结果
    if success_count > 0 {
        HttpResponse::Created().json(serde_json::json!({
            "id": 0,
            "po_code": po_code,
            "message": format!("批量创建成功，共添加{}条物料记录", success_count),
            "success_count": success_count,
            "failed_items": failed_items,
            "purchase_at": req.purchase_at
        }))
    } else {
        HttpResponse::BadRequest().json(serde_json::json!({
            "message": "所有物料创建失败",
            "failed_items": failed_items
        }))
    }
}

/// 获取采购申请列表
#[get("/api/purchase-orders")]
pub async fn list_purchase_orders(
    state: web::Data<AppState>, 
    query: web::Query<QueryPurchaseOrderParams>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：普通员工不能查看采购订单
    use crate::handlers::{check_is_employee, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工禁止查看采购订单
    if is_employee && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无权限查看采购订单"
        }));
    }
    
    eprintln!("DEBUG: 接收到 keyword = {:?}", query.keyword);
    eprintln!("DEBUG: lock_status = {:?}", query.lock_status);
    eprintln!("DEBUG: start_date = {:?}", query.start_date);
    eprintln!("DEBUG: end_date = {:?}", query.end_date); 
    
    let page = if query.page == 0 { 1 } else { query.page };
    let page_size = if query.page_size == 0 { 20 } else { query.page_size };
    let offset = (page - 1) * page_size;
    
    let base_query = "FROM purchase_orders po 
        LEFT JOIN sku_catalog sc ON po.sku_code = sc.sku_code 
        WHERE 1=1".to_string();
    
    let mut where_clauses = Vec::new();
    let mut count_query = format!("SELECT COUNT(*) {}", base_query);
    let mut list_query = format!("SELECT po.* {}", base_query);
    
    if query.status.is_some() {
        where_clauses.push(" AND po.status = ?");
    }
    // 按采购类型筛选
    if query.purchase_type.is_some() {
        where_clauses.push(" AND po.purchase_type = ?");
    }
    if query.sku_code.is_some() {
        where_clauses.push(" AND po.sku_code = ?");
    }
    if query.sku_name.is_some() {
        where_clauses.push(" AND sc.name LIKE ?");
    }
    if query.requested_by.is_some() {
        where_clauses.push(" AND po.requested_by = ?");
    }
    if query.executed_by.is_some() {
        where_clauses.push(" AND po.executed_by = ?");
    }
    if query.start_date.is_some() {
        where_clauses.push(" AND DATE(po.requested_at) >= ?");
    }
    if query.end_date.is_some() {
        where_clauses.push(" AND DATE(po.requested_at) <= ?");
    }
    if query.keyword.is_some() {
        where_clauses.push(" AND (po.po_code LIKE ? OR po.remarks LIKE ? OR sc.name LIKE ? OR sc.sku_code LIKE ? OR sc.vendor LIKE ? OR po.requested_by LIKE ? OR po.executed_by LIKE ?)");
    }
    if query.lock_status.is_some() {
        where_clauses.push(" AND po.lock_status = ?");
    }
    
    for clause in &where_clauses {
        count_query.push_str(clause);
        list_query.push_str(clause);
    }
    list_query.push_str(" ORDER BY po.requested_at DESC, po.id DESC LIMIT ? OFFSET ?");
    
    let keyword_pattern = query.keyword.as_ref().map(|k| format!("%{}%", k));
    let sku_name_pattern = query.sku_name.as_ref().map(|k| format!("%{}%", k));
    
    // 绑定参数 - count查询
    let mut count_q = sqlx::query_as::<_, (i64,)>(&count_query);
    if let Some(ref status) = query.status {
        count_q = count_q.bind(status);
    }
    if let Some(pt) = query.purchase_type {
        count_q = count_q.bind(pt);
    }
    if let Some(ref sku_code) = query.sku_code {
        count_q = count_q.bind(sku_code);
    }
    if let Some(ref pattern) = sku_name_pattern {
        count_q = count_q.bind(pattern);
    }
    if let Some(ref requested_by) = query.requested_by {
        count_q = count_q.bind(requested_by);
    }
    if let Some(ref executed_by) = query.executed_by {
        count_q = count_q.bind(executed_by);
    }
    if let Some(ref start_date) = query.start_date {
        count_q = count_q.bind(start_date);
    }
    if let Some(ref end_date) = query.end_date {
        count_q = count_q.bind(end_date);
    }
    if let Some(ref pattern) = keyword_pattern {
        count_q = count_q.bind(pattern).bind(pattern).bind(pattern).bind(pattern).bind(pattern).bind(pattern).bind(pattern);
    }
    if let Some(lock_status) = query.lock_status {
        count_q = count_q.bind(lock_status);
    }
    
    let total = match count_q.fetch_one(&state.pool).await {
        Ok((count,)) => count,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("查询失败: {}", e)
        }))
    };
    
    // 绑定参数 - list查询
    let mut list_q = sqlx::query_as::<_, PurchaseOrder>(&list_query);
    if let Some(ref status) = query.status {
        list_q = list_q.bind(status);
    }
    if let Some(pt) = query.purchase_type {
        list_q = list_q.bind(pt);
    }
    if let Some(ref sku_code) = query.sku_code {
        list_q = list_q.bind(sku_code);
    }
    if let Some(ref pattern) = sku_name_pattern {
        list_q = list_q.bind(pattern);
    }
    if let Some(ref requested_by) = query.requested_by {
        list_q = list_q.bind(requested_by);
    }
    if let Some(ref executed_by) = query.executed_by {
        list_q = list_q.bind(executed_by);
    }
    if let Some(ref start_date) = query.start_date {
        list_q = list_q.bind(start_date);
    }
    if let Some(ref end_date) = query.end_date {
        list_q = list_q.bind(end_date);
    }
    if let Some(ref pattern) = keyword_pattern {
        list_q = list_q.bind(pattern).bind(pattern).bind(pattern).bind(pattern).bind(pattern).bind(pattern).bind(pattern);
    }
    if let Some(lock_status) = query.lock_status {
        list_q = list_q.bind(lock_status);
    }
    list_q = list_q.bind(page_size).bind(offset);
    
    let items = match list_q.fetch_all(&state.pool).await {
        Ok(v) => v,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("查询失败: {}", e)
        }))
    };
    
    let total_pages = ((total as f64) / (page_size as f64)).ceil() as u32;
    
    HttpResponse::Ok().json(PurchaseOrderListResponse {
        items,
        total,
        page,
        page_size,
        total_pages,
    })
}

/// 根据ID获取采购申请详情
#[get("/api/purchase-orders/{id}")]
pub async fn get_purchase_order(
    state: web::Data<AppState>, 
    path: web::Path<i64>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：普通员工不能查看采购订单
    use crate::handlers::{check_is_employee, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工禁止查看采购订单
    if is_employee && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无权限查看采购订单"
        }));
    }
    
    let id = path.into_inner();
    let item: Option<PurchaseOrder> = sqlx::query_as(
        "SELECT * FROM purchase_orders WHERE id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    match item {
        Some(po) => HttpResponse::Ok().json(po),
        None => HttpResponse::NotFound().json(serde_json::json!({
            "message": "采购申请不存在"
        }))
    }
}

/// 根据采购单号获取采购申请详情
#[get("/api/purchase-orders/code/{po_code}")]
pub async fn get_purchase_order_by_code(
    state: web::Data<AppState>, 
    path: web::Path<String>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：普通员工不能查看采购订单
    use crate::handlers::{check_is_employee, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工禁止查看采购订单
    if is_employee && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无权限查看采购订单"
        }));
    }
    
    let po_code = path.into_inner();
    let item: Option<PurchaseOrder> = sqlx::query_as(
        "SELECT * FROM purchase_orders WHERE po_code = ?"
    )
    .bind(&po_code)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    match item {
        Some(po) => HttpResponse::Ok().json(po),
        None => HttpResponse::NotFound().json(serde_json::json!({
            "message": format!("采购单号 {} 不存在", po_code)
        }))
    }
}

/// 更新采购申请
#[put("/api/purchase-orders/{id}")]
pub async fn update_purchase_order(
    state: web::Data<AppState>, 
    path: web::Path<i64>, 
    req: web::Json<UpdatePurchaseOrderReq>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：只有采购员或管理员可以修改采购订单
    use crate::handlers::{check_is_purchaser, check_is_admin};
    
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "只有采购员或管理员可以修改采购订单"
        }));
    }
    
    let id = path.into_inner();
    
    // 检查采购申请是否存在并获取锁定状态
    let po: Option<(i64, String, i8)> = sqlx::query_as(
        "SELECT id, po_code, lock_status FROM purchase_orders WHERE id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    let Some((_, po_code, lock_status)) = po else {
        return HttpResponse::NotFound().json(serde_json::json!({
            "message": "采购申请不存在"
        }));
    };
    
    // 检查锁定状态
    if lock_status == 2 {
        return HttpResponse::Forbidden()
            .json(serde_json::json!({
                "message": format!("采购单 [{}] 已锁定2级，禁止更改操作", po_code),
                "lock_status": 2,
                "lock_description": "锁定2级(禁止更改删除)"
            }));
    }
    
    // 参数校验
    if let Some(ref status) = req.status {
        let valid_statuses = ["待审批", "正在采购", "已采购", "运输中", "已入库"];
        if !valid_statuses.contains(&status.as_str()) {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": format!("无效的采购状态，必须是以下之一: {}", valid_statuses.join(", "))
            }));
        }
    }
    
    // 校验采购类型
    if let Some(pt) = req.purchase_type {
        if PurchaseType::from_i8(pt).is_none() {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": "无效的采购类型，0=普通采购, 1=淘宝采购, 2=1688采购"
            }));
        }
    }
    
    if let Some(qty) = req.quantity {
        if qty <= 0 {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": "采购数量必须大于0"
            }));
        }
    }
    if let Some(price) = req.unit_price {
        if price <= Decimal::ZERO {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": "单价必须大于0"
            }));
        }
    }
    
    // 解析 purchase_at 时间
    let purchase_at_datetime = if let Some(ref dt_str) = req.purchase_at {
        match chrono::NaiveDateTime::parse_from_str(dt_str, "%Y-%m-%d %H:%M:%S") {
            Ok(ndt) => Some(DateTime::<Utc>::from_naive_utc_and_offset(ndt, Utc)),
            Err(_) => {
                return HttpResponse::BadRequest().json(serde_json::json!({
                    "message": "采购时间格式错误，应为: YYYY-MM-DD HH:MM:SS"
                }));
            }
        }
    } else {
        None
    };
    
    // 构建更新SQL，增加 purchase_type 字段
    let res = sqlx::query(
        "UPDATE purchase_orders SET 
            status = COALESCE(?, status),
            purchase_type = COALESCE(?, purchase_type),  
            quantity = COALESCE(?, quantity),
            unit_price = COALESCE(?, unit_price),
            executed_by = COALESCE(?, executed_by),
            purchase_at = COALESCE(?, purchase_at),
            remarks = COALESCE(?, remarks)
         WHERE id = ?"
    )
    .bind(&req.status)
    .bind(req.purchase_type)
    .bind(req.quantity)
    .bind(req.unit_price)
    .bind(&req.executed_by)
    .bind(purchase_at_datetime)
    .bind(&req.remarks)
    .bind(id)
    .execute(&state.pool)
    .await;
    
    match res {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "id": id,
            "message": "采购申请更新成功"
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("更新失败: {}", e)
        }))
    }
}

/// 删除采购申请
#[delete("/api/purchase-orders/{id}")]
pub async fn delete_purchase_order(
    state: web::Data<AppState>, 
    path: web::Path<i64>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：只有采购员或管理员可以删除采购订单
    use crate::handlers::{check_is_purchaser, check_is_admin};
    
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "只有采购员或管理员可以删除采购订单"
        }));
    }
    
    let id = path.into_inner();
    
    let po: Option<PurchaseOrder> = sqlx::query_as(
        "SELECT * FROM purchase_orders WHERE id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    let Some(po_data) = po else {
        return HttpResponse::NotFound().json(serde_json::json!({
            "message": "采购申请不存在"
        }));
    };
    
    if po_data.lock_status as i8 >= 1 {
        let description = match po_data.lock_status as i8 {
            1 => "锁定1级(禁止删除)",
            2 => "锁定2级(禁止更改删除)",
            _ => "锁定状态"
        };
        
        let message = if po_data.status == "已入库" {
            format!("采购单 [{}] 已入库并被锁定，禁止删除操作", po_data.po_code)
        } else {
            format!("采购单 [{}] 已{}，禁止删除操作", po_data.po_code, description)
        };
        
        return HttpResponse::Forbidden()
            .json(serde_json::json!({
                "message": message,
                "po_code": po_data.po_code,
                "status": po_data.status,
                "lock_status": po_data.lock_status,
                "lock_description": description
            }));
    }
    
    let res = sqlx::query("DELETE FROM purchase_orders WHERE id = ?")
        .bind(id)
        .execute(&state.pool)
        .await;
    
    match res {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "message": "采购申请删除成功",
            "deleted": po_data
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("删除失败: {}", e)
        }))
    }
}

/// 批量更新采购状态
#[put("/api/purchase-orders/batch/status")]
pub async fn batch_update_status(
    state: web::Data<AppState>,
    req: web::Json<serde_json::Value>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：采购员、库管或管理员可以更新状态
    use crate::handlers::{check_is_purchaser, check_is_stock_keeper, check_is_admin};
    
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_stock_keeper = check_is_stock_keeper(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 采购员或库管或管理员可以更新状态
    if !is_purchaser && !is_stock_keeper && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "无权限批量更新采购状态"
        }));
    }
    
    let ids = match req.get("ids").and_then(|v| v.as_array()) {
        Some(arr) => arr,
        None => return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "缺少ids字段或格式错误"
        }))
    };
    
    let status = match req.get("status").and_then(|v| v.as_str()) {
        Some(s) => s,
        None => return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "缺少status字段"
        }))
    };
    
    let valid_statuses = ["待审批", "正在采购", "已采购", "运输中", "已入库"];
    if !valid_statuses.contains(&status) {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": format!("无效的采购状态，必须是以下之一: {}", valid_statuses.join(", "))
        }));
    }
    
    if ids.is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "ids不能为空"
        }));
    }
    
    let id_list: Vec<i64> = ids.iter()
        .filter_map(|v| v.as_i64())
        .collect();
    
    if id_list.is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "没有有效的ID"
        }));
    }
    
    let placeholders = id_list.iter().map(|_| "?").collect::<Vec<_>>().join(",");
    let sql = format!("UPDATE purchase_orders SET status = ? WHERE id IN ({})", placeholders);
    
    let mut query = sqlx::query(&sql).bind(status);
    for id in &id_list {
        query = query.bind(id);
    }
    
    match query.execute(&state.pool).await {
        Ok(result) => HttpResponse::Ok().json(serde_json::json!({
            "message": "批量更新成功",
            "updated_count": result.rows_affected()
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("批量更新失败: {}", e)
        }))
    }
}

/// 获取采购统计信息
#[get("/api/purchase-orders/stats")]
pub async fn get_purchase_stats(
    state: web::Data<AppState>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：普通员工不能查看统计
    use crate::handlers::{check_is_employee, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工禁止查看采购统计
    if is_employee && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无权限查看采购统计"
        }));
    }
    
    // 查询各状态数量及采购类型分布
    let stats_result = sqlx::query_as::<_, (i64, i64, i64, i64, i64, i64, i64, i64, i64)>(
        "SELECT 
            COUNT(*) as total,
            CAST(COALESCE(SUM(CASE WHEN status = '待审批' THEN 1 ELSE 0 END), 0) AS SIGNED) as pending,
            CAST(COALESCE(SUM(CASE WHEN status = '正在采购' THEN 1 ELSE 0 END), 0) AS SIGNED) as in_progress,
            CAST(COALESCE(SUM(CASE WHEN status = '已采购' THEN 1 ELSE 0 END), 0) AS SIGNED) as purchased,
            CAST(COALESCE(SUM(CASE WHEN status = '运输中' THEN 1 ELSE 0 END), 0) AS SIGNED) as in_transit,
            CAST(COALESCE(SUM(CASE WHEN status = '已入库' THEN 1 ELSE 0 END), 0) AS SIGNED) as received,
            CAST(COALESCE(SUM(CASE WHEN purchase_type = 0 THEN 1 ELSE 0 END), 0) AS SIGNED) as normal_count,
            CAST(COALESCE(SUM(CASE WHEN purchase_type = 1 THEN 1 ELSE 0 END), 0) AS SIGNED) as taobao_count,
            CAST(COALESCE(SUM(CASE WHEN purchase_type = 2 THEN 1 ELSE 0 END), 0) AS SIGNED) as alibaba_count
         FROM purchase_orders"
    )
    .fetch_optional(&state.pool)
    .await;
    
    let stats = match stats_result {
        Ok(s) => s,
        Err(e) => {
            eprintln!("Stats query error: {}", e);
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "message": format!("统计查询失败: {}", e)
            }));
        }
    };
    
    // 查询总金额
    let total_amount: Option<(Decimal,)> = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity * COALESCE(unit_price, 0)), 0) as total_amount
         FROM purchase_orders"
    )
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    let (
        total, pending, in_progress, purchased, in_transit, received,
        normal_count, taobao_count, alibaba_count
    ) = stats.unwrap_or((0, 0, 0, 0, 0, 0, 0, 0, 0));
    
    let amount = total_amount.map(|(a,)| a).unwrap_or(Decimal::ZERO);
    
    HttpResponse::Ok().json(PurchaseOrderStats {
        total_orders: total,
        pending_count: pending,
        in_progress_count: in_progress,
        purchased_count: purchased,
        in_transit_count: in_transit,
        received_count: received,
        total_amount: amount,
        normal_count,
        taobao_count,
        alibaba_count,
    })
}

/// 根据SKU编号获取相关采购记录
#[get("/api/purchase-orders/by-sku/{sku_code}")]
pub async fn get_orders_by_sku(
    state: web::Data<AppState>,
    path: web::Path<String>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：普通员工不能查看采购订单
    use crate::handlers::{check_is_employee, check_is_purchaser, check_is_admin};
    
    let is_employee = check_is_employee(&state, &http_req).await.unwrap_or(false);
    let is_purchaser = check_is_purchaser(&state, &http_req).await.unwrap_or(false);
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    // 普通员工禁止查看采购订单
    if is_employee && !is_purchaser && !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "普通员工无权限查看采购订单"
        }));
    }
    
    let sku_code = path.into_inner();
    
    let orders: Result<Vec<PurchaseOrder>, _> = sqlx::query_as(
        "SELECT * FROM purchase_orders WHERE sku_code = ? ORDER BY requested_at DESC"
    )
    .bind(&sku_code)
    .fetch_all(&state.pool)
    .await;
    
    match orders {
        Ok(items) => HttpResponse::Ok().json(serde_json::json!({
            "sku_code": sku_code,
            "orders": items,
            "total": items.len()
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": format!("查询失败: {}", e)
        }))
    }
}

/// 更新采购单锁定状态
#[put("/api/purchase-orders/{id}/lock-status")]
pub async fn update_po_lock_status(
    state: web::Data<AppState>,
    path: web::Path<i64>,
    req: web::Json<UpdateLockStatusReq>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    // 【新增】权限检查：只有管理员可以修改锁定状态
    use crate::handlers::check_is_admin;
    
    let is_admin = check_is_admin(&state, &http_req).await.unwrap_or(false);
    
    if !is_admin {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": "只有管理员可以修改采购单锁定状态"
        }));
    }
    
    let id = path.into_inner();
    
    if ![0, 1, 2].contains(&req.lock_status) {
        return HttpResponse::BadRequest()
            .json(serde_json::json!({
                "message": "无效的锁定状态，只允许 0(未锁定)/1(锁定1级)/2(锁定2级)",
                "allowed_values": [0, 1, 2]
            }));
    }
    
    let exists: Option<(i64, String, i8)> = sqlx::query_as(
        "SELECT id, po_code, lock_status FROM purchase_orders WHERE id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);
    
    let Some((_, po_code, old_status)) = exists else {
        return HttpResponse::NotFound()
            .json(serde_json::json!({"message": "采购单不存在"}));
    };
    
    if old_status == req.lock_status {
        return HttpResponse::Ok()
            .json(serde_json::json!({
                "message": "锁定状态未变化",
                "id": id,
                "po_code": po_code,
                "lock_status": old_status
            }));
    }
    
    let res = sqlx::query(
        "UPDATE purchase_orders SET lock_status = ? WHERE id = ?"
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
                "po_code": po_code,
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