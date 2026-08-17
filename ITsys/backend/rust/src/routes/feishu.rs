use actix_web::{get, web, HttpResponse, Responder};
use serde::{Deserialize, Serialize};
use sha1::{Sha1, Digest};
use rand::Rng;
use std::time::{SystemTime, UNIX_EPOCH};
use crate::config::FeishuConfig;

#[derive(Serialize)]
pub struct JsapiConfigResponse {
    pub app_id: String,
    pub signature: String,
    pub nonce_str: String,
    pub timestamp: i64,
    pub url: String,
}

fn generate_nonce() -> String {
    let chars: Vec<char> = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".chars().collect();
    let mut rng = rand::thread_rng();
    (0..16).map(|_| chars[rng.gen_range(0..chars.len())]).collect()
}

fn calculate_signature(ticket: &str, nonce: &str, timestamp: i64, url: &str) -> String {
    let verify_str = format!("jsapi_ticket={}&noncestr={}&timestamp={}&url={}", ticket, nonce, timestamp, url);
    
    let mut hasher = Sha1::new();
    hasher.update(verify_str.as_bytes());
    let result = hasher.finalize();
    
    hex::encode(result)
}

#[get("/api/feishu/jsapi-config")]
pub async fn get_jsapi_config(
    query: web::Query<JsapiConfigQuery>,
    data: web::Data<FeishuConfig>,  // ✅ 直接接收 Data，不解构
) -> impl Responder {
    let feishu_config = data.get_ref();  // 获取 &FeishuConfig 引用
    
    let url = &query.url;
    
    // 注意：因为 get_ref() 返回引用，如果需要 clone 的话：
    if feishu_config.app_id.is_empty() || feishu_config.app_secret.is_empty() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "message": "飞书应用配置缺失，请在环境变量中配置 FEISHU_APP_ID 和 FEISHU_APP_SECRET"
        }));
    }

    // 获取 jsapi_ticket
    // 注意：这里需要 clone，因为 get_ref() 返回的是引用
    let ticket = match get_jsapi_ticket(
        &feishu_config.app_id, 
        &feishu_config.app_secret
    ).await {
        Ok(t) => t,
        Err(e) => {
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "message": format!("获取ticket失败: {}", e)
            }));
        }
    };

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    let nonce_str = generate_nonce();
    let signature = calculate_signature(&ticket, &nonce_str, timestamp, url);

    // 注意：这里需要 clone，因为 feishu_config 是引用
    HttpResponse::Ok().json(JsapiConfigResponse {
        app_id: feishu_config.app_id.clone(),  // ✅ clone
        signature,
        nonce_str,
        timestamp,
        url: url.clone(),
    })
}

#[derive(Deserialize)]
pub struct JsapiConfigQuery {
    url: String,
}

async fn get_jsapi_ticket(app_id: &str, app_secret: &str) -> Result<String, String> {
    use reqwest::Client;
    use std::time::Duration;

    // 获取 tenant_access_token
    let client = Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    let token_url = "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal";
    let token_resp = client
        .post(token_url)
        .json(&serde_json::json!({
            "app_id": app_id,
            "app_secret": app_secret
        }))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let token_data: serde_json::Value = token_resp.json().await.map_err(|e| e.to_string())?;
    
    if token_data.get("code").and_then(|v| v.as_i64()).unwrap_or(0) != 0 {
        return Err(format!("获取token失败: {}", token_data));
    }

    let tenant_token = token_data["tenant_access_token"]
        .as_str()
        .ok_or("tenant_access_token 不存在")?;

    // 获取 jsapi_ticket (POST请求)
    let ticket_url = "https://open.feishu.cn/open-apis/jssdk/ticket/get";
    let ticket_resp = client
        .post(ticket_url)
        .header("Authorization", format!("Bearer {}", tenant_token))
        .header("Content-Type", "application/json; charset=utf-8")
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let ticket_data: serde_json::Value = ticket_resp.json().await.map_err(|e| e.to_string())?;
    
    if ticket_data.get("code").and_then(|v| v.as_i64()).unwrap_or(0) != 0 {
        return Err(format!("获取ticket失败: {}", ticket_data));
    }

    ticket_data["data"]["ticket"]
        .as_str()
        .map(|s| s.to_string())
        .ok_or("ticket 不存在".to_string())
}

#[get("/feishu-callback")]
pub async fn feishu_callback_page() -> impl Responder {
    HttpResponse::Ok()
        .content_type("text/html; charset=utf-8")
        .body(r#"<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>飞书登录处理中...</title>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background: #f5f5f5; }
        .container { text-align: center; padding: 40px; background: white; border-radius: 12px; box-shadow: 0 2px 12px rgba(0,0,0,0.1); }
        .spinner { width: 40px; height: 40px; border: 4px solid #e0e0e0; border-top-color: #4A90D9; border-radius: 50%; animation: spin 1s linear infinite; margin: 0 auto 20px; }
        @keyframes spin { to { transform: rotate(360deg); } }
        .success { color: #52c41a; font-size: 48px; }
        .error { color: #ff4d4f; font-size: 48px; }
        h2 { margin: 0 0 10px; color: #333; }
        p { color: #666; margin: 0; }
    </style>
</head>
<body>
    <div class="container">
        <div class="spinner"></div>
        <h2>正在处理飞书登录...</h2>
        <p>请稍候</p>
    </div>
    <script>
        async function handleCallback() {
            const params = new URLSearchParams(window.location.search);
            const code = params.get('code');
            const state = params.get('state');
            if (!code) { showError('未获取到授权码'); return; }
            try {
                const response = await fetch('/api/auth/feishu/callback?code=' + code + (state ? '&state=' + state : ''));
                const data = await response.json();
                if (data.token) {
                    localStorage.setItem('feishu_token', data.token);
                    localStorage.setItem('feishu_user', JSON.stringify(data.user));
                    showSuccess();
                    setTimeout(() => window.close(), 1500);
                } else { showError(data.message || '登录失败'); }
            } catch (e) { showError('网络错误'); }
        }
        function showSuccess() { document.querySelector('.container').innerHTML = '<div class="success">✓</div><h2>登录成功</h2><p>正在关闭窗口...</p>'; }
        function showError(msg) { document.querySelector('.container').innerHTML = '<div class="error">✕</div><h2>登录失败</h2><p>' + msg + '</p>'; }
        handleCallback();
    </script>
</body>
</html>"#)
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(get_jsapi_config).service(feishu_callback_page);
}
