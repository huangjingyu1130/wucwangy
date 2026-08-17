// use actix_web::{get, post, put, delete, web, HttpResponse, Responder, HttpRequest};
use actix_web::{get, post, put, delete, web, HttpResponse, Responder};
use sqlx::Pool;
use sqlx::MySql;
use rust_decimal::Decimal;
use crate::db::AppState;
use crate::models::{
    SkuCatalog, CreateSkuReq, UpdateSkuReq, QuerySkuParams, SkuListResponse,
    SkuUpdateLockStatusReq, sku_catalog::Zone
};
use log::{info, error};


async fn generate_sku_code(
    pool: &Pool<MySql>,
    category_id: i64,
    params: Option<&serde_json::Value>,      // 所有参数（用于存储展示）
    sku_params: Option<&serde_json::Value>, // 仅用于SKU编码的参数（可选）
    _name: &str,
    _vendor: &str,
    _unit_price: Decimal,
) -> Result<String, sqlx::Error> {
    // 1. 取分类的 full_symbol
    let (full_symbol,): (String,) = sqlx::query_as(
        "SELECT COALESCE(full_symbol, symbol_code) FROM categories WHERE id = ?"
    )
    .bind(category_id)
    .fetch_one(pool)
    .await?;

    // 2. 构建基础参数部分（优先使用 sku_params，如果没有则使用 params）
    let params_for_sku = sku_params.or(params);
    
    let base_params = if let Some(p) = params_for_sku {
        if let Some(obj) = p.as_object() {
            let param_values: Vec<String> = obj.values()
                .filter_map(|v| v.as_str())
                .map(|s| s.to_uppercase())
                .collect();
            
            if !param_values.is_empty() {
                Some(param_values.join("-"))
            } else {
                None
            }
        } else {
            None
        }
    } else {
        None
    };

    // 3. 搜索现有SKU（代码保持不变）
    let search_pattern = format!("{}-(", full_symbol);
    
    let all_matches: Vec<String> = sqlx::query_as(
        "SELECT sku_code FROM sku_catalog WHERE sku_code LIKE ? ORDER BY sku_code DESC"
    )
    .bind(format!("{}%", search_pattern))
    .fetch_all(pool)
    .await?
    .into_iter()
    .map(|(code,)| code)
    .collect();
    
    info!("Found {} existing SKU with prefix {}", all_matches.len(), search_pattern);

    // 找到最大的后缀数字
    let mut max_seq: u32 = 0;
    
    for code in &all_matches {
        if let Some(start) = code.find('(') {
            if let Some(end) = code.rfind(')') {
                let inner = &code[start + 1..end];
                
                if let Some(ref prefix) = base_params {
                    let prefix_with_dash = format!("{}-", prefix);
                    if !inner.starts_with(&prefix_with_dash) {
                        continue;
                    }
                    
                    if let Some(last_dash) = inner.rfind('-') {
                        let seq_str = &inner[last_dash + 1..];
                        if let Ok(num) = seq_str.parse::<u32>() {
                            if num > max_seq {
                                max_seq = num;
                            }
                        }
                    }
                } else {
                    if let Ok(num) = inner.parse::<u32>() {
                        if num > max_seq {
                            max_seq = num;
                        }
                    }
                }
            }
        }
    }

    // 4. 生成最终SKU编号
    let seq_str = format!("{:04}", max_seq + 1);
    let result = if let Some(ref params_str) = base_params {
        format!("{}-({}-{})", full_symbol, params_str, seq_str)
    } else {
        format!("{}-({})", full_symbol, seq_str)
    };
    
    info!("Generated SKU: {}", result);
    Ok(result)
}

#[get("/api/sku/health")]
pub async fn sku_health() -> impl Responder {
    HttpResponse::Ok().body("sku service ok")
}

