use crate::config::FeishuConfig;
use crate::db::AppState;
use crate::models::auth::*;
use actix_web::{get, post, put, delete, web, HttpRequest, HttpResponse, Responder};
use chrono::Utc;
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use rand::Rng;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::Row;

const JWT_SECRET: &[u8] = b"your-secret-key-change-in-production";
const JWT_EXPIRATION: i64 = 86400 * 7;

#[derive(Debug, Serialize, Deserialize)]
struct Claims {
    sub: String,
    user_id: i32,
    exp: i64,
    iat: i64,
}

fn generate_token(user_id: i32, username: &str) -> Result<String, String> {
    let now = Utc::now().timestamp();
    let claims = Claims {
        sub: username.to_string(),
        user_id,
        exp: now + JWT_EXPIRATION,
        iat: now,
    };
    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(JWT_SECRET),
    )
    .map_err(|e| e.to_string())
}

pub fn verify_token(token: &str) -> Result<Claims, String> {
    decode::<Claims>(
        token,
        &DecodingKey::from_secret(JWT_SECRET),
        &Validation::default(),
    )
    .map(|data| data.claims)
    .map_err(|e| e.to_string())
}

pub fn hash_password(password: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(password.as_bytes());
    hex::encode(hasher.finalize())
}

#[derive(Debug, Deserialize)]
pub struct LoginReq {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct RegisterReq {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct AdminCreateUserReq {
    pub username: String,
    pub password: String,
    pub role_ids: Vec<i32>,
}

#[derive(Debug, Deserialize)]
pub struct FeishuCallbackQuery {
    pub code: String,
    pub state: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FeishuTokenResponse {
    pub code: i32,
    pub msg: Option<String>,
    pub access_token: Option<String>,
    pub token_type: Option<String>,
    pub expires_in: Option<i64>,
    pub refresh_token: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FeishuUserResponse {
    pub code: i32,
    pub msg: Option<String>,
    pub data: Option<FeishuUserInfo>,
}

#[derive(Debug, Deserialize)]
struct FeishuUserInfo {
    pub name: String,
    #[serde(rename = "en_name")]
    pub english_name: Option<String>,
    #[serde(rename = "avatar_url")]
    pub avatar: Option<String>,
    #[serde(rename = "avatar_thumb")]
    pub avatar_thumb: Option<String>,
    #[serde(rename = "avatar_middle")]
    pub avatar_middle: Option<String>,
    #[serde(rename = "avatar_big")]
    pub avatar_big: Option<String>,
    #[serde(rename = "open_id")]
    pub open_id: Option<String>,
    #[serde(rename = "union_id")]
    pub union_id: Option<String>,
    pub email: Option<String>,
    #[serde(rename = "enterprise_email")]
    pub enterprise_email: Option<String>,
    #[serde(rename = "user_id")]
    pub user_id: Option<String>,
    pub mobile: Option<String>,
    #[serde(rename = "tenant_key")]
    pub tenant_key: Option<String>,
    #[serde(rename = "employee_no")]
    pub employee_no: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FeishuUserData {
    pub user_id: String,
    pub union_id: Option<String>,
    pub name: String,
    pub english_name: Option<String>,
    pub avatar: Option<FeishuAvatar>,
    pub email: Option<String>,
    pub mobile: Option<String>,
    pub department_ids: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct FeishuAvatar {
    pub avatar_origin: Option<String>,
    pub avatar_72: Option<String>,
    pub avatar_240: Option<String>,
    pub avatar_1024: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FeishuDepartmentResponse {
    pub code: i32,
    pub msg: String,
    pub data: Option<FeishuDepartmentData>,
}

#[derive(Debug, Deserialize)]
struct FeishuDepartmentData {
    pub department_ids: Option<Vec<String>>,
}

#[post("/api/auth/login")]
pub async fn login(
    state: web::Data<AppState>,
    req: web::Json<LoginReq>,
) -> impl Responder {
    println!("[AUTH] 收到登录请求: username={}", req.username);
    
    let hashed_password = hash_password(&req.password);

    let user_result: Result<Option<User>, sqlx::Error> = sqlx::query_as(
        "SELECT id, username, password, email, phone, real_name, avatar_url, 
         feishu_user_id, feishu_department_ids, status, created_at, updated_at, last_login_at
         FROM users WHERE username = ? AND password = ?"
    )
    .bind(&req.username)
    .bind(&hashed_password)
    .fetch_optional(&state.pool)
    .await;

    println!("[AUTH] 数据库查询结果: {:?}", user_result);

    match user_result {
        Ok(Some(user)) => {
            if user.status == 0 {
                return HttpResponse::Unauthorized().json(serde_json::json!({
                    "message": "该用户已被停用，请联系管理员"
                }));
            }
            
            let roles = get_user_role_codes(&state, user.id).await;
            let permissions = get_user_permissions(&state, user.id).await;

            let token = match generate_token(user.id, &user.username) {
                Ok(t) => t,
                Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "message": e })),
            };

            sqlx::query("UPDATE users SET last_login_at = NOW() WHERE id = ?")
                .bind(user.id)
                .execute(&state.pool)
                .await
                .ok();

            HttpResponse::Ok().json(LoginResponse {
                token,
                user: UserWithRoles {
                    id: user.id,
                    username: user.username,
                    email: user.email,
                    phone: user.phone,
                    real_name: user.real_name,
                    avatar_url: user.avatar_url,
                    feishu_user_id: user.feishu_user_id,
                    status: user.status,
                    roles,
                    permissions,
                },
            })
        }
        Ok(None) => HttpResponse::Unauthorized().json(serde_json::json!({
            "message": "用户名或密码错误"
        })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({
            "message": e.to_string()
        })),
    }
}

#[post("/api/auth/register")]
pub async fn register(
    state: web::Data<AppState>,
    req: web::Json<RegisterReq>,
) -> impl Responder {
    println!("[AUTH] 收到注册请求: username={}", req.username);

    if req.username.trim().is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "用户名不能为空"
        }));
    }

