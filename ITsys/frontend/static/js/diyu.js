/**
 * ITsys 地域管理系统 - 地域管理模块
 */

class RegionManager {
    constructor() {
        // 检查当前页面是否是地域管理页面（关键修改！）
        if (!document.getElementById('regionTableBody')) {
            console.log('RegionManager: 当前不是地域管理页面，跳过初始化');
            return;  // 不在地域页面，直接退出，不执行后续代码
        }

        this.regions = [];
        this.filteredRegions = [];
        this.currentEditId = null;
        this.currentDeleteId = null;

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
        await this.loadRegions();
        this.setupFilters();
        this.checkBackendConnection();
    }

    /**
     * 检查后端连接状态（地域服务健康检查）
     */
    async checkBackendConnection() {
        try {
            const healthStatus = await apiClient.checkRegionHealth();
            console.log('地域服务状态:', healthStatus);
        } catch (error) {
            this.showToast('无法连接到地域服务，请确保服务已启动', 'error');
            console.error('地域服务连接失败:', error);
        }
    }

    /**
     * 绑定事件监听器
     */
    bindEvents() {
        // 如果不在地域页面，不绑定任何事件（关键修改！）
    if (!document.getElementById('regionTableBody')) {
        return;
    }
        // 头部按钮事件
        document.getElementById('addRegionBtn').addEventListener('click', () => this.showAddModal());
        document.getElementById('refreshBtn').addEventListener('click', () => this.loadRegions());

        // 筛选器事件
        document.getElementById('regionStatusFilter').addEventListener('change', () => this.applyFilters());
        document.getElementById('regionSearchInput').addEventListener('input', () => this.applyFilters());

        // 模态框事件
        document.getElementById('regionForm').addEventListener('submit', (e) => this.handleFormSubmit(e));

        // 删除确认事件
        document.getElementById('confirmDeleteBtn').addEventListener('click', () => this.confirmDelete());

        // 键盘事件
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.closeModal();
                this.closeDeleteModal();
            }
        });

        // 分页按钮
        document.getElementById('regionPrevPage').addEventListener('click', () => this.prevPage());
        document.getElementById('regionNextPage').addEventListener('click', () => this.nextPage());
        document.getElementById('regionPageSizeSelect').addEventListener('change', (e) => {
            this.pageSize = parseInt(e.target.value);
            this.currentPage = 1;
            this.totalPages = Math.ceil(this.regions.length / this.pageSize);
            this.renderPage();
        });

    
    }

    /**
     * 加载地域数据
     */

    async loadRegions() {
    try {
        this.showLoading(true);
        const regions = await apiClient.getRegions();
        this.regions = regions || []; // 确保即使为空也正常处理
        this.totalItems = this.regions.length;
        this.totalPages = Math.ceil(this.totalItems / this.pageSize);
        this.currentPage = 1; // 重置到第一页
        this.renderPage();
        this.updateStats();
        this.showLoading(false);
        this.showEmptyState(this.regions.length === 0);
    } catch (error) {
        this.showLoading(false);
        this.showToast(`加载地域失败: ${error.message}`, 'error');
    }
}

    /**
     * 渲染地域表格
     */
    renderRegions() {
        const tbody = document.getElementById('regionTableBody');
        if (this.filteredRegions.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="7" class="text-center" style="padding: 2rem; color: var(--text-muted);">
                        <i class="fas fa-search"></i> 没有找到匹配的地域
                    </td>
                </tr>
            `;
            return;
        }

        tbody.innerHTML = this.filteredRegions.map(region => `
            <tr>
                <td>${region.id}</td>
                <td>${this.escapeHtml(region.region_code)}</td>
                <td>${this.escapeHtml(region.region_name)}</td>
                <td>
                    <span class="status-badge status-${region.status}">
                        ${region.status === 1 ? '启用' : '停用'}
                    </span>
                </td>
                <td>${region.sort_order || '-'}</td>
                <td>${this.formatDateTime(region.updated_at)}</td>
                <td>
                    <div class="action-buttons">
                        <button class="action-btn btn-edit" onclick="regionManager.showEditModal(${region.id})" title="编辑">
                            <i class="fas fa-edit"></i>
                        </button>
                        <button class="action-btn btn-delete" onclick="regionManager.showDeleteModal(${region.id})" title="删除">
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
        const currentPageEl = document.getElementById('currentPage');
        const totalPagesEl = document.getElementById('totalPages');
        const totalItemsEl = document.getElementById('totalItems');

        if (currentPageEl) currentPageEl.textContent = this.currentPage;
        if (totalPagesEl) totalPagesEl.textContent = this.totalPages;
        if (totalItemsEl) totalItemsEl.textContent = this.totalItems;

        // 按钮状态
        document.getElementById('regionPrevPage').disabled = this.currentPage === 1;
        document.getElementById('regionNextPage').disabled = this.currentPage === this.totalPages;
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
        this.filteredRegions = this.regions.slice(start, end);
        this.renderRegions();
        this.updatePagination();
    }

    /**
     * 应用筛选器
     */
    applyFilters() {
    const statusFilter = document.getElementById('regionStatusFilter').value;
    const searchText = document.getElementById('regionSearchInput').value.toLowerCase().trim();

    this.filteredRegions = this.regions.filter(region => {
        if (statusFilter && region.status.toString() !== statusFilter) {
            return false;
        }
        if (searchText) {
            const matchesCode = region.region_code.toLowerCase().includes(searchText);
            const matchesName = region.region_name.toLowerCase().includes(searchText);
            if (!matchesCode && !matchesName) {
                return false;
            }
        }
        return true;
    });

    this.renderRegions();
    this.updateStats();
}

    /**
     * 更新统计信息
     */
    updateStats() {
    document.getElementById('regionTotalCount').textContent   = this.regions.length;
    document.getElementById('regionDisplayCount').textContent = this.filteredRegions.length;
}

    /**
     * 显示新增地域模态框
     */
    showAddModal() {
        this.currentEditId = null;
        document.getElementById('regionModalTitle').innerHTML = '<i class="fas fa-plus"></i> 新增地域';
        document.getElementById('regionSubmitBtn').innerHTML = '<i class="fas fa-save"></i> 保存';
        
        // 重置表单
        document.getElementById('regionForm').reset();
        document.getElementById('regionId').value = '';
        
        // 移除只读属性（新增时可以编辑地域代码）
        const regionCodeInput = document.getElementById('regionCode');
        regionCodeInput.removeAttribute('readonly');
        regionCodeInput.style.backgroundColor = '';
        
        this.showModal();
    }

    /**
     * 显示编辑地域模态框
     */
    async showEditModal(id) {
        try {
            this.currentEditId = id;
            document.getElementById('regionModalTitle').innerHTML = '<i class="fas fa-edit"></i> 编辑地域';
            document.getElementById('regionSubmitBtn').innerHTML = '<i class="fas fa-save"></i> 更新';
            
            // 获取地域详情
            const region = await apiClient.getRegion(id);
            
            // 填充表单
            document.getElementById('regionId').value = region.id;
            document.getElementById('regionCode').value = region.region_code;
            // 移除只读属性，编辑时也可以修改地域代码
            document.getElementById('regionCode').removeAttribute('readonly');
            document.getElementById('regionCode').style.backgroundColor = '';
            document.getElementById('regionName').value = region.region_name;
            document.getElementById('regionSortOrder').value = region.sort_order || '';
            document.getElementById('regionNotes').value = region.notes || '';
            document.getElementById('regionStatus').value = region.status;
            
            this.showModal();
        } catch (error) {
            this.showToast(`获取地域详情失败: ${error.message}`, 'error');
        }
    }

    /**
     * 显示删除确认模态框
     */
    showDeleteModal(id) {
        const region = this.regions.find(reg => reg.id === id);
        if (!region) return;
        
        this.currentDeleteId = id;
        document.getElementById('deleteItemName').textContent = `${region.region_code} ${region.region_name}`;
        document.getElementById('deleteModal').classList.add('show');
    }

    /**
     * 处理表单提交
     */
    async handleFormSubmit(e) {
        e.preventDefault();
        
        const formData = {
            region_code: document.getElementById('regionCode').value.trim(),
            region_name: document.getElementById('regionName').value.trim(),
            sort_order: document.getElementById('regionSortOrder').value.trim() ? parseInt(document.getElementById('regionSortOrder').value) : null,
            notes: document.getElementById('regionNotes').value.trim() || null,
            status: parseInt(document.getElementById('regionStatus').value)
        };

        // 基础验证（新增时验证必填项）
        if (!this.currentEditId) {
            if (!formData.region_code) {
                this.showToast('地域代码不能为空', 'warning');
                return;
            }
            if (!formData.region_name) {
                this.showToast('地域名称不能为空', 'warning');
                return;
            }
        }

        try {
            if (this.currentEditId) {
                // 更新地域
                await apiClient.updateRegion(this.currentEditId, formData);
                this.showToast('地域更新成功', 'success');
            } else {
                // 创建地域 - 检查代码重复
                const codeExists = this.regions.some(reg => reg.region_code === formData.region_code);
                if (codeExists) {
                    this.showToast(`地域代码 ${formData.region_code} 已存在`, 'error');
                    return;
                }
                
                await apiClient.createRegion(formData);
                this.showToast('地域创建成功', 'success');
            }
            
            this.closeModal();
            await this.loadRegions();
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
            // 调用API删除地域
            const result = await apiClient.deleteRegion(this.currentDeleteId);
            this.showToast('地域删除成功', 'success');
            this.closeDeleteModal();
            await this.loadRegions();
        } catch (error) {
            this.showToast(`删除失败: ${error.message}`, 'error');
        }
    }

    /**
     * 显示/隐藏加载状态
     */
    showLoading(show) {
    const spinner = document.getElementById('regionLoadingSpinner');
    const table = document.getElementById('regionTable');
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
    const emptyState = document.getElementById('regionEmptyState');
    const table = document.getElementById('regionTable');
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
        document.getElementById('regionModal').classList.add('show');
        document.body.style.overflow = 'hidden';
    }

    /**
     * 关闭模态框
     */
    closeModal() {
        document.getElementById('regionModal').classList.remove('show');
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
        // 初始化状态筛选器选项
        const statusFilter = document.getElementById('statusFilter');
        statusFilter.innerHTML = `
            <option value="">所有状态</option>
            <option value="1">启用</option>
            <option value="0">停用</option>
        `;
    }

    // ==================== 工具方法 ====================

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
window.showAddModal = () => {
    if (window.regionManager) window.regionManager.showAddModal();
};
window.closeModal = () => {
    if (window.regionManager) window.regionManager.closeModal();
};
window.closeDeleteModal = () => {
    if (window.regionManager) window.regionManager.closeDeleteModal();
};

// 初始化应用
document.addEventListener('DOMContentLoaded', () => {
    // 只在地域页面创建实例（关键！）
    if (document.getElementById('regionTableBody')) {
        window.regionManager = new RegionManager();
    }
});
