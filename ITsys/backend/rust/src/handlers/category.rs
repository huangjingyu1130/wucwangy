use actix_web::{get, post, put, delete, web, HttpResponse, Responder};
use sqlx::{MySql, Pool};

use crate::db::AppState;
use crate::models::{Category, CreateCategoryReq, UpdateCategoryReq, QueryChildren};

#[get("/api/cat/health")]
pub async fn health() -> impl Responder { 
    HttpResponse::Ok().body("ok") 
}

// 辅助函数：构建 full_symbol
// 一级(21)和二级(22)之间不用"-"，二级(22)和三级(30)之间用"-"
async fn build_full_symbol(pool: &Pool<MySql>, parent_id: Option<i64>, symbol_code: &str) -> Result<String, sqlx::Error> {
    if let Some(pid) = parent_id {
        let parent: Option<(String, u8)> = sqlx::query_as("SELECT full_symbol, level_code FROM categories WHERE id = ?")
            .bind(pid).fetch_optional(pool).await?;
        if let Some((ps, parent_level)) = parent { 
            let separator = if parent_level == 21 { "" } else { "-" };
            Ok(format!("{}{}{}", ps, separator, symbol_code)) 
        } else { 
            Ok(symbol_code.to_string()) 
        }
    } else { 
        Ok(symbol_code.to_string()) 
    }
}

// 递归更新所有子孙节点的 full_symbol
fn cascade_update_children<'a>(
    pool: &'a Pool<MySql>, 
    parent_id: i64, 
    parent_full_symbol: String,
    parent_level: u8,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), sqlx::Error>> + Send + 'a>> {
    Box::pin(async move {
        let children: Vec<(i64, String)> = sqlx::query_as("SELECT id, symbol_code FROM categories WHERE parent_id = ?")
            .bind(parent_id)
            .fetch_all(pool)
            .await?;
        
        let separator = if parent_level == 21 { "" } else { "-" };
        for (child_id, child_symbol) in children {
            let new_full = format!("{}{}{}", parent_full_symbol, separator, child_symbol);
            sqlx::query("UPDATE categories SET full_symbol = ? WHERE id = ?")
                .bind(&new_full)
                .bind(child_id)
                .execute(pool)
                .await?;
            cascade_update_children(pool, child_id, new_full, if parent_level == 21 { 22 } else { 30 }).await?;
        }
        Ok(())
    })
}

#[post("/api/categories")]
pub async fn create_category(state: web::Data<AppState>, req: web::Json<CreateCategoryReq>) -> impl Responder {
    // 校验 level_code 与 parent_id 的层级关系
    if let Some(pid) = req.parent_id {
        let parent_level: Option<(u8,)> = sqlx::query_as("SELECT level_code FROM categories WHERE id = ?")
            .bind(pid)
            .fetch_optional(&state.pool)
            .await
            .unwrap();
        
        let Some((p_level,)) = parent_level else {
            return HttpResponse::BadRequest().json(serde_json::json!({"message":"父类不存在"}));
        };
        
        let valid = match (p_level, req.level_code) {
            (21, 22) => true,  // 二级分类的父级必须是 21
            (22, 30) => true,  // 三级分类的父级必须是 22
            _ => false,
        };
        
        if !valid {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": format!("层级关系错误：父类level_code={}, 当前level_code={} 不匹配。允许的层级: 21→22→30", p_level, req.level_code)
            }));
        }
    } else {
        if req.level_code != 21 {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": "一级分类的 level_code 必须为 21（没有父级）"
            }));
        }
    }
    
    // 同父同 symbol 唯一校验
    let exists: Option<(i64,)> = sqlx::query_as(
        "SELECT id FROM categories WHERE symbol_code = ? AND ((parent_id IS NULL AND ? IS NULL) OR parent_id = ?)"
    )
    .bind(&req.symbol_code)
    .bind(req.parent_id)
    .bind(req.parent_id)
    .fetch_optional(&state.pool).await.unwrap_or(None);
    
    if exists.is_some() { 
        return HttpResponse::Conflict().json(serde_json::json!({"message":"重复的分类符号(同父)"})); 
    }
    
    let full_symbol = build_full_symbol(&state.pool, req.parent_id, &req.symbol_code).await.unwrap();
    let res = sqlx::query("INSERT INTO categories(name, level_code, symbol_code, parent_id, full_symbol) VALUES(?,?,?,?,?)")
        .bind(&req.name).bind(req.level_code).bind(&req.symbol_code).bind(req.parent_id).bind(&full_symbol)
        .execute(&state.pool).await;
    
    match res { 
        Ok(r) => HttpResponse::Created().json(serde_json::json!({"id": r.last_insert_id(), "full_symbol": full_symbol})), 
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({"message":e.to_string()})) 
    }
}

#[get("/api/categories")]
pub async fn list_categories(state: web::Data<AppState>, q: web::Query<QueryChildren>) -> impl Responder {
    let items = if let Some(pid) = q.parent_id {
        sqlx::query_as::<_, Category>("SELECT * FROM categories WHERE parent_id = ? ORDER BY id").bind(pid).fetch_all(&state.pool).await
    } else if let Some(level) = q.level_code {
        sqlx::query_as::<_, Category>("SELECT * FROM categories WHERE level_code = ? ORDER BY id").bind(level).fetch_all(&state.pool).await
    } else {
        sqlx::query_as::<_, Category>("SELECT * FROM categories ORDER BY id").fetch_all(&state.pool).await
    };
    
    match items { 
        Ok(v) => HttpResponse::Ok().json(v), 
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({"message":e.to_string()})) 
    }
}