    if req.password.len() < 6 {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "密码至少需要6个字符"
        }));
    }

    let hashed_password = hash_password(&req.password);

    let existing: Result<Option<User>, sqlx::Error> = sqlx::query_as(
        "SELECT id, username, password, email, phone, real_name, avatar_url, 
         feishu_user_id, feishu_department_ids, status, created_at, updated_at, last_login_at
         FROM users WHERE username = ?"
    )
    .bind(&req.username)
    .fetch_optional(&state.pool)
    .await;

    match existing {
        Ok(Some(_)) => {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": "用户名已存在"
            }));
        }
        Err(e) => {
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "message": e.to_string()
            }));
        }
        _ => {}
    }

    let result = sqlx::query(
        "INSERT INTO users (username, password, status) VALUES (?, ?, 1)"
    )
    .bind(&req.username)
    .bind(&hashed_password)
    .execute(&state.pool)
    .await;

    match result {
        Ok(query_result) => {
            let user_id = query_result.last_insert_id();
            println!("[AUTH] 用户创建成功: id={}", user_id);

            let role_result = sqlx::query(
                "SELECT id FROM roles WHERE role_code = 'employee' LIMIT 1"
            )
            .fetch_optional(&state.pool)
            .await;

            if let Ok(Some(row)) = role_result {
                let role_id: i64 = row.get("id");
                sqlx::query(
                    "INSERT INTO user_roles (user_id, role_id, source) VALUES (?, ?, 'manual')"
                )
                .bind(user_id)
                .bind(role_id)
                .execute(&state.pool)
                .await
                .ok();
                println!("[AUTH] 已为用户分配 employee 角色");
            }

            HttpResponse::Ok().json(serde_json::json!({
                "message": "注册成功"
            }))
        }
        Err(e) => {
            println!("[AUTH] 注册失败: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "message": e.to_string()
            }))
        }
    }
}

#[post("/api/auth/admin/users")]
pub async fn admin_create_user(
    state: web::Data<AppState>,
    req: web::Json<AdminCreateUserReq>,
) -> impl Responder {
    println!("[AUTH] 管理员创建用户: username={}", req.username);

    if req.username.trim().is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "用户名不能为空"
        }));
    }

    if req.password.len() < 6 {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "密码至少需要6个字符"
        }));
    }

    let hashed_password = hash_password(&req.password);

    let existing: Result<Option<User>, sqlx::Error> = sqlx::query_as(
        "SELECT id, username, password, email, phone, real_name, avatar_url, 
         feishu_user_id, feishu_department_ids, status, created_at, updated_at, last_login_at
         FROM users WHERE username = ?"
    )
    .bind(&req.username)
    .fetch_optional(&state.pool)
    .await;

    match existing {
        Ok(Some(_)) => {
            return HttpResponse::BadRequest().json(serde_json::json!({
                "message": "用户名已存在"
            }));
        }
        Err(e) => {
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "message": e.to_string()
            }));
        }
        _ => {}
    }

    let result = sqlx::query(
        "INSERT INTO users (username, password, status) VALUES (?, ?, 1)"
    )
    .bind(&req.username)
    .bind(&hashed_password)
    .execute(&state.pool)
    .await;

    match result {
        Ok(query_result) => {
            let user_id = query_result.last_insert_id();
            println!("[AUTH] 管理员创建用户成功: id={}", user_id);

            for role_id in &req.role_ids {
                sqlx::query(
                    "INSERT INTO user_roles (user_id, role_id, source) VALUES (?, ?, 'manual')"
                )
                .bind(user_id)
                .bind(role_id)
                .execute(&state.pool)
                .await
                .ok();
            }

            HttpResponse::Ok().json(serde_json::json!({
                "message": "用户创建成功"
            }))
        }
        Err(e) => {
            println!("[AUTH] 创建用户失败: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "message": e.to_string()
            }))
        }
    }
}

