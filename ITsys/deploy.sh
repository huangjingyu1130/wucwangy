#!/bin/bash
# ITsys 32.2 Master Server 部署脚本 (Linux)
# 功能：编译后端 + 启动前后端服务

set -e

# 颜色定义
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

# 配置
SERVER_IP="192.168.32.2"
BACKEND_PORT="8090"
FRONTEND_PORT="8080"
PROJECT_ROOT="$(cd "$(dirname "$0")" && pwd)"
BACKEND_DIR="$PROJECT_ROOT/ITsys/backend/rust"
FRONTEND_DIR="$PROJECT_ROOT/ITsys/frontend"
LOG_DIR="$PROJECT_ROOT/ITsys/service_logs"

# 日志函数
log_info() { echo -e "${CYAN}[INFO] $1${NC}"; }
log_ok() { echo -e "${GREEN}[OK] $1${NC}"; }
log_warn() { echo -e "${YELLOW}[WARN] $1${NC}"; }
log_error() { echo -e "${RED}[ERROR] $1${NC}"; }

# 检查依赖
check_dependencies() {
    log_info "检查依赖..."
    
    # 检查 Rust
    if ! command -v rustc &> /dev/null; then
        log_error "Rust 未安装，请先安装 Rust"
        echo "  安装命令: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"
        exit 1
    fi
    log_ok "Rust: $(rustc --version)"
    
    # 检查 Cargo
    if ! command -v cargo &> /dev/null; then
        log_error "Cargo 未找到"
        exit 1
    fi
    log_ok "Cargo: $(cargo --version)"
    
    # 检查 Python3
    if ! command -v python3 &> /dev/null; then
        log_error "Python3 未安装"
        exit 1
    fi
    log_ok "Python3: $(python3 --version)"
    
    log_ok "依赖检查通过"
}

# 编译后端
build_backend() {
    log_info "编译后端..."
    cd "$BACKEND_DIR"
    
    if [ ! -f ".env" ]; then
        log_error ".env 文件不存在"
        exit 1
    fi
    
    log_info "执行 cargo build --release..."
    cargo build --release
    
    if [ $? -ne 0 ]; then
        log_error "编译失败"
        exit 1
    fi
    
    log_ok "后端编译成功"
}

# 启动后端
start_backend() {
    log_info "启动后端..."
    cd "$BACKEND_DIR"
    
    # 检查是否已在运行
    if pgrep -x "ITsys" > /dev/null; then
        log_warn "后端已在运行，先停止..."
        stop_backend
        sleep 2
    fi
    
    local exe_path="$BACKEND_DIR/target/release/ITsys"
    if [ ! -f "$exe_path" ]; then
        log_error "可执行文件不存在，请先编译"
        exit 1
    fi
    
    # 后台启动
    nohup "$exe_path" > "$LOG_DIR/backend.log" 2>&1 &
    sleep 3
    
    if pgrep -x "ITsys" > /dev/null; then
        local pid=$(pgrep -x "ITsys")
        log_ok "后端启动成功 (PID: $pid)"
        echo "$pid" > "$LOG_DIR/backend.pid"
    else
        log_error "后端启动失败，查看日志: $LOG_DIR/backend.log"
        exit 1
    fi
}

# 停止后端
stop_backend() {
    log_info "停止后端..."
    if pgrep -x "ITsys" > /dev/null; then
        pkill -x "ITsys"
        log_ok "后端已停止"
    else
        log_warn "后端未运行"
    fi
}

# 启动前端
start_frontend() {
    log_info "启动前端..."
    cd "$FRONTEND_DIR"
    
    # 检查是否已在运行
    if pgrep -f "start_front.py" > /dev/null; then
        log_warn "前端已在运行，先停止..."
        stop_frontend
        sleep 1
    fi
    
    if [ ! -f "start_front.py" ]; then
        log_error "start_front.py 不存在"
        exit 1
    fi
    
    # 后台启动
    nohup python3 start_front.py > "$LOG_DIR/frontend.log" 2>&1 &
    sleep 2
    
    local pid=$(pgrep -f "start_front.py" | head -1)
    if [ -n "$pid" ]; then
        log_ok "前端启动成功 (PID: $pid)"
        echo "$pid" > "$LOG_DIR/frontend.pid"
    else
        log_warn "前端可能启动失败，查看日志: $LOG_DIR/frontend.log"
    fi
}

