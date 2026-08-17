
mod config;
mod db;
mod handlers;
mod models;
mod routes;
mod services;

use actix_web::{web, App, HttpServer};
use actix_cors::Cors;
use dotenv::dotenv;
use log::info;

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    // 初始化环境
    dotenv().ok();
    env_logger::init();

    // 加载配置
    let config = config::Config::from_env()
        .expect("Failed to load configuration from .env");

    info!("Starting ITsys Categories Service...");
    info!("Database: {}", config.database_url);
    info!("Binding to: {}", config.bind_addr);

    // 创建数据库连接池
    let state = db::AppState::new(&config.database_url)
        .await
        .expect("Failed to create database pool");

    info!("Database connection pool created successfully");

    // 创建MinIO服务
    let minio_service = services::MinioService::new(
        &config.minio.endpoint,
        &config.minio.access_key,
        &config.minio.secret_key,
        &config.minio.bucket,
        &config.minio.region,
        config.minio.use_ssl,
        &config.minio.public_url,
    )
    .expect("Failed to create MinIO service");

    info!("MinIO service initialized successfully");

    let config_data = web::Data::new(config.clone());
    let minio_data = web::Data::new(minio_service.clone());
    let feishu_data = web::Data::new(config.feishu.clone());

    // 启动 HTTP 服务器
    HttpServer::new(move || {
        let cors = Cors::default()
            .allow_any_origin()
            .allow_any_method()
            .allow_any_header()
            .max_age(3600);

        App::new()
            .wrap(cors)
            .app_data(web::Data::new(state.clone()))
            .app_data(config_data.clone())
            .app_data(minio_data.clone())
            .app_data(feishu_data.clone())
            .app_data(web::PayloadConfig::new(20 * 1024 * 1024)) // 允许最大20MB上传
            .configure(routes::configure)
    })
    .bind(&config.bind_addr)?
    .run()
    .await
}