#[get("/api/auth/feishu/login-url")]
pub async fn get_feishu_login_url(config: web::Data<FeishuConfig>) -> impl Responder {
    println!("[FEISHU] get_feishu_login_url 被调用");
    
    let app_id = &config.app_id;
    let redirect_uri = &config.redirect_uri;
    
    println!("[FEISHU] app_id={}, redirect_uri={}", app_id, redirect_uri);
    
    if app_id.is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "飞书应用未配置"
        }));
    }

    let state: String = rand::thread_rng().gen::<[u8; 16]>().iter()
        .map(|b| format!("{:02x}", b))
        .collect();
    
    let scope = "contact:user.base:readonly contact:user.employee_id:readonly contact:department.organize:readonly";
    let login_url = format!(
        "https://accounts.feishu.cn/open-apis/authen/v1/authorize?app_id={}&redirect_uri={}&state={}&response_type=code&scope={}",
        app_id,
        urlencoding::encode(redirect_uri),
        state,
        scope
    );

    HttpResponse::Ok().json(serde_json::json!({
        "url": login_url,
        "state": state
    }))
}

#[get("/api/auth/feishu/callback")]
pub async fn feishu_callback(
    state: web::Data<AppState>,
    config: web::Data<FeishuConfig>,
    query: web::Query<FeishuCallbackQuery>,
) -> impl Responder {
    println!("[FEISHU] callback received, code={}", query.code);
    let code = &query.code;
    
    let token_url = "https://open.feishu.cn/open-apis/authen/v2/oauth/token";
    let client = reqwest::Client::new();
    
    let token_resp = client
        .post(token_url)
        .header("Content-Type", "application/json; charset=utf-8")
        .json(&serde_json::json!({
            "grant_type": "authorization_code",
            "code": code,
            "client_id": config.app_id,
            "client_secret": config.app_secret,
            "redirect_uri": config.redirect_uri
        }))
        .send()
        .await;

    let token_resp_text = match token_resp {
        Ok(resp) => match resp.text().await {
            Ok(text) => text,
            Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() })),
        },
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() })),
    };
    println!("[FEISHU] token response: {}", token_resp_text);

    let token_data: FeishuTokenResponse = match serde_json::from_str(&token_resp_text) {
        Ok(data) => data,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() })),
    };

    if token_data.code != 0 {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": token_data.msg.as_deref().unwrap_or("未知错误")
        }));
    }

    let access_token = match token_data.access_token {
        Some(token) => token,
        None => return HttpResponse::BadRequest().json(serde_json::json!({ "message": "获取access_token失败" })),
    };

    let user_url = "https://open.feishu.cn/open-apis/authen/v1/user_info";
    let user_resp = client
        .get(user_url)
        .header("Authorization", format!("Bearer {}", access_token))
        .send()
        .await;

    let user_resp_text = match user_resp {
        Ok(resp) => resp,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() })),
    };

    let user_data: FeishuUserResponse = match user_resp_text.json().await {
        Ok(data) => data,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() })),
    };

    if user_data.code != 0 {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": user_data.msg.as_deref().unwrap_or("未知错误")
        }));
    }

    let feishu_user = match user_data.data {
        Some(d) => d,
        None => return HttpResponse::BadRequest().json(serde_json::json!({ "message": "获取用户信息失败" })),
    };

    let avatar_url = feishu_user.avatar_big.or(feishu_user.avatar_middle).or(feishu_user.avatar);
    
    let feishu_user_id = match &feishu_user.user_id {
        Some(id) => id.clone(),
        None => match &feishu_user.open_id {
            Some(id) => id.clone(),
            None => return HttpResponse::BadRequest().json(serde_json::json!({ "message": "无法获取用户ID" })),
        },
    };

    let user_result = sqlx::query_as(
        "SELECT id, username, password, email, phone, real_name, avatar_url,
         feishu_user_id, feishu_department_ids, status, created_at, updated_at, last_login_at
         FROM users WHERE feishu_user_id = ?"
    )
    .bind(&feishu_user_id)
    .fetch_optional(&state.pool)
    .await;

    let user: Option<User> = match user_result {
        Ok(u) => u,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() })),
    };

    let user_id = match user {
        Some(u) => {
            sqlx::query("UPDATE users SET last_login_at = NOW(), avatar_url = ? WHERE id = ?")
                .bind(&avatar_url)
                .bind(u.id)
                .execute(&state.pool)
                .await
                .ok();
            u.id
        }
        None => {
            let insert_result = sqlx::query(
                "INSERT INTO users (username, email, phone, real_name, avatar_url, feishu_user_id, status) 
                 VALUES (?, ?, ?, ?, ?, ?, 1)"
            )
            .bind(&feishu_user.name)
            .bind(&feishu_user.email)
            .bind(&feishu_user.mobile)
            .bind(&feishu_user.name)
            .bind(&avatar_url)
            .bind(&feishu_user_id)
            .execute(&state.pool)
            .await;

            match insert_result {
                Ok(result) => {
                    let new_user_id = result.last_insert_id() as i32;
                    
                    if let Ok(Some(role_row)) = sqlx::query(
                        "SELECT id FROM roles WHERE role_code = 'employee' LIMIT 1"
                    )
                    .fetch_optional(&state.pool)
                    .await
                    {
                        let role_id: i32 = role_row.get("id");
                        sqlx::query(
                            "INSERT INTO user_roles (user_id, role_id, source) VALUES (?, ?, 'manual')"
                        )
                        .bind(new_user_id)
                        .bind(role_id)
                        .execute(&state.pool)
                        .await
                        .ok();
                    }
                    
                    new_user_id
                }
                Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() })),
            }
        }
    };

    let roles = get_user_role_codes(&state, user_id).await;
    let permissions = get_user_permissions(&state, user_id).await;

    let token = match generate_token(user_id, &feishu_user.name) {
        Ok(t) => t,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "message": e })),
    };

    HttpResponse::Ok().json(LoginResponse {
        token,
        user: UserWithRoles {
            id: user_id,
            username: feishu_user.name.clone(),
            email: feishu_user.email.clone(),
            phone: feishu_user.mobile.clone(),
            real_name: Some(feishu_user.name.clone()),
            avatar_url,
            feishu_user_id: Some(feishu_user_id.clone()),
            status: 1,
            roles,
            permissions,
        },
    })
}