# 停止前端
stop_frontend() {
    log_info "停止前端..."
    local pids=$(pgrep -f "start_front.py" || true)
    if [ -n "$pids" ]; then
        echo "$pids" | xargs kill -9 2>/dev/null || true
        log_ok "前端已停止"
    else
        log_warn "前端未运行"
    fi
}

# 停止所有服务
stop_all() {
    stop_backend
    stop_frontend
}

# 查看状态
show_status() {
    log_info "服务状态..."
    echo ""
    
    # 后端状态
    local backend_pid=$(pgrep -x "ITsys" || echo "")
    if [ -n "$backend_pid" ]; then
        log_ok "后端: 运行中 (PID: $backend_pid)"
    else
        log_warn "后端: 未运行"
    fi
    
    # 前端状态
    local frontend_pid=$(pgrep -f "start_front.py" | head -1 || echo "")
    if [ -n "$frontend_pid" ]; then
        log_ok "前端: 运行中 (PID: $frontend_pid)"
    else
        log_warn "前端: 未运行"
    fi
    
    # 测试 API
    echo ""
    log_info "测试 API..."
    if curl -s "http://$SERVER_IP:$BACKEND_PORT/api/health" > /dev/null 2>&1; then
        log_ok "后端 API: 正常"
    else
        log_warn "后端 API: 未响应"
    fi
    
    # MySQL 状态
    log_info "检查 MySQL..."
    if mysql -u root -p123456 -e "SELECT 'OK';" > /dev/null 2>&1; then
        log_ok "MySQL: 运行中"
    else
        log_warn "MySQL: 连接失败"
    fi
    
    echo ""
    echo "访问地址:"
    echo "  后端 API: http://$SERVER_IP:$BACKEND_PORT"
    echo "  前端:     http://$SERVER_IP:$FRONTEND_PORT"
}

# 查看日志
show_logs() {
    local service="${1:-backend}"
    local log_file="$LOG_DIR/${service}.log"
    
    if [ -f "$log_file" ]; then
        echo "=== $service 日志 (最后 50 行) ==="
        tail -n 50 "$log_file"
    else
        log_warn "日志文件不存在: $log_file"
    fi
}

# 创建必要目录
mkdir -p "$LOG_DIR"

# 显示帮助
show_help() {
    echo "ITsys 32.2 Master Server 部署脚本"
    echo ""
    echo "用法: $0 [选项]"
    echo ""
    echo "选项:"
    echo "  --build, -b      仅编译后端"
    echo "  --start, -s      启动所有服务"
    echo "  --stop           停止所有服务"
    echo "  --restart, -r    重启所有服务"
    echo "  --status         查看服务状态"
    echo "  --logs [service] 查看日志 (backend/frontend)"
    echo "  --help, -h       显示帮助"
    echo ""
    echo "默认: 完整部署 (编译 + 启动)"
}

# 主逻辑
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  ITsys 32.2 Master Server${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# 解析参数
case "${1:-}" in
    --build|-b)
        check_dependencies
        build_backend
        exit 0
        ;;
    --start|-s)
        start_backend
        start_frontend
        show_status
        exit 0
        ;;
    --stop)
        stop_all
        exit 0
        ;;
    --restart|-r)
        stop_all
        sleep 2
        check_dependencies
        start_backend
        start_frontend
        show_status
        exit 0
        ;;
    --status)
        show_status
        exit 0
        ;;
    --logs)
        show_logs "${2:-backend}"
        exit 0
        ;;
    --help|-h)
        show_help
        exit 0
        ;;
esac

# 默认：完整部署
check_dependencies
build_backend
stop_all
sleep 1
start_backend
start_frontend

echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  部署完成!${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""
show_status
