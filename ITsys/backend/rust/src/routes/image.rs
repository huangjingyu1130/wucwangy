use actix_web::web;
use crate::handlers::image;

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/api/images")
            .route("/test", web::get().to(|| async { "Images API works" }))
            .route("/upload", web::post().to(image::upload_image))
            .route("/batch-upload", web::post().to(image::batch_upload_images))
            .route("/entity/{entity_type}/{entity_id}", web::get().to(image::get_entity_images))
            .route("/reorder", web::put().to(image::reorder_images))
            .route("/{id}/set-primary", web::put().to(image::set_primary_image))
            .route("/{id}", web::delete().to(image::delete_image))
    );
}
