use actix_web::web;
use crate::handlers;

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(handlers::health)
        .service(handlers::create_category)
        .service(handlers::list_categories)
        .service(handlers::get_category)
        .service(handlers::breadcrumb)
        .service(handlers::update_category)
        .service(handlers::delete_category);
}

