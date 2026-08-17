pub mod auth;
pub mod category;
pub mod sku_catalog;
pub mod purchase_order;
pub mod inventory;
pub mod outbound;
pub mod region;
pub mod image;
pub mod feishu;

use actix_web::web;

pub fn configure(cfg: &mut web::ServiceConfig) {
    auth::configure(cfg);
    category::configure(cfg);
    sku_catalog::configure(cfg);
    purchase_order::configure(cfg);
    inventory::configure(cfg);
    outbound::configure(cfg);
    region::configure(cfg);
    image::configure(cfg);
    feishu::configure(cfg);
}