async fn sync_user_roles_from_feishu_department(
    state: &AppState,
    user_id: i32,
    department_ids: &Option<Vec<String>>,
) {
    if department_ids.is_none() {
        return;
    }

    let dept_ids = department_ids.as_ref().unwrap();
    
    for dept_id in dept_ids {
        let roles: Vec<Role> = sqlx::query_as(
            "SELECT id, role_name, role_code, description, feishu_department_id, is_system, status, created_at, updated_at
             FROM roles WHERE feishu_department_id = ? AND status = 1"
        )
        .bind(dept_id)
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default();

        for role in roles {
            sqlx::query(
                "INSERT IGNORE INTO user_roles (user_id, role_id, source) VALUES (?, ?, 'feishu_department')"
            )
            .bind(user_id)
            .bind(role.id)
            .execute(&state.pool)
            .await
            .ok();
        }
    }
}

async fn get_user_role_codes(state: &AppState, user_id: i32) -> Vec<String> {
    let roles: Vec<(String,)> = sqlx::query_as(
        "SELECT r.role_code FROM roles r 
         JOIN user_roles ur ON r.id = ur.role_id 
         WHERE ur.user_id = ?"
    )
    .bind(user_id)
    .fetch_all(&state.pool)
    .await
    .unwrap_or_default();

    roles.into_iter().map(|(code,)| code).collect()
}

async fn get_user_permissions(state: &AppState, user_id: i32) -> Vec<String> {
    let permissions: Vec<(String,)> = sqlx::query_as(
        "SELECT DISTINCT p.permission_code FROM permissions p
         JOIN role_permissions rp ON p.id = rp.permission_id
         JOIN user_roles ur ON rp.role_id = ur.role_id
         WHERE ur.user_id = ?"
    )
    .bind(user_id)
    .fetch_all(&state.pool)
    .await
    .unwrap_or_default();

    permissions.into_iter().map(|(code,)| code).collect()
}