#[post("/api/sku-catalog")]
pub async fn create_sku(
    state: web::Data<AppState>,
    req: web::Json<CreateSkuReq>,
    // http_req: actix_web::HttpRequest,
) -> impl Responder {
    // // 权限检查：需要 "sku:create" 权限
    // use crate::handlers::check_permission_for_request;
    // match check_permission_for_request(&state, &http_req, "sku:create").await {
    //     Ok(true) => {},
    //     Ok(false) => return HttpResponse::Forbidden().json(serde_json::json!({"message": "没有创建SKU权限"})),
    //     Err(e) => return HttpResponse::Unauthorized().json(serde_json::json!({"message": e.to_string()})),
    // }

    // 参数校验
    info!("Creating SKU - name: {}, is_gift: {}, unit_price: {}", req.name, req.is_gift, req.unit_price);

    if req.name.trim().is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({"message": "物品名称不能为空"}));
    }
    if req.vendor.trim().is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({"message": "厂商不能为空"}));
    }
    // 赠品允许单价为0，非赠品必须大于0
    if !req.is_gift && req.unit_price <= Decimal::ZERO {
        info!("Validation failed: is_gift={}, unit_price={}", req.is_gift, req.unit_price);
        return HttpResponse::BadRequest().json(serde_json::json!({"message": "单价必须大于0"}));
    }
    if req.category_id.is_none() {
        return HttpResponse::BadRequest().json(serde_json::json!({"message": "分类不能为空"}));
    }

    // 如果指定了分类，检查分类是否存在
    if let Some(cid) = req.category_id {
        let cat_exists: Option<(i64,)> =
            sqlx::query_as("SELECT id FROM categories WHERE id = ?")
                .bind(cid)
                .fetch_optional(&state.pool)
                .await
                .unwrap_or(None);

        if cat_exists.is_none() {
            return HttpResponse::BadRequest()
                .json(serde_json::json!({"message": "指定的分类不存在"}));
        }
    }

    // 生成 SKU 编号
    let base_sku_code = match generate_sku_code(
        &state.pool, 
        req.category_id.unwrap(), 
        req.params.as_ref(),
        req.sku_params.as_ref(), 
        &req.name,
        &req.vendor,
        req.unit_price
    ).await {
        Ok(code) => code,
        Err(e) => return HttpResponse::InternalServerError()
            .json(serde_json::json!({"message": format!("生成SKU编号失败: {}", e)})),
    };

    // 序列化 JSON 字段
    let purchase_channels_json = req.purchase_channels.as_ref().map(|v| serde_json::to_string(v).unwrap());
    let params_json            = req.params.as_ref().map(|v| serde_json::to_string(v).unwrap());
    let sku_params_json       = req.sku_params.as_ref().map(|v| serde_json::to_string(v).unwrap());

    // 尝试插入数据库，如果唯一键冲突则重试
    let mut sku_code = base_sku_code.clone();
    let mut max_retries = 100;
    let mut last_error = None;
    
    info!("Attempting to create SKU, base: {}", sku_code);
    
    for retry in 0..max_retries {
        info!("Insert attempt {}, SKU: {}", retry + 1, sku_code);
        let res = sqlx::query(
            "INSERT INTO sku_catalog(
                sku_code, name, vendor, unit_price, is_gift,
                purchase_channels, params, sku_params, spec, category_id,
                vendor_item_code, notes,
                warehouse_zone, quarantine_reason
            ) VALUES (?, ?, ?, ?, ?,   ?, ?, ?, ?, ?,   ?, ?,   ?, ?)"
        )
        .bind(&sku_code)
        .bind(&req.name)
        .bind(&req.vendor)
        .bind(req.unit_price)
        .bind(req.is_gift)
        .bind(&purchase_channels_json)
        .bind(&params_json)
        .bind(&sku_params_json)
        .bind(&req.spec)
        .bind(&req.category_id)
        .bind(&req.vendor_item_code)
        .bind(&req.notes)
        .bind(req.warehouse_zone.unwrap_or(Zone::Normal) as u8)
        .bind(&req.quarantine_reason)
        .execute(&state.pool)
        .await;

        match res {
            Ok(r) => {
                return HttpResponse::Created().json(serde_json::json!({
                    "id": r.last_insert_id(),
                    "sku_code": sku_code
                }));
            }
            Err(e) => {
                let error_str = e.to_string();
                info!("Duplicate entry error: {}", error_str);
                if error_str.contains("Duplicate entry") || error_str.contains("1062") {
                    // 唯一键冲突，增加后缀重试
                    let retry_num = retry + 1;
                    sku_code = format!("{}-{:04}", base_sku_code, retry_num);
                    info!("Retrying with SKU: {}", sku_code);
                    last_error = Some(e);
                    continue;
                }
                return HttpResponse::InternalServerError().json(serde_json::json!({"message": e.to_string()}));
            }
        }
    }

    // 达到最大重试次数
    let error_msg = last_error.map(|e| e.to_string()).unwrap_or_default();
    HttpResponse::InternalServerError().json(serde_json::json!({
        "message": format!("生成SKU编号失败: 达到最大重试次数, 最后错误: {}", error_msg)
    }))
}