#[get("/api/categories/{id}")]
pub async fn get_category(state: web::Data<AppState>, path: web::Path<i64>) -> impl Responder {
    let id = path.into_inner();
    let item: Option<Category> = sqlx::query_as("SELECT * FROM categories WHERE id = ?")
        .bind(id).fetch_optional(&state.pool).await.unwrap();
    
    match item { 
        Some(c) => HttpResponse::Ok().json(c), 
        None => HttpResponse::NotFound().finish() 
    }
}

#[get("/api/categories/{id}/breadcrumb")]
pub async fn breadcrumb(state: web::Data<AppState>, path: web::Path<i64>) -> impl Responder {
    let id = path.into_inner();
    let mut trail: Vec<(i64, String)> = Vec::new();
    let mut cur = Some(id);
    
    while let Some(cid) = cur {
        if let Some((pid, name)) = sqlx::query_as::<_, (Option<i64>, String)>("SELECT parent_id, name FROM categories WHERE id = ?")
            .bind(cid).fetch_optional(&state.pool).await.unwrap() {
            trail.push((cid, name));
            cur = pid;
        } else { break; }
    }
    
    trail.reverse();
    HttpResponse::Ok().json(serde_json::json!({
        "path": trail.iter().map(|(id,name)| serde_json::json!({"id":id, "name":name})).collect::<Vec<_>>()
    }))
}

#[put("/api/categories/{id}")]
pub async fn update_category(state: web::Data<AppState>, path: web::Path<i64>, req: web::Json<UpdateCategoryReq>) -> impl Responder {
    let id = path.into_inner();
    let current: Option<(Option<i64>, String, u8)> = sqlx::query_as("SELECT parent_id, symbol_code, level_code FROM categories WHERE id = ?")
        .bind(id).fetch_optional(&state.pool).await.unwrap();
    
    let Some((cur_parent, cur_symbol, cur_level)) = current else { 
        return HttpResponse::NotFound().finish(); 
    };
    
    let new_parent = req.parent_id.unwrap_or(cur_parent);
    let new_symbol = req.symbol_code.clone().unwrap_or(cur_symbol);
    let new_level = req.level_code.unwrap_or(cur_level);
    
    // 校验 level_code 与 parent_id 的层级关系
    if let Some(pid) = new_parent {
        let parent_level: Option<(u8,)> = sqlx::query_as("SELECT level_code FROM categories WHERE id = ?")
            .bind(pid)
            .fetch_optional(&state.pool)
            .await
            .unwrap();
        
        let Some((p_level,)) = parent_level else {
            return HttpResponse::BadRequest().json(serde_json::json!({"message":"父类不存在"}));
        };
        
        let valid = match (p_level, new_level) {
            (21, 22) => true,  // 二级分类的父级必须是 21
            (22, 30) => true,  // 三级分类的父级必须是 22
            _ => false,
        };
        
        if !valid {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": format!("层级关系错误：父类level_code={}, 当前level_code={} 不匹配。允许的层级: 21→22→30", p_level, new_level)
            }));
        }
    } else {
        if new_level != 21 {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": "一级分类的 level_code 必须为 21（没有父级）"
            }));
        }
    }
    
    let dup: Option<(i64,)> = sqlx::query_as(
        "SELECT id FROM categories WHERE id<>? AND symbol_code = ? AND ((parent_id IS NULL AND ? IS NULL) OR parent_id = ?)"
    )
    .bind(id).bind(&new_symbol).bind(new_parent).bind(new_parent)
    .fetch_optional(&state.pool).await.unwrap_or(None);
    
    if dup.is_some() { 
        return HttpResponse::Conflict().json(serde_json::json!({"message":"重复的分类符号(同父)"})); 
    }
    
    let new_full = build_full_symbol(&state.pool, new_parent, &new_symbol).await.unwrap();
    let res = sqlx::query("UPDATE categories SET name=COALESCE(?,name), level_code=?, symbol_code=?, parent_id=?, full_symbol=? WHERE id=?")
        .bind(req.name.clone()).bind(new_level).bind(&new_symbol).bind(new_parent).bind(&new_full).bind(id)
        .execute(&state.pool).await;
    
    // 级联更新所有子孙节点的 full_symbol
    if let Err(e) = cascade_update_children(&state.pool, id, new_full.clone(), new_level).await {
        return HttpResponse::InternalServerError().json(serde_json::json!({"message": format!("级联更新失败: {}", e)}));
    }
    
    match res { 
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({"id":id,"full_symbol":new_full})), 
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({"message":e.to_string()})) 
    }
}

#[delete("/api/categories/{id}")]
pub async fn delete_category(state: web::Data<AppState>, path: web::Path<i64>) -> impl Responder {
    let id = path.into_inner();
    
    // 先获取分类信息，用于返回
    let category: Option<Category> = sqlx::query_as("SELECT * FROM categories WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap();
    
    let Some(cat) = category else {
        return HttpResponse::NotFound().json(serde_json::json!({"message":"分类不存在"}));
    };
    
    // 检查是否有子类
    let cnt: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM categories WHERE parent_id = ?")
        .bind(id)
        .fetch_one(&state.pool)
        .await
        .unwrap();
    
    if cnt.0 > 0 { 
        return HttpResponse::BadRequest().json(serde_json::json!({"message":"存在子类，无法删除"})); 
    }
    
    // 执行删除
    let res = sqlx::query("DELETE FROM categories WHERE id = ?")
        .bind(id)
        .execute(&state.pool)
        .await;
    
    match res { 
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "message": "删除成功",
            "deleted": cat
        })), 
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({"message":e.to_string()})) 
    }
}

