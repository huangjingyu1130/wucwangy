use crate::handlers;
use actix_web::web;

pub fn configure(cfg: &mut web::ServiceConfig) {
    // println!("[ROUTES] 配置 auth 路由");

    cfg.service(handlers::login)
        .service(handlers::register)
        .service(handlers::admin_create_user)
        .service(handlers::get_feishu_login_url)
        .service(handlers::feishu_callback)
        .service(handlers::get_current_user)
        .service(handlers::check_permission)
        .service(handlers::list_permissions)
        .service(handlers::list_roles)
        .service(handlers::list_users)
        .service(handlers::update_user_status)
        .service(handlers::delete_user)
        .service(handlers::get_user_roles)
        .service(handlers::create_role)
        .service(handlers::update_role)
        .service(handlers::assign_roles)
        .service(handlers::get_role_permissions)
        .service(handlers::get_user_roles_handler);

    // println!("[ROUTES] auth 路由配置完成");
}