#[get("/api/sku-catalog")]
pub async fn list_sku(
    state: web::Data<AppState>,
    query: web::Query<QuerySkuParams>,
) -> impl Responder {
    let page = if query.page == 0 { 1 } else { query.page };
    let page_size = if query.page_size == 0 { 20 } else { query.page_size };
    let offset = (page - 1) * page_size;

    // ---------- 组装 WHERE 条件 ----------
    let mut where_clauses: Vec<&str> = Vec::new();
    let mut count_query = "SELECT COUNT(*) FROM sku_catalog s LEFT JOIN categories c ON s.category_id = c.id WHERE 1=1".to_string();
    let mut list_query  = "SELECT s.* FROM sku_catalog s LEFT JOIN categories c ON s.category_id = c.id WHERE 1=1".to_string();

    if query.category_id.is_some() {
        where_clauses.push(" AND s.category_id = ?");
    }
    if query.vendor.is_some() {
        where_clauses.push(" AND s.vendor = ?");
    }
    if query.keyword.is_some() {
        where_clauses.push(" AND (s.name LIKE ? OR s.spec LIKE ? OR s.sku_code LIKE ? OR c.name LIKE ? OR s.vendor LIKE ?)");
    }
    if query.lock_status.is_some() {
        where_clauses.push(" AND s.lock_status = ?");
    }
    if query.zone.is_some() {
        where_clauses.push(" AND s.warehouse_zone = ?");
    }

    for clause in &where_clauses {
        count_query.push_str(clause);
        list_query.push_str(clause);
    }
    list_query.push_str(" ORDER BY id DESC LIMIT ? OFFSET ?");

    let keyword_pattern = query.keyword.as_ref().map(|k| format!("%{}%", k));

    // ---------- 先查总数 ----------
    let mut count_q = sqlx::query_as::<_, (i64,)>(&count_query);
    if let Some(cid) = query.category_id {
        count_q = count_q.bind(cid);
    }
    if let Some(ref vendor) = query.vendor {
        count_q = count_q.bind(vendor);
    }
    if let Some(ref pattern) = keyword_pattern {
        count_q = count_q.bind(pattern).bind(pattern).bind(pattern).bind(pattern).bind(pattern);
    }
    if let Some(lock_status) = query.lock_status {
        count_q = count_q.bind(lock_status);
    }
    if let Some(zone) = query.zone {
        count_q = count_q.bind(zone as u8);
    }

    let total = match count_q.fetch_one(&state.pool).await {
        Ok((c,)) => c,
        Err(e) => return HttpResponse::InternalServerError()
            .json(serde_json::json!({"message": e.to_string()})),
    };

    // ---------- 再查列表 ----------
    let mut list_q = sqlx::query_as::<_, SkuCatalog>(&list_query);
    if let Some(cid) = query.category_id {
        list_q = list_q.bind(cid);
    }
    if let Some(ref vendor) = query.vendor {
        list_q = list_q.bind(vendor);
    }
    if let Some(ref pattern) = keyword_pattern {
        list_q = list_q.bind(pattern).bind(pattern).bind(pattern).bind(pattern).bind(pattern);
    }
    if let Some(lock_status) = query.lock_status {
        list_q = list_q.bind(lock_status);
    }
    if let Some(zone) = query.zone {
        list_q = list_q.bind(zone as u8);
    }
    list_q = list_q.bind(page_size).bind(offset);

    let items = match list_q.fetch_all(&state.pool).await {
        Ok(v) => v,
        Err(e) => return HttpResponse::InternalServerError()
            .json(serde_json::json!({"message": e.to_string()})),
    };

    let total_pages = ((total as f64) / (page_size as f64)).ceil() as u32;

    HttpResponse::Ok().json(SkuListResponse {
        items,
        total,
        page,
        page_size,
        total_pages,
    })
}

