#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
IAMS 前端启动脚本 (Linux版本)
使用 Python 内置的 HTTP 服务器启动前端应用
"""

import os
import sys
import socket
import http.server
import socketserver
import webbrowser
from pathlib import Path

# ========== 配置区域 ==========
# 后端服务器 IP 地址
BACKEND_IP = "192.168.32.2"
# BACKEND_IP = "192.168.30.21"
BACKEND_PORT = 8090
FRONTEND_PORT = 8080


def get_local_ip():
    """获取本机IP地址"""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


class MyHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    """自定义请求处理器，添加CORS支持和根路径重定向"""
    
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        super().end_headers()
    
    def log_message(self, format, *args):
        """简化日志输出"""
        print(f"[{self.log_date_time_string()}] {args[0]}")
    
    def do_GET(self):
        """处理 GET 请求，根路径重定向到 index.html"""
        # 根路径重定向到 index.html
        if self.path == '/':
            self.path = '/index.html'
        super().do_GET()
    
    def translate_path(self, path):
        """重写路径映射，将根路径映射到 static 目录"""
        # 移除 URL 参数
        path = path.split('?', 1)[0]
        path = path.split('#', 1)[0]
        
        # 规范化路径
        path = os.path.normpath(path)
        if path.startswith(os.sep):
            path = path[1:]
        
        # 映射到 static 目录
        static_dir = os.path.join(os.getcwd(), 'static')
        return os.path.join(static_dir, path)


def update_env_config():
    """更新前端环境配置文件"""
    try:
        local_ip = get_local_ip()
        config_path = Path(__file__).parent / "static" / "js" / "env-config.js"
        
        if config_path.exists():
            content = config_path.read_text(encoding='utf-8')
            # 更新 API 地址
            new_api_url = f"http://{BACKEND_IP}:{BACKEND_PORT}"
            content = content.replace(
                "apiBaseURL: 'http://192.168.30.11:8090'",
                f"apiBaseURL: '{new_api_url}'"
            )
            content = content.replace(
                "apiBaseURL: 'http://192.168.32.2:8090'",
                f"apiBaseURL: '{new_api_url}'"
            )
            config_path.write_text(content, encoding='utf-8')
            print(f"[OK] 环境配置已更新: {new_api_url}")
    except Exception as e:
        print(f"[WARN] 更新配置失败: {e}")


def main():
    """主函数"""
    host = get_local_ip()
    port = FRONTEND_PORT
    
    # 切换到脚本所在目录
    script_dir = Path(__file__).parent
    os.chdir(script_dir)
    
    print("=" * 50)
    print("  ITsys 前端服务器")
    print("=" * 50)
    print(f"\n后端地址: http://{BACKEND_IP}:{BACKEND_PORT}")
    print(f"前端地址: http://{host}:{port}")
    print(f"工作目录: {script_dir}")
    print("")
    print("[INFO] 静态文件目录: static/")
    print("")
    
    # 更新环境配置
    update_env_config()
    
    try:
        with socketserver.TCPServer(("0.0.0.0", port), MyHTTPRequestHandler) as httpd:
            print(f"[OK] 服务器启动成功!")
            print(f"[INFO] 访问地址: http://{host}:{port}")
            print("[INFO] 按 Ctrl+C 停止服务器\n")
            httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[INFO] 服务器已停止")
    except OSError as e:
        if e.errno == 98:  # Address already in use
            print(f"[ERROR] 端口 {port} 已被占用")
            print(f"[INFO] 尝试查找占用端口的进程...")
            os.system(f"lsof -i :{port} 2>/dev/null || netstat -tlnp | grep {port}")
        else:
            raise


if __name__ == "__main__":
    main()
