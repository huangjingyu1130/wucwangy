use actix_web::web;
use crate::handlers;

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(handlers::outbound_health)
        .service(handlers::create_outbound)
        .service(handlers::list_outbound)
        // 注意：具体路由必须在通用路径参数路由之前注册
        .service(handlers::get_outbound_stats)                  // /api/outbound/stats
        .service(handlers::get_outbound_by_code)                // /api/outbound/code/{out_code}
        .service(handlers::get_outbound_by_inventory)           // /api/outbound/by-inventory/{inventory_code}
        .service(handlers::update_outbound)                     // /api/outbound/{id} - PUT
        .service(handlers::get_outbound)                        // /api/outbound/{id} - GET
        .service(handlers::delete_outbound);                    // /api/outbound/{id} - DELETE
}