// 以下处理器保持你原逻辑，不再变动
#[get("/api/sku-catalog/{id}")]
pub async fn get_sku(state: web::Data<AppState>, path: web::Path<i64>) -> impl Responder {
    let id = path.into_inner();
    let item: Option<SkuCatalog> = sqlx::query_as("SELECT * FROM sku_catalog WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);

    match item {
        Some(sku) => HttpResponse::Ok().json(sku),
        None => HttpResponse::NotFound().json(serde_json::json!({"message": "SKU不存在"}))
    }
}

#[get("/api/sku-catalog/code/{sku_code}")]
pub async fn get_sku_by_code(state: web::Data<AppState>, path: web::Path<String>) -> impl Responder {
    let sku_code = path.into_inner();
    let item: Option<SkuCatalog> = sqlx::query_as("SELECT * FROM sku_catalog WHERE sku_code = ?")
        .bind(&sku_code)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);

    match item {
        Some(sku) => HttpResponse::Ok().json(sku),
        None => HttpResponse::NotFound().json(serde_json::json!({"message": "SKU不存在"}))
    }
}

#[put("/api/sku-catalog/{id}")]
pub async fn update_sku(state: web::Data<AppState>, path: web::Path<i64>, req: web::Json<UpdateSkuReq>) -> impl Responder {
    let id = path.into_inner();

    // 检查SKU是否存在并获取锁定状态
    let sku: Option<(i64, String, i8)> = sqlx::query_as(
        "SELECT id, name, lock_status FROM sku_catalog WHERE id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);

    let Some((_, sku_name, lock_status)) = sku else {
        return HttpResponse::NotFound().json(serde_json::json!({"message": "SKU不存在"}));
    };

    // 锁定2级禁止更改
    if lock_status == 2 {
        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": format!("SKU [{}] 已锁定2级，禁止更改操作", sku_name),
            "lock_status": 2,
            "lock_description": "锁定2级(禁止更改删除)"
        }));
    }

    // 参数校验
    if let Some(ref name) = req.name {
        if name.trim().is_empty() {
            return HttpResponse::BadRequest().json(serde_json::json!({"message": "物品名称不能为空"}));
        }
    }
    if let Some(ref vendor) = req.vendor {
        if vendor.trim().is_empty() {
            return HttpResponse::BadRequest().json(serde_json::json!({"message": "厂商不能为空"}));
        }
    }
    if let Some(price) = req.unit_price {
        // 如果是赠品，允许单价为0；非赠品必须大于0
        // 从数据库查询当前是否为赠品
        let is_gift: bool = sqlx::query_scalar("SELECT COALESCE(is_gift, false) FROM sku_catalog WHERE id = ?")
            .bind(id)
            .fetch_one(&state.pool)
            .await
            .unwrap_or(false);
        
        if !is_gift && price <= Decimal::ZERO {
            return HttpResponse::BadRequest().json(serde_json::json!({"message": "单价必须大于0"}));
        }
    }

    // 如果更新了分类，检查分类是否存在，并获取新旧category_id
    let mut new_category_id: Option<i64> = None;
    if let Some(Some(cid)) = req.category_id {
        let cat_exists: Option<(i64,)> = sqlx::query_as("SELECT id FROM categories WHERE id = ?")
            .bind(cid)
            .fetch_optional(&state.pool)
            .await
            .unwrap_or(None);

        if cat_exists.is_none() {
            return HttpResponse::BadRequest().json(serde_json::json!({"message": "指定的分类不存在"}));
        }
        new_category_id = Some(cid);
    }

    // 获取当前SKU信息（用于判断是否需要重新生成sku_code）
    let current_sku: Option<(Option<i64>, Option<String>, String, String, Decimal)> = sqlx::query_as(
        "SELECT category_id, params, name, vendor, unit_price FROM sku_catalog WHERE id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);

    let (old_category_id, old_params, old_name, old_vendor, old_unit_price) = current_sku.unwrap_or((None, None, String::new(), String::new(), Decimal::ZERO));
    
    // 使用新值（如果提供）或默认值
    let current_name = req.name.as_ref().map(|s| s.as_str()).unwrap_or(&old_name);
    let current_vendor = req.vendor.as_ref().map(|s| s.as_str()).unwrap_or(&old_vendor);
    let current_unit_price = req.unit_price.unwrap_or(old_unit_price);

    // 只有当明确传递了新的category_id且与旧的不同时，才重新生成
    let category_changed = new_category_id.is_some() && new_category_id != old_category_id;
    
    // 检查是否有传递sku_params（有传递就重新生成，不管值是否变化）
    let sku_params_passed = req.sku_params.is_some();
    
    // 检查params变化
    let params_changed = if let Some(ref new_params) = req.params {
        let old_params_parsed: serde_json::Value = old_params
            .as_ref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or(serde_json::Value::Object(Default::default()));
        
        let new_params_json = serde_json::to_string(new_params).unwrap_or_default();
        let old_params_json = serde_json::to_string(&old_params_parsed).unwrap_or_default();
        
        new_params_json != old_params_json
    } else {
        false
    };

    let should_regenerate = category_changed || params_changed || sku_params_passed;

    info!("category_changed: {}, params_changed: {}, sku_params_passed: {}, new_category_id: {:?}", 
        category_changed, params_changed, sku_params_passed, new_category_id);

    // 当category或params或sku_params变化时，重新生成SKU编号
    let mut new_sku_code: Option<String> = None;
    if should_regenerate {
        // 获取新的category_id
        let target_category_id = new_category_id.unwrap_or(old_category_id.unwrap_or(0));
        
        // 获取当前用户的ID（用于生成编号）
        let current_sku_code: Option<String> = sqlx::query_scalar(
            "SELECT sku_code FROM sku_catalog WHERE id = ?"
        )
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);
        
        // 获取当前SKU的名称、厂商、价格用于生成新编号
        let current_sku: Option<(String, String, Decimal)> = sqlx::query_as(
            "SELECT name, vendor, unit_price FROM sku_catalog WHERE id = ?"
        )
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);
        
        let (name, vendor, unit_price) = current_sku.unwrap_or((String::new(), String::new(), Decimal::ZERO));
        
        // 获取新的category_id和params用于生成编号
        let target_category_id = new_category_id.unwrap_or(old_category_id.unwrap_or(0));
        
        // 调用generate_sku_code生成新编号
        match generate_sku_code(
            &state.pool,
            target_category_id,
            req.params.as_ref(),
            req.sku_params.as_ref(),
            &name,
            &vendor,
            unit_price
        ).await {
            Ok(code) => {
                new_sku_code = Some(code);
                info!("SKU编号重新生成: {:?} -> {:?}", current_sku_code, new_sku_code);
            },
            Err(e) => {
                info!("生成SKU编号失败: {}", e);
            }
        }
    }

    // 序列化 JSON 字段
    let purchase_channels_json = req.purchase_channels.as_ref().map(|v| serde_json::to_string(v).unwrap());
    let params_json            = req.params.as_ref().map(|v| serde_json::to_string(v).unwrap());
    let sku_params_json       = req.sku_params.as_ref().map(|v| serde_json::to_string(v).unwrap());

    let res = sqlx::query(
        "UPDATE sku_catalog SET 
            name = COALESCE(?, name),
            vendor = COALESCE(?, vendor),
            unit_price = COALESCE(?, unit_price),
            purchase_channels = COALESCE(?, purchase_channels),
            params = COALESCE(?, params),
            sku_params = COALESCE(?, sku_params),
            spec = COALESCE(?, spec),
            category_id = CASE WHEN ? THEN ? ELSE category_id END,
            vendor_item_code = COALESCE(?, vendor_item_code),
            notes = COALESCE(?, notes),
            warehouse_zone = COALESCE(?, warehouse_zone), 
            quarantine_reason = COALESCE(?, quarantine_reason),
            sku_code = COALESCE(?, sku_code)
         WHERE id = ?"
    )
    .bind(&req.name)
    .bind(&req.vendor)
    .bind(req.unit_price)
    .bind(purchase_channels_json)
    .bind(params_json)
    .bind(sku_params_json)
    .bind(&req.spec)
    .bind(req.category_id.is_some())
    .bind(req.category_id.unwrap_or(None))
    .bind(&req.vendor_item_code)
    .bind(&req.notes)
    .bind(req.warehouse_zone.map(|z| z as u8))  // ← 添加warehouse_zone绑定
    .bind(&req.quarantine_reason)
    .bind(&new_sku_code)
    .bind(id)
    .execute(&state.pool)
    .await;

    // 获取更新后的sku_code
    let sku_code_regenerated = new_sku_code.is_some();
    let final_sku_code: String = if sku_code_regenerated {
        new_sku_code.unwrap()
    } else {
        sqlx::query_scalar("SELECT sku_code FROM sku_catalog WHERE id = ?")
            .bind(id)
            .fetch_one(&state.pool)
            .await
            .unwrap_or_default()
    };

    let message = if sku_code_regenerated { "更新成功，SKU编号已重新生成" } else { "更新成功" };

    match res {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "id": id, 
            "sku_code": final_sku_code, 
            "message": message
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({"message": e.to_string()}))
    }
}

