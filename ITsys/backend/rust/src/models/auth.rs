use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone, sqlx::FromRow)]
pub struct User {
    pub id: i32,
    pub username: String,
    pub password: String,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub real_name: Option<String>,
    pub avatar_url: Option<String>,
    pub feishu_user_id: Option<String>,
    pub feishu_department_ids: Option<String>,
    pub status: i8,
    pub created_at: Option<NaiveDateTime>,
    pub updated_at: Option<NaiveDateTime>,
    pub last_login_at: Option<NaiveDateTime>,
}

#[derive(Debug, Serialize, Deserialize, Clone, sqlx::FromRow)]
pub struct UserWithRoles {
    pub id: i32,
    pub username: String,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub real_name: Option<String>,
    pub avatar_url: Option<String>,
    pub feishu_user_id: Option<String>,
    pub status: i8,
    pub roles: Vec<String>,
    pub permissions: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, sqlx::FromRow)]
pub struct Role {
    pub id: i32,
    pub role_name: String,
    pub role_code: String,
    pub description: Option<String>,
    pub feishu_department_id: Option<String>,
    pub is_system: i8,
    pub status: i8,
    pub created_at: Option<NaiveDateTime>,
    pub updated_at: Option<NaiveDateTime>,
}

#[derive(Debug, Serialize, Deserialize, Clone, sqlx::FromRow)]
pub struct Permission {
    pub id: i32,
    pub permission_name: String,
    pub permission_code: String,
    pub description: Option<String>,
    pub resource: Option<String>,
    pub action: Option<String>,
    pub created_at: Option<NaiveDateTime>,
}

#[derive(Debug, Serialize, Deserialize, Clone, sqlx::FromRow)]
pub struct UserRole {
    pub id: i32,
    pub user_id: i32,
    pub role_id: i32,
    pub source: String,
    pub created_at: Option<NaiveDateTime>,
}

#[derive(Debug, Serialize, Deserialize, Clone, sqlx::FromRow)]
pub struct RolePermission {
    pub id: i32,
    pub role_id: i32,
    pub permission_id: i32,
}

#[derive(Debug, Deserialize)]
pub struct CreateUserReq {
    pub username: String,
    pub password: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub real_name: Option<String>,
    pub feishu_user_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateUserReq {
    pub email: Option<String>,
    pub phone: Option<String>,
    pub real_name: Option<String>,
    pub status: Option<i8>,
}

#[derive(Debug, Deserialize)]
pub struct CreateRoleReq {
    pub role_name: String,
    pub role_code: String,
    pub description: Option<String>,
    pub feishu_department_id: Option<String>,
    pub permission_ids: Option<Vec<i32>>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateRoleReq {
    pub role_name: Option<String>,
    pub description: Option<String>,
    pub feishu_department_id: Option<String>,
    pub status: Option<i8>,
    pub permission_ids: Option<Vec<i32>>,
}

#[derive(Debug, Deserialize)]
pub struct AssignRoleReq {
    pub role_ids: Vec<i32>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct LoginResponse {
    pub token: String,
    pub user: UserWithRoles,
}

#[derive(Debug, Serialize)]
pub struct CurrentUser {
    pub id: i32,
    pub username: String,
    pub email: Option<String>,
    pub real_name: Option<String>,
    pub avatar_url: Option<String>,
    pub roles: Vec<String>,
    pub permissions: Vec<String>,
}
