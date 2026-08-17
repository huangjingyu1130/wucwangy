/**
 * ITsys 分类管理系统 - 分类管理模块
 */

class CategoryManager {
    constructor() {
        this.categories = [];
        this.filteredCategories = [];
        this.currentEditId = null;
        this.currentDeleteId = null;

        // 分页状态
        this.currentPage = 1;
        this.pageSize = 20;
        this.totalPages = 1;
        this.totalItems = 0;

        this.init();
    }

    /**
     * 初始化应用
     */
    async init() {
        this.bindEvents();
        await this.loadCategories();
        this.setupFilters();
        this.checkBackendConnection();
    }

    /**
     * 检查后端连接状态
     */
    async checkBackendConnection() {
        try {
            await apiClient.healthCheck();
            console.log('后端连接正常');
        } catch (error) {
            this.showToast('无法连接到后端服务，请确保后端服务已启动', 'error');
            console.error('后端连接失败:', error);
        }
    }

    /**
     * 绑定事件监听器
     */
    bindEvents() {
        // 头部按钮事件
        document.getElementById('addCategoryBtn').addEventListener('click', () => this.showAddModal());
        document.getElementById('refreshBtn').addEventListener('click', () => this.resetAndRefresh());

        // 筛选器事件
        document.getElementById('levelFilter').addEventListener('change', () => this.applyFilters());
        document.getElementById('parentFilter').addEventListener('change', () => this.applyFilters());
        document.getElementById('searchInput').addEventListener('input', () => this.applyFilters());

        // 模态框事件
        document.getElementById('categoryForm').addEventListener('submit', (e) => this.handleFormSubmit(e));
        document.getElementById('levelCode').addEventListener('change', () => this.updateParentOptions());
        document.getElementById('parentId').addEventListener('change', () => this.updateSymbolPreview());
        document.getElementById('symbolCode').addEventListener('input', () => this.updateSymbolPreview());

        // 删除确认事件
        document.getElementById('confirmDeleteBtn').addEventListener('click', () => this.confirmDelete());

        // 键盘事件
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.closeModal();
                this.closeDeleteModal();
                this.closeBreadcrumbModal();
            }
        });

        // 分页按钮
        document.getElementById('categoryPrevPage').addEventListener('click', () => this.prevPage());
        document.getElementById('categoryNextPage').addEventListener('click', () => this.nextPage());
        document.getElementById('categoryPageSizeSelect').addEventListener('change', (e) => {
  this.pageSize = parseInt(e.target.value);
  this.currentPage = 1;
  this.loadCategories(true);   // true → 强制重新拉数据
});

    
    }
