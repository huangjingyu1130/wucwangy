use actix_web::web;
use crate::handlers;

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(handlers::inventory_health)
        .service(handlers::create_inventory)
        .service(handlers::list_inventory)
        // 注意：具体路由必须在通用路径参数路由之前注册
        .service(handlers::get_inventory_stats)          // /api/inventory/stats
        .service(handlers::get_sku_summary)              // /api/inventory/summary/sku
        .service(handlers::get_low_stock)                // /api/inventory/low-stock
        .service(handlers::get_inventory_by_code)        // /api/inventory/code/{inventory_code}
        .service(handlers::get_inventory_by_po)          // /api/inventory/by-po/{po_code}
        
        .service(handlers::update_inventory)
        .service(handlers::delete_inventory)
        .service(handlers::update_inv_lock_status)      // /api/inventory/{id}/lock-status
        .service(handlers::get_inventory);                // /api/inventory/{id} - 必须最后
}