/// 从请求中获取用户ID
pub fn get_user_id_from_request(req: &actix_web::HttpRequest) -> Option<i32> {
    use jsonwebtoken::decode;
    use jsonwebtoken::Validation;
    
    let auth_header = req.headers().get("Authorization")?;
    let token = auth_header.to_str().ok()?.trim_start_matches("Bearer ");
    
    // 统一使用文件顶部的 JWT_SECRET 常量
    let token_data = decode::<Claims>(
        token,
        &DecodingKey::from_secret(JWT_SECRET),
        &Validation::default()
    ).ok()?;
    
    Some(token_data.claims.user_id)
}

/// 检查用户是否有指定权限
pub async fn check_permission_for_request(
    state: &web::Data<AppState>,
    req: &actix_web::HttpRequest,
    permission: &str,
) -> Result<bool, actix_web::Error> {
    let user_id = get_user_id_from_request(req)
        .ok_or_else(|| actix_web::error::ErrorUnauthorized("无效的token"))?;
    
    let permissions = get_user_permissions(&state, user_id).await;
    Ok(permissions.contains(&permission.to_string()))
}

#[get("/api/auth/me")]
pub async fn get_current_user(
    state: web::Data<AppState>,
    req: HttpRequest,
) -> impl Responder {
    let auth_header = req.headers().get("Authorization");
    
    if auth_header.is_none() {
        return HttpResponse::Unauthorized().json(serde_json::json!({ "message": "未提供认证信息" }));
    }

    let token = match auth_header.unwrap().to_str() {
        Ok(t) => t.trim_start_matches("Bearer "),
        Err(_) => return HttpResponse::Unauthorized().json(serde_json::json!({ "message": "无效的认证头" })),
    };

    let claims = match verify_token(token) {
        Ok(c) => c,
        Err(_) => return HttpResponse::Unauthorized().json(serde_json::json!({ "message": "无效的token" })),
    };

    let user_result = sqlx::query_as(
        "SELECT id, username, password, email, phone, real_name, avatar_url,
         feishu_user_id, feishu_department_ids, status, created_at, updated_at, last_login_at
         FROM users WHERE id = ?"
    )
    .bind(claims.user_id)
    .fetch_optional(&state.pool)
    .await;

    let user: Option<User> = match user_result {
        Ok(u) => u,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() })),
    };

    match user {
        Some(user) => {
            let roles = get_user_role_codes(&state, user.id).await;
            let permissions = get_user_permissions(&state, user.id).await;

            HttpResponse::Ok().json(CurrentUser {
                id: user.id,
                username: user.username,
                email: user.email,
                real_name: user.real_name,
                avatar_url: user.avatar_url,
                roles,
                permissions,
            })
        }
        None => HttpResponse::NotFound().json(serde_json::json!({ "message": "用户不存在" })),
    }
}

#[derive(Debug, Deserialize)]
pub struct RequirePermissionQuery {
    pub permission: String,
}

#[get("/api/auth/check-permission")]
pub async fn check_permission(
    state: web::Data<AppState>,
    req: HttpRequest,
    query: web::Query<RequirePermissionQuery>,
) -> impl Responder {
    let auth_header = req.headers().get("Authorization");
    
    if auth_header.is_none() {
        return HttpResponse::Unauthorized().json(serde_json::json!({ "message": "未提供认证信息" }));
    }

    let token = match auth_header.unwrap().to_str() {
        Ok(t) => t.trim_start_matches("Bearer "),
        Err(_) => return HttpResponse::Unauthorized().json(serde_json::json!({ "message": "无效的认证头" })),
    };

    let claims = match verify_token(token) {
        Ok(c) => c,
        Err(_) => return HttpResponse::Unauthorized().json(serde_json::json!({ "message": "无效的token" })),
    };

    let permissions = get_user_permissions(&state, claims.user_id).await;
    let has_permission = permissions.contains(&query.permission);

    HttpResponse::Ok().json(serde_json::json!({
        "has_permission": has_permission,
        "permission": query.permission
    }))
}

#[get("/api/auth/permissions")]
pub async fn list_permissions(state: web::Data<AppState>) -> impl Responder {
    let result: Result<Vec<Permission>, sqlx::Error> = sqlx::query_as(
        "SELECT id, permission_name, permission_code, description, resource, action, created_at 
         FROM permissions ORDER BY id"
    )
    .fetch_all(&state.pool)
    .await;

    match result {
        Ok(permissions) => HttpResponse::Ok().json(permissions),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() }))
    }
}

