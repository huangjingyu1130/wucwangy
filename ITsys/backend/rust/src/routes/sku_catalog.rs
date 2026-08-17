use crate::handlers;
use actix_web::web;

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(handlers::sku_health)
        .service(handlers::create_sku)
        .service(handlers::list_sku)
        .service(handlers::get_vendors) // 必须在 get_sku 之前
        .service(handlers::get_sku_by_code) // 必须在 get_sku 之前
        .service(handlers::get_sku) // 通配符路由放后面
        .service(handlers::update_sku)
        .service(handlers::delete_sku)
        .service(handlers::update_lock_status)
        .service(handlers::check_sku_usage);
}
