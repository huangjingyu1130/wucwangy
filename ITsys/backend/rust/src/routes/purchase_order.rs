use crate::handlers;
use actix_web::web;

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(handlers::po_health)
        .service(handlers::create_purchase_order)
        .service(handlers::batch_create_purchase_orders)
        .service(handlers::list_purchase_orders)
        // 注意：具体路由必须在通用路径参数路由之前注册
        .service(handlers::get_purchase_stats) // /api/purchase-orders/stats
        .service(handlers::batch_update_status) // /api/purchase-orders/batch/status
        .service(handlers::get_purchase_order_by_code) // /api/purchase-orders/code/{po_code}
        .service(handlers::get_orders_by_sku) // /api/purchase-orders/by-sku/{sku_code}
        .service(handlers::get_purchase_order) // /api/purchase-orders/{id} - 必须最后
        .service(handlers::update_purchase_order)
        .service(handlers::delete_purchase_order)
        .service(handlers::update_po_lock_status); // /api/purchase-orders/{id}/lock-status
}