#[get("/api/auth/roles")]
pub async fn list_roles(state: web::Data<AppState>) -> impl Responder {
    let result: Result<Vec<Role>, sqlx::Error> = sqlx::query_as(
        "SELECT id, role_name, role_code, description, feishu_department_id, is_system, status, created_at, updated_at 
         FROM roles ORDER BY id"
    )
    .fetch_all(&state.pool)
    .await;

    match result {
        Ok(roles) => HttpResponse::Ok().json(roles),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() }))
    }
}

#[derive(Serialize)]
struct UserWithRolesResponse {
    id: i32,
    username: String,
    email: Option<String>,
    phone: Option<String>,
    real_name: Option<String>,
    avatar_url: Option<String>,
    feishu_user_id: Option<String>,
    feishu_department_ids: Option<String>,
    status: i8,
    created_at: Option<chrono::NaiveDateTime>,
    updated_at: Option<chrono::NaiveDateTime>,
    last_login_at: Option<chrono::NaiveDateTime>,
    roles: Vec<RoleInfo>,
}

#[derive(Serialize)]
struct RoleInfo {
    id: i32,
    role_name: String,
    role_code: String,
}

#[get("/api/auth/users")]
pub async fn list_users(state: web::Data<AppState>) -> impl Responder {
    let result: Result<Vec<User>, sqlx::Error> = sqlx::query_as(
        "SELECT id, username, password, email, phone, real_name, avatar_url,
         feishu_user_id, feishu_department_ids, status, created_at, updated_at, last_login_at
         FROM users ORDER BY id"
    )
    .fetch_all(&state.pool)
    .await;

    match result {
        Ok(users) => {
            let mut users_with_roles = Vec::new();
            for user in users {
                let roles_result: Result<Vec<(i32, String, String)>, sqlx::Error> = sqlx::query_as(
                    "SELECT r.id, r.role_name, r.role_code 
                     FROM roles r 
                     INNER JOIN user_roles ur ON r.id = ur.role_id 
                     WHERE ur.user_id = ?"
                )
                .bind(user.id)
                .fetch_all(&state.pool)
                .await;

                let roles: Vec<RoleInfo> = roles_result.map(|r| {
                    r.into_iter().map(|(id, name, code)| RoleInfo {
                        id,
                        role_name: name,
                        role_code: code,
                    }).collect()
                }).unwrap_or_default();

                users_with_roles.push(UserWithRolesResponse {
                    id: user.id,
                    username: user.username,
                    email: user.email,
                    phone: user.phone,
                    real_name: user.real_name,
                    avatar_url: user.avatar_url,
                    feishu_user_id: user.feishu_user_id,
                    feishu_department_ids: user.feishu_department_ids,
                    status: user.status,
                    created_at: user.created_at,
                    updated_at: user.updated_at,
                    last_login_at: user.last_login_at,
                    roles,
                });
            }
            HttpResponse::Ok().json(users_with_roles)
        }
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() }))
    }
}

#[derive(Deserialize)]
pub struct UpdateUserStatusReq {
    pub status: i8,
}

#[put("/api/auth/users/{user_id}/status")]
pub async fn update_user_status(
    state: web::Data<AppState>,
    path: web::Path<i32>,
    req: web::Json<UpdateUserStatusReq>,
) -> impl Responder {
    let user_id = path.into_inner();

    let result = sqlx::query("UPDATE users SET status = ? WHERE id = ?")
        .bind(req.status)
        .bind(user_id)
        .execute(&state.pool)
        .await;

    match result {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({ "message": "用户状态更新成功" })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() }))
    }
}

#[delete("/api/auth/users/{user_id}")]
pub async fn delete_user(
    state: web::Data<AppState>,
    path: web::Path<i32>,
) -> impl Responder {
    let user_id = path.into_inner();

    let result = sqlx::query("DELETE FROM users WHERE id = ?")
        .bind(user_id)
        .execute(&state.pool)
        .await;

    match result {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({ "message": "用户删除成功" })),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() }))
    }
}

#[get("/api/auth/users/{user_id}/roles")]
pub async fn get_user_roles(
    state: web::Data<AppState>,
    path: web::Path<i32>,
) -> impl Responder {
    let user_id = path.into_inner();

    let result = sqlx::query_as::<_, (i32, String, String)>(
        "SELECT r.id, r.role_name, r.role_code 
         FROM roles r 
         INNER JOIN user_roles ur ON r.id = ur.role_id 
         WHERE ur.user_id = ?"
    )
    .bind(user_id)
    .fetch_all(&state.pool)
    .await;

    match result {
        Ok(roles) => {
            let roles_json: Vec<serde_json::Value> = roles.iter().map(|(id, name, code)| {
                serde_json::json!({
                    "id": id,
                    "role_name": name,
                    "role_code": code
                })
            }).collect();
            HttpResponse::Ok().json(roles_json)
        }
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() }))
    }
}