resetAndRefresh() {
    // 1. 清空所有筛选框
    document.getElementById('searchInput').value = '';
    document.getElementById('levelFilter').value = '';
    document.getElementById('parentFilter').value = '';

    // 2. 重置分页
    this.currentPage = 1;
    this.pageSize = 20;
    document.getElementById('categoryPageSizeSelect').value = 20;

    // 3. 重新加载数据
    this.loadCategories();

    // 4. 提示用户
    this.showToast('已刷新并清除筛选', 'success');
}
    /**
     * 加载分类数据
     */

    async loadCategories(forceReload = false) {
  try {
    this.showLoading(true);

    // 强制重拉或第一次
    if (forceReload || this.categories.length === 0) {
      const all = await apiClient.getCategories();
      this.categories = all.filter(c => [21, 22, 30].includes(c.level_code));
      this.totalItems = this.categories.length;
    }

    // 重新计算分页
    this.totalPages = Math.ceil(this.totalItems / this.pageSize);
    this.currentPage = 1;
    this.renderPage();
    this.updateParentFilterOptions();
    this.updateStats();
    this.showLoading(false);
    this.showEmptyState(this.categories.length === 0);
  } catch (error) {
    this.showLoading(false);
    this.showToast(`加载分类失败: ${error.message}`, 'error');
  }
}

    /**
     * 渲染分类表格
     */
    renderCategories() {
        const tbody = document.getElementById('categoryTableBody');
        if (this.filteredCategories.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="8" class="text-center" style="padding: 2rem; color: var(--text-muted);">
                        <i class="fas fa-search"></i> 没有找到匹配的分类
                    </td>
                </tr>
            `;
            return;
        }

        tbody.innerHTML = this.filteredCategories.map(category => `
            <tr>
                <td>${category.id}</td>
                <td>${this.escapeHtml(category.name)}</td>
                <td>
                    <span class="level-badge level-${category.level_code}">
                        ${this.getLevelName(category.level_code)}
                    </span>
                </td>
                <td>
                    <span class="symbol-code">${this.escapeHtml(category.symbol_code)}</span>
                </td>
                <td>
                    <span class="full-symbol" onclick="categoryManager.showBreadcrumb(${category.id})">
                        ${this.escapeHtml(category.full_symbol)}
                    </span>
                </td>
                <td>${this.getParentName(category.parent_id)}</td>
                <td>${this.formatDateTime(category.updated_at)}</td>
                <td>
                    <div class="action-buttons">
                        <button class="action-btn btn-view" onclick="categoryManager.showBreadcrumb(${category.id})" title="查看路径">
                            <i class="fas fa-route"></i>
                        </button>
                        <button class="action-btn btn-edit" onclick="categoryManager.showEditModal(${category.id})" title="编辑">
                            <i class="fas fa-edit"></i>
                        </button>
                        <button class="action-btn btn-delete" onclick="categoryManager.showDeleteModal(${category.id})" title="删除">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `).join('');
    }

    /**
     * 更新分页控件显示
     */
    updatePagination() {
    const currentPageEl   = document.getElementById('categoryCurrentPage');
    const totalPagesEl    = document.getElementById('categoryTotalPages');
    const totalItemsEl    = document.getElementById('categoryTotalItems');

    if (currentPageEl) currentPageEl.textContent = this.currentPage;
    if (totalPagesEl)  totalPagesEl.textContent  = this.totalPages;
    if (totalItemsEl)  totalItemsEl.textContent  = this.totalItems;

    // 按钮状态
    document.getElementById('categoryPrevPage').disabled = this.currentPage === 1;
    document.getElementById('categoryNextPage').disabled = this.currentPage === this.totalPages;
}

    /**
     * 上一页
     */
    prevPage() {
        if (this.currentPage > 1) {
            this.currentPage--;
            this.renderPage();
        }
    }

    /**
     * 下一页
     */
    nextPage() {
        if (this.currentPage < this.totalPages) {
            this.currentPage++;
            this.renderPage();
        }
    }

    /**
     * 根据当前页码渲染当前页数据
     */
    renderPage() {
        const start = (this.currentPage - 1) * this.pageSize;
        const end = start + this.pageSize;
        this.filteredCategories = this.categories.slice(start, end);
        this.renderCategories();
        this.updatePagination();
    }

    /**
     * 应用筛选器
     */
    applyFilters() {
        const levelFilter = document.getElementById('levelFilter').value;
        const parentFilter = document.getElementById('parentFilter').value;
        const searchText = document.getElementById('searchInput').value.toLowerCase().trim();

        this.filteredCategories = this.categories.filter(category => {
            // 层级筛选
            if (levelFilter && category.level_code.toString() !== levelFilter) {
                return false;
            }

            // 父分类筛选
            if (parentFilter) {
                const parentId = parseInt(parentFilter);
                if (category.parent_id !== parentId) {
                    return false;
                }
            }

            // 搜索筛选
            if (searchText) {
                const searchFields = [
                    category.name,
                    category.symbol_code,
                    category.full_symbol
                ].map(field => (field || '').toLowerCase());
                
                if (!searchFields.some(field => field.includes(searchText))) {
                    return false;
                }
            }

            return true;
        });

        this.renderCategories();
        this.updateStats();
    }

    /**
     * 更新统计信息
     */
    updateStats() {
    document.getElementById('totalCount').textContent = this.categories.length;
document.getElementById('displayCount').textContent = this.filteredCategories.length;
}

    /**
     * 更新父分类筛选选项
     */
    updateParentFilterOptions() {
        const select = document.getElementById('parentFilter');
        const currentValue = select.value;
        
        // 清空现有选项（保留第一个"全部分类"选项）
        select.innerHTML = '<option value="">全部分类</option>';
        
        // 获取所有可能的父分类
        const parentCategories = this.categories.filter(cat => 
            this.categories.some(child => child.parent_id === cat.id)
        );
        
        parentCategories.forEach(category => {
            const option = document.createElement('option');
            option.value = category.id;
            option.textContent = `${category.name} (${category.full_symbol})`;
            select.appendChild(option);
        });
        
        // 恢复之前的选择
        if (currentValue) {
            select.value = currentValue;
        }
    }

    /**
     * 显示新增分类模态框
     */
    showAddModal() {
        this.currentEditId = null;
        document.getElementById('categoryModalTitle').innerHTML = '<i class="fas fa-plus"></i> 新增分类';
        document.getElementById('categorySubmitBtn').innerHTML = '<i class="fas fa-save"></i> 保存';
        
        // 重置表单
        document.getElementById('categoryForm').reset();
        document.getElementById('categoryId').value = '';
        document.getElementById('fullSymbolPreview').style.display = 'none';
        
        // 更新父分类选项
        this.updateParentOptions();
        
        this.showModal();
    }

    /**
     * 显示编辑分类模态框
     */
    async showEditModal(id) {
        try {
            this.currentEditId = id;
            document.getElementById('categoryModalTitle').innerHTML = '<i class="fas fa-edit"></i> 编辑分类';
            document.getElementById('categorySubmitBtn').innerHTML = '<i class="fas fa-save"></i> 更新';
            
            // 获取分类详情
            const category = await apiClient.getCategory(id);
            
            // 填充表单
            document.getElementById('categoryId').value = category.id;
            document.getElementById('categoryName').value = category.name;
            document.getElementById('levelCode').value = category.level_code;
            document.getElementById('symbolCode').value = category.symbol_code;
            
            // 更新父分类选项
            await this.updateParentOptions();
            
            // 设置父分类
            document.getElementById('parentId').value = category.parent_id || '';
            
            // 显示当前完整符号
            this.updateSymbolPreview();
            
            this.showModal();
        } catch (error) {
            this.showToast(`获取分类详情失败: ${error.message}`, 'error');
        }
    }

    /**
     * 显示删除确认模态框
     */
    showDeleteModal(id) {
        const category = this.categories.find(cat => cat.id === id);
        if (!category) return;
        
        this.currentDeleteId = id;
        document.getElementById('deleteItemName').textContent = category.name;
        document.getElementById('deleteModal').classList.add('show');
    }

    /**
     * 显示面包屑导航
     */
    async showBreadcrumb(id) {
        try {
            const breadcrumbData = await apiClient.getCategoryBreadcrumb(id);
            const container = document.getElementById('breadcrumbContainer');
            
            if (breadcrumbData.path && breadcrumbData.path.length > 0) {
                container.innerHTML = `
                    <div class="breadcrumb">
                        ${breadcrumbData.path.map((item, index) => `
                            <div class="breadcrumb-item">
                                <strong>${this.escapeHtml(item.name)}</strong>
                                <small>(ID: ${item.id})</small>
                            </div>
                            ${index < breadcrumbData.path.length - 1 ? '<span class="breadcrumb-separator"><i class="fas fa-chevron-right"></i></span>' : ''}
                        `).join('')}
                    </div>
                `;
            } else {
                container.innerHTML = '<p class="text-muted">无路径信息</p>';
            }
            
            document.getElementById('breadcrumbModal').classList.add('show');
        } catch (error) {
            this.showToast(`获取路径失败: ${error.message}`, 'error');
        }
    }

    /**
     * 处理表单提交
     */
    async handleFormSubmit(e) {
        e.preventDefault();
        
        const formData = {
            name: document.getElementById('categoryName').value.trim(),
            level_code: parseInt(document.getElementById('levelCode').value),
            symbol_code: document.getElementById('symbolCode').value.trim(),
            parent_id: document.getElementById('parentId').value ? parseInt(document.getElementById('parentId').value) : null
        };

        // 基础验证
        if (!formData.name) {
            this.showToast('分类名称不能为空', 'warning');
            return;
        }
        if (!formData.level_code) {
            this.showToast('层级代码不能为空', 'warning');
            return;
        }
        if (!formData.symbol_code) {
            this.showToast('分类符号不能为空', 'warning');
            return;
        }

        // 层级规则验证
        // 一级分类验证
        if (formData.parent_id === null) {
            if (formData.level_code !== 21) {
                this.showToast('一级分类的 level_code 必须为 21（没有父级）', 'error');
                return;
            }
        } else {
            // 非一级分类需要验证父类存在和层级关系
            try {
                const parentCategory = await apiClient.getCategory(formData.parent_id);
                
                // 验证层级关系
                const validTransitions = {
                    21: [22],    // 一级分类(21)的子分类必须是二级(22)
                    22: [30],    // 二级分类(22)的子分类必须是三级(30)
                    30: []       // 三级分类(30)不能有子分类
                };

                if (!validTransitions[parentCategory.level_code].includes(formData.level_code)) {
                    this.showToast(
                        `层级关系错误：父类level_code=${parentCategory.level_code}, 当前level_code=${formData.level_code} 不匹配。允许的层级: 21→22→30`, 
                        'error'
                    );
                    return;
                }
            } catch (error) {
                this.showToast('父类不存在', 'error');
                return;
            }
        }

        // 检查同父同symbol重复
        try {
            const isDuplicate = await apiClient.checkSymbolDuplicate(
                formData.parent_id, 
                formData.symbol_code, 
                this.currentEditId
            );
            if (isDuplicate) {
                this.showToast('重复的分类符号(同父)', 'error');
                return;
            }
        } catch (error) {
            this.showToast(`验证失败: ${error.message}`, 'error');
            return;
        }

        try {
            if (this.currentEditId) {
                // 更新分类
                await apiClient.updateCategory(this.currentEditId, formData);
                this.showToast('分类更新成功', 'success');
            } else {
                // 创建分类
                await apiClient.createCategory(formData);
                this.showToast('分类创建成功', 'success');
            }
            
            this.closeModal();
            await this.loadCategories(true);
        } catch (error) {
            this.showToast(`操作失败: ${error.message}`, 'error');
        }
    }

    /**
     * 确认删除
     */
    async confirmDelete() {
        if (!this.currentDeleteId) return;
        
        try {
            // 检查是否有子分类
            const hasChildren = this.categories.some(cat => cat.parent_id === this.currentDeleteId);
            if (hasChildren) {
                this.showToast('存在子类，无法删除', 'error');
                this.closeDeleteModal();
                return;
            }
            
            await apiClient.deleteCategory(this.currentDeleteId);
            this.showToast('分类删除成功', 'success');
            this.closeDeleteModal();
            await this.loadCategories(true);
        } catch (error) {
            this.showToast(`删除失败: ${error.message}`, 'error');
        }
    }

    /**
     * 更新父分类选项
     */
    async updateParentOptions() {
        const levelCode = parseInt(document.getElementById('levelCode').value);
        const parentSelect = document.getElementById('parentId');
        const currentValue = parentSelect.value;
        
        // 清空选项
        parentSelect.innerHTML = '<option value="">无父分类（顶级分类）</option>';
        
        // 根据层级代码显示不同的父分类选项
        let validParentLevelCodes = [];
        switch (levelCode) {
            case 21:
                // 一级分类不能有父分类
                parentSelect.disabled = true;
                break;
            case 22:
                // 二级分类的父分类必须是一级分类(21)
                validParentLevelCodes = [21];
                parentSelect.disabled = false;
                break;
            case 30:
                // 三级分类的父分类必须是二级分类(22)
                validParentLevelCodes = [22];
                parentSelect.disabled = false;
                break;
            default:
                parentSelect.disabled = true;
                return;
        }
        
        if (validParentLevelCodes.length > 0) {
            try {
                // 筛选符合条件的父分类
                const validParents = this.categories.filter(cat => 
                    validParentLevelCodes.includes(cat.level_code)
                );
                
                validParents.forEach(parent => {
                    const option = document.createElement('option');
                    option.value = parent.id;
                    option.textContent = `${parent.name} (${parent.full_symbol})`;
                    parentSelect.appendChild(option);
                });
                
                // 恢复之前的选择
                if (currentValue) {
                    parentSelect.value = currentValue;
                }
            } catch (error) {
                console.error('更新父分类选项失败:', error);
            }
        }
        
        this.updateSymbolPreview();
    }

    /**
     * 更新符号预览
     */
    async updateSymbolPreview() {
        const parentId = document.getElementById('parentId').value;
        const symbolCode = document.getElementById('symbolCode').value.trim();
        const previewDiv = document.getElementById('fullSymbolPreview');
        const previewText = document.getElementById('symbolPreviewText');
        
        if (!symbolCode) {
            previewDiv.style.display = 'none';
            return;
        }
        
        try {
            let fullSymbol = symbolCode;
            
            if (parentId) {
                const parent = await apiClient.getCategory(parentId);
                const separator = parent.level_code === 21 ? '' : '-';
                fullSymbol = `${parent.full_symbol}${separator}${symbolCode}`;
            }
            
            previewText.textContent = fullSymbol;
            previewDiv.style.display = 'block';
        } catch (error) {
            previewDiv.style.display = 'none';
        }
    }

    /**
     * 显示/隐藏加载状态
     */
    showLoading(show) {
    const spinner = document.getElementById('categoryLoadingSpinner');
    const table = document.getElementById('categoryTable');
    if (!spinner || !table) return;

    if (show) {
        spinner.style.display = 'flex';
        table.style.opacity = '0.5';
    } else {
        spinner.style.display = 'none';
        table.style.opacity = '1';
    }
}

showEmptyState(show) {
    const emptyState = document.getElementById('categoryEmptyState');
    const table = document.getElementById('categoryTable');
    if (!emptyState || !table) return;

    if (show) {
        emptyState.style.display = 'flex';
        table.style.display = 'none';
    } else {
        emptyState.style.display = 'none';
        table.style.display = 'table';
    }
}

    /**
     * 显示模态框
     */
    showModal() {
        document.getElementById('categoryModal').classList.add('show');
        document.body.style.overflow = 'hidden';
    }

    /**
     * 关闭模态框
     */
    closeModal() {
        document.getElementById('categoryModal').classList.remove('show');
        document.body.style.overflow = '';
        this.currentEditId = null;
    }

    /**
     * 关闭删除确认模态框
     */
    closeDeleteModal() {
        document.getElementById('deleteModal').classList.remove('show');
        this.currentDeleteId = null;
    }

    /**
     * 关闭面包屑模态框
     */
    closeBreadcrumbModal() {
        document.getElementById('breadcrumbModal').classList.remove('show');
    }

    /**
     * 显示消息提示
     */
    showToast(message, type = 'info') {
        const toast = document.getElementById('toast');
        const icon = toast.querySelector('.toast-icon');
        const messageSpan = toast.querySelector('.toast-message');
        
        // 设置图标
        const icons = {
            success: 'fas fa-check-circle',
            error: 'fas fa-exclamation-circle',
            warning: 'fas fa-exclamation-triangle',
            info: 'fas fa-info-circle'
        };
        
        icon.className = `toast-icon ${icons[type] || icons.info}`;
        messageSpan.textContent = message;
        
        // 设置样式类
        toast.className = `toast ${type}`;
        toast.classList.add('show');
        
        // 自动隐藏
        setTimeout(() => {
            toast.classList.remove('show');
        }, 4000);
    }

    /**
     * 设置筛选器
     */
    setupFilters() {
        // 初始化层级筛选器选项
        const levelFilter = document.getElementById('levelFilter');
        levelFilter.innerHTML = `
            <option value="">所有层级</option>
            <option value="21">一级分类 (21)</option>
            <option value="22">二级分类 (22)</option>
            <option value="30">三级分类 (30)</option>
        `;
    }

    // ==================== 工具方法 ====================

    /**
     * 获取层级名称
     */
    getLevelName(levelCode) {
        const levelNames = {
            21: '一级分类 (21)',
            22: '二级分类 (22)',
            30: '三级分类 (30)'
        };
        return levelNames[levelCode] || `未知 (${levelCode})`;
    }

    /**
     * 获取父分类名称
     */
    getParentName(parentId) {
        if (!parentId) return '<span class="text-muted">无</span>';
        
        const parent = this.categories.find(cat => cat.id === parentId);
        return parent ? this.escapeHtml(parent.name) : '<span class="text-muted">未知</span>';
    }

    /**
     * 格式化日期时间
     */
    formatDateTime(dateString) {
        if (!dateString) return '<span class="text-muted">-</span>';
        
        try {
            const date = new Date(dateString);
            return date.toLocaleString('zh-CN', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit'
            });
        } catch (error) {
            return '<span class="text-muted">-</span>';
        }
    }

    /**
     * HTML转义
     */
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
}

// 全局函数（供HTML中的onclick使用）
window.showAddModal = () => categoryManager.showAddModal();
window.closeModal = () => categoryManager.closeModal();
window.closeDeleteModal = () => categoryManager.closeDeleteModal();
window.closeBreadcrumbModal = () => categoryManager.closeBreadcrumbModal();

// 初始化应用
document.addEventListener('DOMContentLoaded', () => {
    window.categoryManager = new CategoryManager();
});