#[delete("/api/sku-catalog/{id}")]
pub async fn delete_sku(state: web::Data<AppState>, path: web::Path<i64>) -> impl Responder {
    let id = path.into_inner();

    let sku: Option<SkuCatalog> = sqlx::query_as("SELECT * FROM sku_catalog WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or(None);

    let Some(sku_data) = sku else {
        return HttpResponse::NotFound().json(serde_json::json!({"message": "SKU不存在"}));
    };

    if sku_data.lock_status as i8 >= 1 {
        let description = match sku_data.lock_status as i8 {
            1 => "锁定1级(禁止删除)",
            2 => "锁定2级(禁止更改删除)",
            _ => "锁定状态"
        };

        return HttpResponse::Forbidden().json(serde_json::json!({
            "message": format!("SKU [{}] 已{}，禁止删除操作", sku_data.name, description),
            "sku_code": sku_data.sku_code,
            "lock_status": sku_data.lock_status,
            "lock_description": description
        }));
    }

    let res = sqlx::query("DELETE FROM sku_catalog WHERE id = ?")
        .bind(id)
        .execute(&state.pool)
        .await;

    match res {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "message": "删除成功",
            "deleted": sku_data
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({"message": e.to_string()}))
    }
}

#[get("/api/sku-catalog/vendors")]
pub async fn get_vendors(state: web::Data<AppState>) -> impl Responder {
    let vendors: Result<Vec<(String,)>, _> = sqlx::query_as(
        "SELECT DISTINCT vendor FROM sku_catalog WHERE vendor IS NOT NULL ORDER BY vendor"
    )
    .fetch_all(&state.pool)
    .await;

    match vendors {
        Ok(v) => {
            let vendor_list: Vec<String> = v.into_iter().map(|(name,)| name).collect();
            HttpResponse::Ok().json(serde_json::json!({"vendors": vendor_list}))
        },
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({"message": e.to_string()}))
    }
}