#[post("/api/auth/roles")]
pub async fn create_role(
    state: web::Data<AppState>,
    req: web::Json<CreateRoleReq>,
) -> impl Responder {
    let insert_result = sqlx::query(
        "INSERT INTO roles (role_name, role_code, description, feishu_department_id) VALUES (?, ?, ?, ?)"
    )
    .bind(&req.role_name)
    .bind(&req.role_code)
    .bind(&req.description)
    .bind(&req.feishu_department_id)
    .execute(&state.pool)
    .await;

    match insert_result {
        Ok(_) => {
            if let Some(permission_ids) = &req.permission_ids {
                let role_result: Option<(i32,)> = sqlx::query_as(
                    "SELECT id FROM roles WHERE role_code = ?"
                )
                .bind(&req.role_code)
                .fetch_one(&state.pool)
                .await
                .ok();

                if let Some((role_id,)) = role_result {
                    for perm_id in permission_ids {
                        sqlx::query(
                            "INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)"
                        )
                        .bind(role_id)
                        .bind(perm_id)
                        .execute(&state.pool)
                        .await
                        .ok();
                    }
                }
            }
            HttpResponse::Ok().json(serde_json::json!({ "message": "角色创建成功" }))
        }
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() }))
    }
}

#[put("/api/auth/roles/{id}")]
pub async fn update_role(
    state: web::Data<AppState>,
    path: web::Path<i32>,
    req: web::Json<UpdateRoleReq>,
) -> impl Responder {
    let role_id = path.into_inner();

    if let Some(role_name) = &req.role_name {
        let r = sqlx::query("UPDATE roles SET role_name = ? WHERE id = ?")
            .bind(role_name)
            .bind(role_id)
            .execute(&state.pool)
            .await;
        if r.is_err() {
            return HttpResponse::InternalServerError().json(serde_json::json!({ "message": r.unwrap_err().to_string() }));
        }
    }

    if let Some(description) = &req.description {
        let r = sqlx::query("UPDATE roles SET description = ? WHERE id = ?")
            .bind(description)
            .bind(role_id)
            .execute(&state.pool)
            .await;
        if r.is_err() {
            return HttpResponse::InternalServerError().json(serde_json::json!({ "message": r.unwrap_err().to_string() }));
        }
    }

    if let Some(feishu_department_id) = &req.feishu_department_id {
        let r = sqlx::query("UPDATE roles SET feishu_department_id = ? WHERE id = ?")
            .bind(feishu_department_id)
            .bind(role_id)
            .execute(&state.pool)
            .await;
        if r.is_err() {
            return HttpResponse::InternalServerError().json(serde_json::json!({ "message": r.unwrap_err().to_string() }));
        }
    }

    if let Some(permission_ids) = &req.permission_ids {
        let r = sqlx::query("DELETE FROM role_permissions WHERE role_id = ?")
            .bind(role_id)
            .execute(&state.pool)
            .await;
        if r.is_err() {
            return HttpResponse::InternalServerError().json(serde_json::json!({ "message": r.unwrap_err().to_string() }));
        }

        for perm_id in permission_ids {
            sqlx::query(
                "INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)"
            )
            .bind(role_id)
            .bind(perm_id)
            .execute(&state.pool)
            .await
            .ok();
        }
    }

    HttpResponse::Ok().json(serde_json::json!({ "message": "角色更新成功" }))
}

#[post("/api/auth/users/{user_id}/roles")]
pub async fn assign_roles(
    state: web::Data<AppState>,
    path: web::Path<i32>,
    req: web::Json<AssignRoleReq>,
) -> impl Responder {
    let user_id = path.into_inner();

    let r = sqlx::query("DELETE FROM user_roles WHERE user_id = ?")
        .bind(user_id)
        .execute(&state.pool)
        .await;
    if r.is_err() {
        return HttpResponse::InternalServerError().json(serde_json::json!({ "message": r.unwrap_err().to_string() }));
    }

    for role_id in &req.role_ids {
        let r = sqlx::query(
            "INSERT INTO user_roles (user_id, role_id, source) VALUES (?, ?, 'manual')"
        )
        .bind(user_id)
        .bind(role_id)
        .execute(&state.pool)
        .await;
        if r.is_err() {
            return HttpResponse::InternalServerError().json(serde_json::json!({ "message": r.unwrap_err().to_string() }));
        }
    }

    HttpResponse::Ok().json(serde_json::json!({ "message": "角色分配成功" }))
}

