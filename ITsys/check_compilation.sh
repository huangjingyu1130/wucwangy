#!/bin/bash

# 编译检查脚本 - 用于验证代码修复
echo "开始检查 Rust 代码编译..."

cd ITsys/backend/rust

# 检查语法
echo "1. 检查语法错误..."
if command -v cargo &> /dev/null; then
    cargo check --all-targets
    if [ $? -eq 0 ]; then
        echo "✅ 语法检查通过"
    else
        echo "❌ 语法检查失败"
        exit 1
    fi
else
    echo "⚠️  cargo 未找到，跳过编译检查"
fi

# 检查格式
echo "2. 检查代码格式..."
if command -v cargo fmt &> /dev/null; then
    cargo fmt -- --check
    if [ $? -eq 0 ]; then
        echo "✅ 代码格式检查通过"
    else
        echo "⚠️  代码格式需要调整"
    fi
else
    echo "⚠️  cargo fmt 未找到，跳过格式检查"
fi

# 检查 Lint
echo "3. 检查 Lint..."
if command -v cargo clippy &> /dev/null; then
    cargo clippy --all-targets --all-features -- -D warnings
    if [ $? -eq 0 ]; then
        echo "✅ Clippy 检查通过"
    else
        echo "⚠️  Clippy 发现问题"
    fi
else
    echo "⚠️  cargo clippy 未找到，跳过 Lint 检查"
fi

echo "检查完成！"