#[put("/api/sku-catalog/{id}/lock-status")]
pub async fn update_lock_status(
    state: web::Data<AppState>,
    path: web::Path<i64>,
    req: web::Json<SkuUpdateLockStatusReq>
) -> impl Responder {
    let id = path.into_inner();

    if ![0, 1, 2].contains(&req.lock_status) {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "无效的锁定状态，只允许 0(未锁定)/1(锁定1级)/2(锁定2级)",
            "allowed_values": [0, 1, 2]
        }));
    }

    let exists: Option<(i64, String, String, i8)> = sqlx::query_as(
        "SELECT id, sku_code, name, lock_status FROM sku_catalog WHERE id = ?"
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .unwrap_or(None);

    let Some((_, sku_code, name, old_status)) = exists else {
        return HttpResponse::NotFound().json(serde_json::json!({"message": "SKU不存在"}));
    };

    if old_status == req.lock_status {
        return HttpResponse::Ok().json(serde_json::json!({
            "message": "锁定状态未变化",
            "id": id,
            "sku_code": sku_code,
            "name": name,
            "lock_status": old_status
        }));
    }

    let res = sqlx::query("UPDATE sku_catalog SET lock_status = ? WHERE id = ?")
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
                "sku_code": sku_code,
                "name": name,
                "old_status": old_status,
                "old_description": old_desc,
                "new_status": req.lock_status,
                "new_description": new_desc,
                "reason": req.reason
            }))
        },
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({"message": e.to_string()}))
    }
}

