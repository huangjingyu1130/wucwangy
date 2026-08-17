use actix_web::web;
use crate::handlers::region::*;

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(region_health)
       .service(create_region)
       .service(list_regions)
       .service(get_region)
       .service(update_region)
       .service(delete_region);
}