#[get("/api/auth/roles/{role_id}/permissions")]
pub async fn get_role_permissions(
    state: web::Data<AppState>,
    path: web::Path<i32>,
) -> impl Responder {
    let role_id = path.into_inner();

    let result: Result<Vec<Permission>, sqlx::Error> = sqlx::query_as(
        "SELECT p.id, p.permission_name, p.permission_code, p.description, p.resource, p.action, p.created_at
         FROM permissions p
         JOIN role_permissions rp ON p.id = rp.permission_id
         WHERE rp.role_id = ?"
    )
    .bind(role_id)
    .fetch_all(&state.pool)
    .await;

    match result {
        Ok(permissions) => HttpResponse::Ok().json(permissions),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() }))
    }
}

#[get("/api/auth/users/{user_id}/roles")]
pub async fn get_user_roles_handler(
    state: web::Data<AppState>,
    path: web::Path<i32>,
) -> impl Responder {
    let user_id = path.into_inner();

    let result: Result<Vec<Role>, sqlx::Error> = sqlx::query_as(
        "SELECT r.id, r.role_name, r.role_code, r.description, r.feishu_department_id, r.is_system, r.status, r.created_at, r.updated_at
         FROM roles r
         JOIN user_roles ur ON r.id = ur.role_id
         WHERE ur.user_id = ?"
    )
    .bind(user_id)
    .fetch_all(&state.pool)
    .await;

    match result {
        Ok(roles) => HttpResponse::Ok().json(roles),
        Err(e) => HttpResponse::InternalServerError().json(serde_json::json!({ "message": e.to_string() }))
    }
}
/// 检查用户是否拥有指定角色
pub async fn check_user_role(
    state: &AppState,
    req: &actix_web::HttpRequest,
    role_code: &str,
) -> Result<bool, actix_web::Error> {
    let user_id = get_user_id_from_request(req)
        .ok_or_else(|| actix_web::error::ErrorUnauthorized("无效的token"))?;
    
    let roles = get_user_role_codes(&state, user_id).await;
    Ok(roles.contains(&role_code.to_string()))
}

/// 检查用户是否为普通员工（employee）- 只能查看库存和发起出库申请
pub async fn check_is_employee(
    state: &AppState,
    req: &actix_web::HttpRequest,
) -> Result<bool, actix_web::Error> {
    check_user_role(state, req, "employee").await
}

/// 检查用户是否为库管（stock_keeper）- 负责出库、查看库存、确认入库
pub async fn check_is_stock_keeper(
    state: &AppState,
    req: &actix_web::HttpRequest,
) -> Result<bool, actix_web::Error> {
    check_user_role(state, req, "stock_keeper").await
}

/// 检查用户是否为采购员（purchaser）- 负责采购订单、创建入库
pub async fn check_is_purchaser(
    state: &AppState,
    req: &actix_web::HttpRequest,
) -> Result<bool, actix_web::Error> {
    check_user_role(state, req, "purchaser").await
}

/// 检查用户是否为超级管理员（admin）- 拥有所有权限
pub async fn check_is_admin(
    state: &AppState,
    req: &actix_web::HttpRequest,
) -> Result<bool, actix_web::Error> {
    check_user_role(state, req, "admin").await
}

/// 检查用户是否为库管或管理员（有出库权限的角色）
pub async fn check_can_outbound(
    state: &AppState,
    req: &actix_web::HttpRequest,
) -> Result<bool, actix_web::Error> {
    let is_stock_keeper = check_is_stock_keeper(state, req).await?;
    let is_admin = check_is_admin(state, req).await?;
    Ok(is_stock_keeper || is_admin)
}

/// 检查用户是否为采购员或管理员（有采购权限的角色）
pub async fn check_can_purchase(
    state: &AppState,
    req: &actix_web::HttpRequest,
) -> Result<bool, actix_web::Error> {
    let is_purchaser = check_is_purchaser(state, req).await?;
    let is_admin = check_is_admin(state, req).await?;
    Ok(is_purchaser || is_admin)
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(login)
        .service(register)
        .service(get_feishu_login_url)
        .service(feishu_callback)
        .service(get_current_user)
        .service(check_permission)
        .service(list_permissions)
        .service(list_roles)
        .service(list_users)
        .service(create_role)
        .service(update_role)
        .service(assign_roles)
        .service(get_role_permissions)
        .service(get_user_roles_handler);
}