/// 检查SKU是否有关联的采购单或入库记录
#[get("/api/sku-catalog/{id}/usage-check")]
pub async fn check_sku_usage(
    state: web::Data<AppState>,
    path: web::Path<i64>,
) -> impl Responder {
    let sku_id = path.into_inner();
    
    // 先获取SKU的sku_code
    let sku_code_result: Result<(String,), _> = sqlx::query_as(
        "SELECT sku_code FROM sku_catalog WHERE id = ?"
    )
    .bind(sku_id)
    .fetch_one(&state.pool)
    .await;
    
    let sku_code = match sku_code_result {
        Ok(code) => code.0,
        Err(_) => {
            return HttpResponse::NotFound().json(serde_json::json!({
                "message": "SKU不存在"
            }));
        }
    };
    
    // 检查采购单数量
    let purchase_count: Result<i64, _> = sqlx::query_scalar(
        "SELECT COUNT(*) FROM purchase_orders WHERE sku_code = ?"
    )
    .bind(&sku_code)
    .fetch_one(&state.pool)
    .await;
    
    // 检查入库记录数量
    let inventory_count: Result<i64, _> = sqlx::query_scalar(
        "SELECT COUNT(*) FROM inventory WHERE sku_code = ?"
    )
    .bind(&sku_code)
    .fetch_one(&state.pool)
    .await;
    
    let purchase_count = purchase_count.unwrap_or(0);
    let inventory_count = inventory_count.unwrap_or(0);
    let is_used = purchase_count > 0 || inventory_count > 0;
    
    HttpResponse::Ok().json(serde_json::json!({
        "sku_id": sku_id,
        "sku_code": sku_code,
        "purchase_count": purchase_count,
        "inventory_count": inventory_count,
        "is_used": is_used,
        "message": if is_used {
            format!("该SKU已有{}条采购单和{}条入库记录，无法修改参数", purchase_count, inventory_count)
        } else {
            "该SKU未被使用，可以修改".to_string()
        }
    }))
}