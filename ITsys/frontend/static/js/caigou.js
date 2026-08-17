/**
 * ITsys 采购申请系统 - 主应用逻辑
 * 基于最新接口文档v1.1完整适配
 */
console.log('apiClient 是否已存在:', window.apiClient);
class PurchaseManager {
    constructor() {
        // 数据存储
        this.purchaseOrders = [];
        this.filteredOrders = [];
        this.skuCatalog = []; // SKU目录缓存
        this.currentEditId = null; // 当前编辑的采购申请ID
        this.currentDeleteId = null; // 当前删除的采购申请ID
        this.currentLockId = null; // 当前修改锁定状态的采购单ID
        this.imageUploadComponent = null; // 图片上传组件实例
        
        
        // 分页参数
        this.currentPage = 1;
        this.pageSize = 20;
        this.totalPages = 1;
        this.totalItems = 0;
        
        // 采购状态映射（完整包含所有状态）
        this.statusMap = {
            'pending': '待审批',
            'in_progress': '正在采购',
            'purchased': '已采购',
            'in_transit': '运输中',
            'received': '已入库'
        };

        this.statusReverseMap = {
            '待审批': 'pending',
            '正在采购': 'in_progress',
            '已采购': 'purchased',
            '运输中': 'in_transit',
            '已入库': 'received'
        };
        
        // 锁定状态映射
        this.lockStatusMap = {
            0: '未锁定',
            1: '锁定1级(禁止删除)',
            2: '锁定2级(禁止更改删除)'
        };
         // 【新增】采购类型映射（添加在这里）
    this.purchaseTypeMap = {
        0: '普通采购',
        1: '淘宝采购',
        2: '1688采购'
    };
    
    // 【新增】采购类型样式类（添加在这里）
    this.purchaseTypeClassMap = {
        0: 'type-normal',     // 灰色
        1: 'type-taobao',     // 橙色
        2: 'type-1688'        // 蓝色
    };
        // 初始化应用
        this.init();
    }

    /**
     * 初始化：绑定事件、加载数据、检查服务
     */
    async init() {
        if (this._initialized) return;
        this._initialized = true;
        this.bindEvents();
        await Promise.all([
            this.loadSkuCatalog(),
            this.loadPurchaseOrders()
        ]);
        this.setupFilters();
        this.checkBackendConnection();
        this.initAutocomplete('skuCodeInput', 'skuAutocompleteList', this.skuCatalog, 'sku_code');
        this.fillApplicantFromFeishu();
    }

    /**
     * 从飞书获取当前用户信息并填充采购申请人
     */
    async fillApplicantFromFeishu() {
        // 如果还未鉴权，先触发鉴权
        if (!window.feishuJsapiReady && typeof feishuJsapiAuth === 'function') {
            console.log('触发飞书鉴权...');
            try {
                await feishuJsapiAuth();
                console.log('鉴权完成');
                // 等待用户信息获取
                await new Promise(r => setTimeout(r, 1500));
            } catch (e) {
                console.warn('鉴权失败:', e);
            }
        }
        
        // 等待 getFeishuUserInfo 函数准备就绪
        if (typeof getFeishuUserInfo !== 'function') {
            console.log('getFeishuUserInfo 尚未加载，等待中...');
            await new Promise(r => setTimeout(r, 500));
        }
        
        console.log('fillApplicantFromFeishu called, getFeishuUserInfo exists:', typeof getFeishuUserInfo === 'function');
        console.log('feishuJsapiReady:', window.feishuJsapiReady);
        console.log('feishuUserInfo:', window.feishuUserInfo);
        
        // 获取用户名，增加重试机制
        let userName = '';
        let retryCount = 0;
        const maxRetries = 3;
        
        while (!userName && retryCount < maxRetries) {
            try {
                if (typeof getFeishuUserInfo === 'function') {
                    console.log('开始获取飞书用户信息 (尝试 ' + (retryCount + 1) + ')...');
                    const userInfo = await getFeishuUserInfo();
                    console.log('获取到的用户信息:', userInfo);
                    userName = userInfo?.name || userInfo?.userName || userInfo?.data?.name || '';
                } else {
                    console.log('getFeishuUserInfo 函数不存在');
                    break;
                }
            } catch (e) {
                console.warn('获取飞书用户信息失败:', e);
            }
            
            if (!userName && retryCount < maxRetries - 1) {
                await new Promise(r => setTimeout(r, 800));
            }
            retryCount++;
        }
        
        // 如果飞书获取失败，尝试从 localStorage 获取已保存的用户信息
        if (!userName) {
            console.log('飞书获取失败，尝试从 localStorage 获取...');
            try {
                const savedUser = localStorage.getItem('feishu_user');
                if (savedUser) {
                    const userObj = JSON.parse(savedUser);
                    userName = userObj?.real_name || userObj?.name || userObj?.username || '';
                    console.log('从 localStorage 获取到用户名:', userName);
                }
            } catch (e) {
                console.warn('从 localStorage 获取用户信息失败:', e);
            }
        }
        
        if (!userName) {
            console.log('获取飞书用户名失败，已尝试' + maxRetries + '次');
            return;
        }
        
        const applicantInput = document.getElementById('requestedBy');
        console.log('申请人输入框:', applicantInput);
        if (applicantInput && (!applicantInput.value || !applicantInput.value.trim())) {
            applicantInput.value = userName;
            console.log('已自动填充采购申请人:', userName);
        }
    }

    /* 更新底部分页控件 */
    updatePagination() {
        const cur = document.getElementById('currentPage');
        const tot = document.getElementById('totalPages');
        const sum = document.getElementById('totalItems');
        if (cur) cur.textContent = this.currentPage;
        if (tot) tot.textContent = this.totalPages;
        if (sum) sum.textContent = this.totalItems;

        document.getElementById('prevPage').disabled = this.currentPage === 1;
        document.getElementById('nextPage').disabled = this.currentPage === this.totalPages;
    }

   /* 上一页 */
prevPage() {
  if (this.currentPage > 1) {
    this.loadPurchaseOrders(this.getFilterParams(), this.currentPage - 1);
  }
}

/* 下一页 */
nextPage() {
  if (this.currentPage < this.totalPages) {
    this.loadPurchaseOrders(this.getFilterParams(), this.currentPage + 1);
  }
}

   /* 分页渲染 */
renderPage() {
  // 后端已经给好当前页数据，直接渲染
  this.renderPurchaseOrders();
  this.updatePagination();
}

    /**
     * 检查后端服务连接状态
     */
    async checkBackendConnection() {
        try {
            const response = await window.apiClient.purchaseHealthCheck();
            if (response === 'purchase order service ok') {
                console.log('采购申请服务连接正常');
            }
        } catch (error) {
            this.showToast('无法连接到采购申请服务，请确保服务已启动', 'error');
        }
    }


    bindEvents() {
    // 头部按钮事件 - 使用 cloneNode 防止重复绑定
    const bindButton = (id, handler) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        // 克隆替换，彻底清除旧事件
        const newBtn = btn.cloneNode(true);
        btn.parentNode.replaceChild(newBtn, btn);
        newBtn.addEventListener('click', handler);
    };

    bindButton('addPurchaseBtn', () => this.showAddModal());
    bindButton('importExcelBtn', () => this.showImportExcelModal());
    bindButton('batchUpdateStatusBtn', () => this.showBatchUpdateModal());
    bindButton('refreshBtn', () => this.refreshData());

    // 筛选器事件
    ['statusFilter', 'lockStatusFilter', 'startDateFilter', 'endDateFilter', 'purchaseTypeFilter']
        .forEach(id => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('change', () => this.applyFilters());
        });

    // 搜索框防抖 - 支持实时模糊搜索
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        let timer;
        searchInput.addEventListener('input', () => {
            clearTimeout(timer);
            timer = setTimeout(() => this.applyFilters(), 300);
        });
    }

    // 表单提交
    const form = document.getElementById('purchaseForm');
    if (form) form.addEventListener('submit', (e) => this.handleFormSubmit(e));

    // 金额计算
    ['quantity', 'unitPrice'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', () => this.updateTotalAmount());
    });

    // 确认按钮
    document.getElementById('confirmDeleteBtn')?.addEventListener('click', () => this.confirmDelete());
    document.getElementById('confirmBatchUpdateBtn')?.addEventListener('click', () => this.confirmBatchUpdate());
    document.getElementById('confirmLockStatusBtn')?.addEventListener('click', () => this.confirmLockStatusUpdate());

    // 键盘事件
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.closeAllModals();
    });

    // 分页
    document.getElementById('prevPage')?.addEventListener('click', () => this.prevPage());
    document.getElementById('nextPage')?.addEventListener('click', () => this.nextPage());
    document.getElementById('pageSizeSelect')?.addEventListener('change', (e) => {
        this.pageSize = parseInt(e.target.value);
        this.currentPage = 1;
        this.loadPurchaseOrders(this.getFilterParams());
    });

    // SKU 选择
    document.getElementById('skuCode')?.addEventListener('change', (e) => {
        this.onSkuCodeChange(e.target.value);
        this.updateTotalAmount();
    });

    // SKU 筛选自动完成
    const skuFilterInput = document.getElementById('skuFilterInput');
    if (skuFilterInput) {
        skuFilterInput.addEventListener('input', (e) => this.onSkuFilterInput(e.target.value));
        document.addEventListener('click', (e) => {
            if (!e.target.closest('#skuFilterInput')) {
                const list = document.getElementById('skuFilterAutocomplete');
                if (list) list.style.display = 'none';
            }
        });
    }
}

onSkuFilterInput(keyword) {
    const box = document.getElementById('skuFilterAutocomplete');
    const hidden = document.getElementById('skuFilter');
    if (!keyword) {
        box.style.display = 'none';
        hidden.value = '';
        this.applyFilters();          // 恢复无 SKU 筛选
        return;
    }

    keyword = keyword.toLowerCase();
    // 从缓存里模糊匹配
    const hits = this.skuCatalog.filter(s =>
        s.sku_code.toLowerCase().includes(keyword) ||
        s.name.toLowerCase().includes(keyword)
    ).slice(0, 15);

    if (hits.length === 0) {
        box.style.display = 'none';
        return;
    }

    box.innerHTML = hits.map((s, idx) =>
        `<div class="autocomplete-item" data-code="${s.sku_code}">${s.sku_code} - ${s.name}</div>`
    ).join('');
    box.style.display = 'block';

    // 点击某一项
    box.querySelectorAll('.autocomplete-item').forEach((el, idx) => {
        el.addEventListener('mousedown', (e) => {
            e.preventDefault();   // 防止 input 失焦
            const code = el.dataset.code;
            document.getElementById('skuFilterInput').value = code;
            hidden.value = code;  // 真正传给接口的值
            box.style.display = 'none';
            this.applyFilters();  // 立即筛选
        });
    });
}
/**
 * 通用实时模糊下拉
 * @param {string} inputId      输入框 ID
 * @param {string} listId       下拉容器 ID
 * @param {Array}  dataList     待搜索数组
 * @param {string} field        要匹配的字段名
 */
initAutocomplete(inputId, listId, dataList, field) {
    const input = document.getElementById(inputId);
    const list  = document.getElementById(listId);
    if (!input || !list) return;

    input.addEventListener('input', () => {
        const key = input.value.trim().toLowerCase();
        list.innerHTML = '';
        if (!key) { list.style.display = 'none'; return; }

        // 模糊 + 去重 + 最多 15 条
        const hits = [...new Set(
            dataList.filter(i =>
                i[field].toLowerCase().includes(key) ||
                (i.name && i.name.toLowerCase().includes(key))
            ).map(i => i[field])
        )].slice(0, 15);

        if (!hits.length) { list.style.display = 'none'; return; }

        list.style.display = 'block';
        hits.forEach(text => {
            const div = document.createElement('div');
            div.className = 'autocomplete-item';
            const sku = dataList.find(i => i[field] === text);
    div.textContent = `${text} - ${sku ? sku.name : ''}`;
            div.addEventListener('mousedown', (e) => {
                e.preventDefault();               // 防止 input 失焦
                input.value  = text;              // 输入框显示
                document.getElementById('skuCode').value = text; // 隐藏域真正值
                list.style.display = 'none';
                this.onSkuCodeChange(text);       // ★★★ 关键：继续触发单价填充
            });
            list.appendChild(div);
        });
    });

    // 点外部关闭
    document.addEventListener('click', e => {
        if (!input.contains(e.target) && !list.contains(e.target)) {
            list.style.display = 'none';
        }
    });
}
   /**
 * 加载采购申请数据（后端真分页）
 * @param {Object} filters   当前筛选条件
 * @param {number} gotoPage  要去的页码，默认 this.currentPage
 */
async loadPurchaseOrders(filters = {}, gotoPage = this.currentPage) {
  try {
    this.showLoading(true);

    // 1. 组装后端需要的参数
    const params = {
      page: gotoPage,
      page_size: this.pageSize
    };
    if (filters.status && filters.status !== '') params.status = filters.status;
    if (filters.purchase_type !== undefined && filters.purchase_type !== null && filters.purchase_type !== '') {
      params.purchase_type = filters.purchase_type;
    }
    if (filters.lockStatus !== undefined && filters.lockStatus !== null && filters.lockStatus !== '') {
      params.lock_status = filters.lockStatus;
    }
    if (filters.startDate && filters.startDate !== '') params.start_date = filters.startDate;
    if (filters.endDate && filters.endDate !== '') params.end_date = filters.endDate;
    if (filters.keyword && filters.keyword !== '') params.keyword = filters.keyword;

    console.log('[DEBUG] loadPurchaseOrders params:', params);
    console.log('[DEBUG] filters:', filters);

    // 2. 真正去后端拿当前这一页
    const res = await window.apiClient.getPurchaseOrders(params);

    // 3. 用后端返回的数据直接渲染
    this.purchaseOrders = res.items || [];
    this.filteredOrders = this.purchaseOrders;
    this.totalItems     = res.total    || 0;
    this.totalPages     = res.total_pages || 1;
    this.currentPage    = gotoPage;

    await this.loadPrimaryImagesForOrders();
    this.renderPurchaseOrders();
    this.updatePagination();
    this.updateStats();
    this.showLoading(false);
    this.showEmptyState(this.totalItems === 0);
  } catch (e) {
    this.showLoading(false);
    this.showToast(`加载失败: ${e.message}`, 'error');
  }
}

    /**
     * 加载SKU目录
     */
    async loadSkuCatalog() {
        try {
            const response = await window.apiClient.getSkuList({ page: 1, page_size: 1000 });
            this.skuCatalog = response.items || [];
            this.populateSkuFilter();
            this.populateSkuSelector();
            console.log('SKU目录加载完成:', this.skuCatalog.length);
        } catch (error) {
            console.error('加载SKU目录失败:', error);
            this.skuCatalog = [];
        }
    }

    /**
     * 填充SKU筛选器
     */
    populateSkuFilter() {
        const skuFilter = document.getElementById('skuFilter');
        if (!skuFilter) return;

        skuFilter.innerHTML = '<option value="">所有SKU</option>';
        this.skuCatalog.forEach(sku => {
            const option = document.createElement('option');
            option.value = sku.sku_code;
            option.textContent = `${sku.sku_code} - ${sku.name}`;
            skuFilter.appendChild(option);
        });
    }

    /**
     * 生成状态下拉框选项
     */
    getStatusOptions(currentStatus) {
  return Object.entries(this.statusMap)
    .filter(([key, label]) => {
      // 终态过滤：只有当前已是“已入库”才允许再显示“已入库”
      if (label === '已入库') return currentStatus === '已入库';
      return true;
    })
    .map(([key, label]) =>
      `<option value="${key}" ${currentStatus === label ? 'selected' : ''}>${label}</option>`
    )
    .join('');
}

    /**
     * 渲染采购申请列表到表格
     */
    async renderPurchaseOrders() {
        console.table(
  this.filteredOrders.map(o => ({
    po_code: o.po_code,
    status: o.status,
    lock_status: o.lock_status
  }))
);
        const tbody = document.getElementById('purchaseTableBody');
        if (!tbody) return;

        if (this.filteredOrders.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="14" class="text-center" style="padding: 2rem; color: var(--text-muted);">
                        <i class="fas fa-search"></i> 没有找到匹配的采购申请
                    </td>
                </tr>
            `;
            return;
        }

        // 批量加载所有采购单的主图
        await this.loadPrimaryImagesForOrders();

        // 生成表格内容（包含主图列和锁定状态列）
        tbody.innerHTML = this.filteredOrders.map(order => `
  <tr>
    <td class="id-cell" title="点击复制">${order.id}</td>
    <td>${this.escapeHtml(order.po_code)}</td>
    
    <!-- 主图列 -->
    <td class="image-cell">
      ${this.renderPrimaryImageCell(order)}
    </td>
   
    <td>${this.escapeHtml(order.sku_code)}</td>
    <td>${this.getSkuName(order.sku_code)}</td>
    <td>
    <span class="purchase-type-badge ${this.purchaseTypeClassMap[order.purchase_type] || 'type-normal'}">
        ${this.purchaseTypeMap[order.purchase_type] || '未知'}
    </span>
</td>
    <td>${order.quantity}</td>
    <td class="amount">¥${Number(order.unit_price || 0).toFixed(6).replace(/\.?0+$/, '')}</td>

    <!-- 状态列：锁定2级只读，其余下拉 -->
    <td>
  <span class="status-badge ${this.getStatusClass(order.status)}">${order.status}</span>
</td>

    <td>
      <span class="lock-badge ${this.getLockStatusClass(order.lock_status)}">
        ${this.lockStatusMap[order.lock_status]||'未知'}
      </span>
    </td>

    <td>${this.escapeHtml(order.requested_by)}</td>
    <td>${this.escapeHtml(order.executed_by||'-')}</td>
    <td>${this.formatDateTime(order.requested_at)}</td>

    <td>
      <div class="action-buttons">
        <button class="action-btn btn-view" data-id="${order.id}" title="查看详情"><i class="fas fa-eye"></i></button>

        <!-- 锁定2级隐藏编辑按钮 -->
        ${order.lock_status === 2 ? '' : `
          <button class="action-btn btn-edit" data-id="${order.id}" title="编辑"><i class="fas fa-edit"></i></button>
        `}

        <button class="action-btn btn-lock" data-id="${order.id}" title="修改锁定状态"><i class="fas fa-lock"></i></button>

        <!-- 只有未锁定才给删除 -->
        ${order.lock_status === 0 ? `
          <button class="action-btn btn-delete" data-id="${order.id}" title="删除"><i class="fas fa-trash"></i></button>
        ` : '<span class="text-muted" style="padding:0 8px;">-</span>'}
      </div>
    </td>
  </tr>
`).join('');

        this.bindActionButtons();
    }

    /**
     * 绑定操作按钮事件
     */
    bindActionButtons() {
        const tbody = document.getElementById('purchaseTableBody');
        if (!tbody) return;

        // 查看/编辑/锁定/删除按钮事件委托
        tbody.addEventListener('click', (e) => {
            const target = e.target;
            const button = target.closest('.action-btn');
            if (!button) return;

            const id = button.dataset.id;
            if (button.classList.contains('btn-view')) {
                this.showDetailModal(id);
            } else if (button.classList.contains('btn-edit')) {
                this.showEditModal(id);
            } else if (button.classList.contains('btn-lock')) {
                this.showLockStatusModal(id);
            } else if (button.classList.contains('btn-delete')) {
                this.showDeleteModal(id);
            }
        });

        // 状态选择器事件委托
        tbody.addEventListener('change', (e) => {
            if (e.target.classList.contains('status-select')) {
                this.handleStatusChange(e.target);
            }
        });
        // 点击 ID 单元格直接复制
    tbody.addEventListener('click', e => {
    const cell = e.target.closest('.id-cell');
    if (!cell) return;
    navigator.clipboard.writeText(cell.textContent);
    this.showToast('ID 已复制到剪贴板', 'success');
    });
    }

    /**
     * 处理状态变更
     */
    async handleStatusChange(selectElement) {
        const id = selectElement.dataset.id;
        const newStatusKey = selectElement.value;
        const newStatusLabel = this.statusMap[newStatusKey];
        const oldStatusKey = selectElement.dataset.current;
        const oldStatusLabel = this.statusMap[oldStatusKey];

        // 检查锁定状态
        const order = this.purchaseOrders.find(item => item.id.toString() === id.toString());
        if (order && order.lock_status === 2) {
            this.showToast('该采购单已锁定2级，禁止更改状态', 'error');
            selectElement.value = oldStatusKey;
            return;
        }

        if (!confirm(`确认将状态修改为"${newStatusLabel}"？`)) {
            selectElement.value = oldStatusKey;
            return;
        }

        try {
            await window.apiClient.updatePurchaseOrder(id, { status: newStatusLabel });
            this.showToast('状态更新成功', 'success');
            selectElement.dataset.current = newStatusKey;
            // 重新加载数据（处理入库后自动锁定）
            await this.loadPurchaseOrders(this.getFilterParams());
        } catch (err) {
            this.showToast(`状态更新失败: ${err.message}`, 'error');
            selectElement.value = oldStatusKey;
        }
    }

    /**
     * 更新预估总金额
     */
    updateTotalAmount() {
        const quantityEl = document.getElementById('quantity');
        const unitPriceEl = document.getElementById('unitPrice');
        const totalAmountEl = document.getElementById('totalAmount');

        if (!quantityEl || !unitPriceEl || !totalAmountEl) return;

        const quantity = parseFloat(quantityEl.value.trim().replace(/,/g, '')) || 0;
        const unitPrice = parseFloat(unitPriceEl.value.trim().replace(/,/g, '')) || 0;
        const total = Math.max(0, quantity * unitPrice);

        totalAmountEl.textContent = `¥${this.formatNumber(total, 2)}`;
    }

getFilterParams() {
    const statusFilter = document.getElementById('statusFilter');
    const lockStatusFilter = document.getElementById('lockStatusFilter');
    const startDateFilter = document.getElementById('startDateFilter');
    const endDateFilter = document.getElementById('endDateFilter');
    const searchInput = document.getElementById('searchInput');
    
    return {
        status: statusFilter?.value || null,
        purchase_type: document.getElementById('purchaseTypeFilter')?.value || null,
        lockStatus: lockStatusFilter?.value || null,
        startDate: startDateFilter?.value || null,
        endDate: endDateFilter?.value || null,
        keyword: searchInput?.value.trim() || null
    };
}

    /**
     * 应用筛选条件
     */
    applyFilters() {
        const filters = this.getFilterParams();
        this.currentPage = 1; // 筛选条件变化时重置到第一页
        this.loadPurchaseOrders(filters);
    }

    /**
     * 更新统计信息（使用后端接口）
     */
    async updateStats() {
        try {
            const stats = await window.apiClient.getPurchaseStats();
            const statsContainer = document.getElementById('statsContainer');
            if (statsContainer) {
                statsContainer.innerHTML = `
                    <div class="stat-item">
                        <span class="stat-label">总申请数</span>
                        <span class="stat-value">${stats.total_orders || 0}</span>
                    </div>
                    <div class="stat-item">
                        <span class="stat-label">待审批</span>
                        <span class="stat-value pending">${stats.pending_count || 0}</span>
                    </div>
                    <div class="stat-item">
                        <span class="stat-label">正在采购</span>
                        <span class="stat-value in-progress">${stats.in_progress_count || 0}</span>
                    </div>
                    <div class="stat-item">
                        <span class="stat-label">已采购</span>
                        <span class="stat-value purchased">${stats.purchased_count || 0}</span>
                    </div>
                    <div class="stat-item">
                        <span class="stat-label">运输中</span>
                        <span class="stat-value in-transit">${stats.in_transit_count || 0}</span>
                    </div>
                    <div class="stat-item">
                        <span class="stat-label">已入库</span>
                        <span class="stat-value received">${stats.received_count || 0}</span>
                    </div>
                    <div class="stat-item">
                        <span class="stat-label">总金额</span>
                        <span class="stat-value amount">¥${this.formatNumber(stats.total_amount || 0, 2)}</span>
                    </div>
                `;
            }
        } catch (error) {
            console.error('获取统计信息失败:', error);
        }
    }

    /**
 * 显示新增采购申请模态框（恢复SKU可编辑）
 */
/**
 * 显示新增采购申请模态框（恢复SKU可编辑）
 */
showAddModal() {
    this.currentEditId = null;
    document.getElementById('modalTitle').textContent = '新增采购申请';
    document.getElementById('submitBtn').textContent = '保存';
    
    // 重置表单
    document.getElementById('purchaseForm').reset();
    document.getElementById('purchaseId').value = '';
    document.getElementById('totalAmount').textContent = '¥0.00';
    
    // 设置采购执行时间默认值为当前时间
    const now = new Date();
    const localDateTime = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
    document.getElementById('purchaseAt').value = localDateTime;
    const purchaseTypeSelect = document.getElementById('purchaseType');
if (purchaseTypeSelect) {
    purchaseTypeSelect.value = '0';
}
    // ==================== 新增：显示采购执行时间字段 ====================
    const purchaseAtGroup = document.getElementById('purchaseAtGroup');
    const purchaseAtInput = document.getElementById('purchaseAt');
    if (purchaseAtGroup) {
        purchaseAtGroup.style.display = 'block';  // 显示字段
        purchaseAtInput.required = true;          // 设为必填
    }
    // ==================== 结束新增 ====================
    
    // ==================== 关键修改：恢复SKU可编辑 ====================
    const skuCodeInput = document.getElementById('skuCodeInput');
    const skuCodeHidden = document.getElementById('skuCode');
    
    if (skuCodeInput) {
        skuCodeInput.readOnly = false;
        skuCodeInput.classList.remove('sku-readonly');
        skuCodeInput.placeholder = '输入 SKU 编号或名称搜索';  // 恢复placeholder
        skuCodeInput.value = '';
    }
    if (skuCodeHidden) {
        skuCodeHidden.value = '';
    }
    // ==================== 结束关键修改 ====================
    
    // 隐藏状态字段（新增默认待审批）
    document.getElementById('statusGroup').style.display = 'none';
    
    // 初始化图片上传组件
    this.initImageUploadComponent(null);
    
    // 强制清空申请人输入框并重新填充
    const requestedByInput = document.getElementById('requestedBy');
    if (requestedByInput) {
        requestedByInput.value = '';
    }
    
    // 打开弹窗后自动填充申请人
    console.log('打开新增弹窗，尝试填充申请人');
    this.fillApplicantFromFeishu();
    
    document.getElementById('purchaseModal').classList.add('show');
    document.body.style.overflow = 'hidden';
}
/**
 * 填充SKU选择器（支持回填选中值）
 * @param {string} selectedValue - 要选中的SKU代码（编辑时使用）
 */
populateSkuSelector(selectedValue = '') {
    const skuSelector = document.getElementById('skuCode');
    if (!skuSelector) return;

    // 清空现有选项
    skuSelector.innerHTML = '<option value="">请选择SKU</option>';
    
    if (this.skuCatalog.length === 0) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = '暂无SKU数据，请检查配置';
        skuSelector.appendChild(option);
        return;
    }
    
    let selectedFound = false;
    this.skuCatalog.forEach(sku => {
        const price = parseFloat(sku.unit_price) || 0;
        const option = document.createElement('option');
        option.value = sku.sku_code;
        option.textContent = `${sku.sku_code} - ${sku.name} (¥${this.formatNumber(price, 6)})`;
        option.setAttribute('data-price', price);
        
        // ✅ 如果匹配选中值，设置选中状态
        if (selectedValue && sku.sku_code === selectedValue) {
            option.selected = true;
            selectedFound = true;
        }
        
        skuSelector.appendChild(option);
    });
    
    // ✅ 如果提供了选中值但未在目录中找到，添加临时选项（防止空白）
    if (selectedValue && !selectedFound) {
        const option = document.createElement('option');
        option.value = selectedValue;
        option.textContent = `${selectedValue} (未在目录中找到)`;
        option.selected = true;
        skuSelector.appendChild(option);
    }
}

onSkuCodeChange(skuCode) {
    const unitPriceEl = document.getElementById('unitPrice');
    if (!unitPriceEl) return;

    if (!skuCode) {
        unitPriceEl.value = '';
        return;
    }

    const selectedSku = this.skuCatalog.find(sku => sku.sku_code === skuCode);
    if (selectedSku) {
        unitPriceEl.value = this.formatNumber(selectedSku.unit_price, 6, false);
    } else {
        console.warn(`SKU ${skuCode} 不在目录中，保持原单价`);
        // 不修改现有单价，让用户手动输入
    }
}

/**
 * 显示编辑采购申请模态框（编辑时SKU只读显示）
 */
async showEditModal(id) {
    try {
        this.currentEditId = id;
        document.getElementById('modalTitle').textContent = '编辑采购申请';
        document.getElementById('submitBtn').textContent = '更新';
        
        const order = await window.apiClient.getPurchaseOrderById(id);
        if (!order) throw new Error('采购申请不存在');

        // 检查锁定状态（2级禁止编辑）
        if (order.lock_status === 2) {
            this.showToast('该采购单已锁定2级，禁止修改操作', 'error');
            return;
        }

        // 填充表单数据
        document.getElementById('purchaseId').value = order.id || '';
        document.getElementById('quantity').value = order.quantity || '';
        document.getElementById('unitPrice').value = this.trimTrailing6(order.unit_price) || '';
        document.getElementById('requestedBy').value = order.requested_by || '';
        document.getElementById('executedBy').value = order.executed_by || '';
        document.getElementById('purchaseRemarks').value = order.remarks || '';
        const purchaseTypeSelect = document.getElementById('purchaseType');
if (purchaseTypeSelect) {
    purchaseTypeSelect.value = String(order.purchase_type || 0);
}
        // ==================== 新增：隐藏采购执行时间字段 ====================
        const purchaseAtGroup = document.getElementById('purchaseAtGroup');
        const purchaseAtInput = document.getElementById('purchaseAt');
        if (purchaseAtGroup) {
            purchaseAtGroup.style.display = 'none';   // 隐藏字段
            purchaseAtInput.required = false;         // 取消必填验证
            purchaseAtInput.value = '';               // 清空值，避免提交
        }
        // ==================== 结束新增 ====================
        
        // ==================== 关键修改：SKU设为只读显示 ====================
        const skuCodeInput = document.getElementById('skuCodeInput');
        const skuCodeHidden = document.getElementById('skuCode');
        const skuAutocompleteList = document.getElementById('skuAutocompleteList');
        
        if (skuCodeInput && skuCodeHidden) {
            // 查找SKU名称用于完整显示
            const sku = this.skuCatalog.find(s => s.sku_code === order.sku_code);
            const displayText = sku 
                ? `${order.sku_code} - ${sku.name}` 
                : order.sku_code;
            
            // 设置显示值和隐藏值
            skuCodeInput.value = displayText;
            skuCodeHidden.value = order.sku_code;  // 确保提交时有值
            
            // 设为只读状态
            skuCodeInput.readOnly = true;
            skuCodeInput.classList.add('sku-readonly');
            skuCodeInput.placeholder = '';  // 清空placeholder
            
            // 隐藏自动完成下拉
            if (skuAutocompleteList) {
                skuAutocompleteList.innerHTML = '';
                skuAutocompleteList.style.display = 'none';
            }
        }
        // ==================== 结束关键修改 ====================
        
        // 状态字段处理
        const statusGroup = document.getElementById('statusGroup');
        if (statusGroup) {
            if (order.status === '已入库') {
                statusGroup.innerHTML = `
                    <label>采购状态</label>
                    <div class="form-control-plaintext status-badge ${this.getStatusClass(order.status)}">${order.status}</div>
                `;
            } else {
                statusGroup.style.display = 'block';
                const statusSelect = document.getElementById('status');
                statusSelect.innerHTML = this.getStatusOptions(order.status);
                statusSelect.value = this.statusReverseMap[order.status] || 'pending';
            }
        }
        
        // 更新总金额
        this.updateTotalAmount();
        
        // 初始化图片上传组件
        this.initImageUploadComponent(order.id);
        
        document.getElementById('purchaseModal').classList.add('show');
        document.body.style.overflow = 'hidden';
        
    } catch (error) {
        this.showToast(`获取采购申请详情失败: ${error.message}`, 'error');
    }
}
    /**
     * 显示采购申请详情模态框
     */
    async showDetailModal(id) {
        try {
            const order = await window.apiClient.getPurchaseOrderById(id);
            if (!order) throw new Error('采购申请不存在');

            // 先加载图片
            let imagesHtml = '<div class="loading-images"><i class="fas fa-spinner fa-spin"></i> 加载图片中...</div>';
            try {
                const imageResult = await window.apiClient.getEntityImages('purchase_order', id);
                const images = imageResult.items || [];

                if (images.length === 0) {
                    imagesHtml = '<div class="purchase-detail-no-images">📷 暂无图片</div>';
                } else {
                    // 保存图片数据供切换使用
                    this.currentDetailImages = images;
                    this.currentDetailImageIndex = 0;

                    const hasMultiple = images.length > 1;
                    imagesHtml = `
                        <div class="purchase-detail-images">
                            <div class="purchase-detail-image-main" id="purchase-detail-main-image">
                                <img src="${images[0].url}" alt="采购申请图片" />
                                ${hasMultiple ? `
                                    <button class="purchase-detail-nav prev" onclick="purchaseManager.prevDetailImage()" id="purchase-detail-prev-btn">
                                        <i class="fas fa-chevron-left"></i>
                                    </button>
                                    <button class="purchase-detail-nav next" onclick="purchaseManager.nextDetailImage()" id="purchase-detail-next-btn">
                                        <i class="fas fa-chevron-right"></i>
                                    </button>
                                ` : ''}
                            </div>
                            ${hasMultiple ? `
                                <div class="purchase-detail-indicators">
                                    ${images.map((img, index) => `
                                        <button class="purchase-detail-indicator ${index === 0 ? 'active' : ''}" 
                                                onclick="purchaseManager.switchDetailImage(${id}, ${index})"
                                                title="${img.is_primary ? '主图' : '图片' + (index + 1)}">
                                        </button>
                                    `).join('')}
                                </div>
                            ` : ''}
                        </div>
                    `;
                }
            } catch (error) {
                console.warn('加载图片失败:', error);
                imagesHtml = '<div class="purchase-detail-no-images">📷 暂无图片</div>';
            }

            // 填充详情信息
            const detailContainer = document.getElementById('detailContainer');
            detailContainer.innerHTML = `
                <!-- 图片展示区域 - 放在最前面 -->
                <div class="detail-item full-width">
                    <strong>采购图片</strong>
                    ${imagesHtml}
                </div>

                <div class="detail-grid">
                    <div class="detail-item"><strong>采购单号</strong>: ${this.escapeHtml(order.po_code || '-')}</div>
                    <div class="detail-item"><strong>SKU编号</strong>: ${this.escapeHtml(order.sku_code || '-')}</div>
                    <div class="detail-item"><strong>物品名称</strong>: ${this.getSkuName(order.sku_code)}</div>
                    <div class="detail-item"><strong>采购数量</strong>: ${order.quantity || '-'}</div>
                    <div class="detail-item"><strong>单价</strong>: ¥${this.trimTrailing6(order.unit_price || 0)}</div>
                    <div class="detail-item"><strong>总金额</strong>: ¥${this.formatNumber((order.quantity || 0) * (order.unit_price || 0), 2)}</div>
                    <div class="detail-item"><strong>状态</strong>: <span class="status-badge ${this.getStatusClass(order.status)}">${order.status}</span></div>
                    <div class="detail-item"><strong>锁定状态</strong>: <span class="lock-badge ${this.getLockStatusClass(order.lock_status)}">${this.lockStatusMap[order.lock_status] || '未知'}</span></div>
                    <div class="detail-item"><strong>采购类型</strong>: 
    <span class="purchase-type-badge ${this.purchaseTypeClassMap[order.purchase_type] || 'type-normal'}">
        ${this.purchaseTypeMap[order.purchase_type] || '未知'}
    </span>
</div>
                    <div class="detail-item"><strong>申请人</strong>: ${this.escapeHtml(order.requested_by || '-')}</div>
                    <div class="detail-item"><strong>执行人</strong>: ${this.escapeHtml(order.executed_by || '-')}</div>
                    <div class="detail-item"><strong>申请时间</strong>: ${this.formatDateTime(order.requested_at) || '-'}</div>
                    <div class="detail-item"><strong>更新时间</strong>: ${this.formatDateTime(order.updated_at) || '-'}</div>
                    <div class="detail-item full-width"><strong>备注</strong>: ${this.escapeHtml(order.remarks || '无')}</div>
                </div>
            `;
            
            document.getElementById('detailModal').classList.add('show');
            document.body.style.overflow = 'hidden';
        } catch (error) {
            this.showToast(`获取采购申请详情失败: ${error.message}`, 'error');
        }
    }

    /**
     * 显示删除确认模态框
     */
    showDeleteModal(id) {
        const order = this.purchaseOrders.find(item => item.id.toString() === id.toString());
        if (!order) {
            this.showToast('未找到该采购申请', 'error');
            return;
        }
        
        // 校验锁定状态
        if (order.lock_status !== 0) {
            this.showToast(`${this.lockStatusMap[order.lock_status]}，禁止删除`, 'error');
            return;
        }
        
        this.currentDeleteId = id;
        document.getElementById('deleteItemName').textContent = 
            `${order.po_code}（${order.sku_code}）`;
        document.getElementById('deleteModal').classList.add('show');
        document.body.style.overflow = 'hidden';
    }

    /**
     * 显示批量更新状态模态框
     */
    showBatchUpdateModal() {  // 确认方法名是 showBatchUpdateModal
    const modal = document.getElementById('batchUpdateModal');
    if (!modal) {
        console.error('找不到 batchUpdateModal');
        return;
    }
    this.closeAllModals();  // 先关闭其他模态框
    modal.classList.add('show');
    document.body.style.overflow = 'hidden';
    
    // 重置表单
    const batchIds = document.getElementById('batchIds');
    const batchStatus = document.getElementById('batchStatus');
    
    if (batchIds) batchIds.value = '';
    if (batchStatus) {
        batchStatus.innerHTML = `
            <option value="">请选择目标状态</option>
            <option value="pending">待审批</option>
            <option value="in_progress">正在采购</option>
            <option value="purchased">已采购</option>
            <option value="in_transit">运输中</option>
            <option value="received">已入库</option>
        `;
    }
}

    /**
     * 显示锁定状态更新模态框
     */
    async showLockStatusModal(id) {
        try {
            const order = await window.apiClient.getPurchaseOrderById(id);
            if (!order) throw new Error('采购申请不存在');
            
            this.currentLockId = id;
            document.getElementById('currentLockStatus').textContent = 
                this.lockStatusMap[order.lock_status] || '未知';
            document.getElementById('newLockStatus').value = order.lock_status;
            document.getElementById('lockReason').value = '';
            document.getElementById('lockModal').classList.add('show');
            document.body.style.overflow = 'hidden';
        } catch (error) {
            this.showToast(`获取采购单信息失败: ${error.message}`, 'error');
        }
    }

    /**
     * 处理采购申请表单提交
     */
    async handleFormSubmit(e) {
        e.preventDefault();
        
        const purchaseAt = this.formatDateTimeForBackend(document.getElementById('purchaseAt').value);
        
        // 收集表单数据
        const formData = {
        purchase_type: parseInt(document.getElementById('purchaseType').value),
        sku_code: document.getElementById('skuCode').value.trim(),
        quantity: parseInt(document.getElementById('quantity').value),
        unit_price: parseFloat(document.getElementById('unitPrice').value) || null,
        requested_by: document.getElementById('requestedBy').value.trim(),
        executed_by: document.getElementById('executedBy').value.trim() || null,
        remarks: document.getElementById('purchaseRemarks').value.trim() || null,
        purchase_at: purchaseAt
    };

        // 编辑时添加状态
        if (this.currentEditId) {
            const statusSelect = document.getElementById('status');
            if (statusSelect) {
                const status = statusSelect.value;
                if (status) {
                    formData.status = this.statusMap[status];
                }
            }
        }

        // 基础验证
        if (!formData.sku_code) {
            this.showToast('请选择SKU编号', 'warning');
            return;
        }
        if (!formData.quantity || formData.quantity <= 0) {
            this.showToast('请填写有效的采购数量', 'warning');
            return;
        }
        if (!formData.requested_by) {
            this.showToast('请填写采购申请人', 'warning');
            return;
        }
        if (!this.currentEditId && !formData.purchase_at) {
        this.showToast('请填写采购执行时间', 'warning');
        return;
    }


        try {
            if (this.currentEditId) {
                // 编辑模式：直接更新
                await window.apiClient.updatePurchaseOrder(this.currentEditId, formData);
                this.showToast('采购申请更新成功', 'success');
            } else {
                // 新增模式：先创建采购单，再上传图片
                const result = await window.apiClient.createPurchaseOrder(formData);
                
                // 如果有待上传的图片，批量上传
                if (this.imageUploadComponent && this.imageUploadComponent.getUploadQueue().length > 0) {
                    try {
                        await this.imageUploadComponent.uploadQueuedFiles(result.id);
                        this.showToast('采购申请创建成功，图片上传完成', 'success');
                    } catch (uploadError) {
                        console.error('图片上传失败:', uploadError);
                        this.showToast('采购申请创建成功，但部分图片上传失败', 'warning');
                    }
                } else {
                    this.showToast('采购申请创建成功', 'success');
                }
            }
            
            this.closeModal('purchaseModal');
            await this.loadPurchaseOrders(this.getFilterParams());
        } catch (error) {
            // 锁定状态错误特殊处理
            if (error.message.includes('锁定2级')) {
                this.showToast('该采购单已锁定2级，禁止更改操作', 'error');
            } else if (error.message.includes('SKU编号')) {
                this.showToast(error.message, 'error');
            } else {
                this.showToast(`操作失败: ${error.message}`, 'error');
            }
        }
    }

   
    /**
     * 显示Excel导入模态框
     */
showImportExcelModal() {
    const modal = document.getElementById('importExcelModal');
    if (!modal) {
        console.error('找不到 importExcelModal');
        return;
    }
    
    this.closeAllModals();
    modal.classList.add('show');
    document.body.style.overflow = 'hidden';
    
    // 设置默认时间
    const now = new Date();
    const localDateTime = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
        .toISOString().slice(0, 16);
    const purchaseAtInput = document.getElementById('importPurchaseAt');
    if (purchaseAtInput) purchaseAtInput.value = localDateTime;
    
    // 清空之前的选择
    const excelFile = document.getElementById('excelFile');
    const importPreview = document.getElementById('importPreview');
    const importPreviewBody = document.getElementById('importPreviewBody');
    
    if (excelFile) excelFile.value = '';
    if (importPreview) importPreview.style.display = 'none';
    if (importPreviewBody) importPreviewBody.innerHTML = '';
    
    // 【关键】直接绑定预览按钮事件，不使用 cloneNode
    const previewBtn = document.getElementById('previewExcelBtn');
    if (previewBtn) {
        // 移除旧事件（通过替换为新按钮）
        const newPreviewBtn = previewBtn.cloneNode(true);
        previewBtn.parentNode.replaceChild(newPreviewBtn, previewBtn);
        newPreviewBtn.addEventListener('click', () => this.previewExcel());
    }
    
    // 【关键】直接绑定确认导入按钮事件
    const confirmBtn = document.getElementById('confirmImportBtn');
    if (confirmBtn) {
        const newConfirmBtn = confirmBtn.cloneNode(true);
        confirmBtn.parentNode.replaceChild(newConfirmBtn, confirmBtn);
        newConfirmBtn.addEventListener('click', () => this.confirmImportExcel());
        newConfirmBtn.disabled = true;  // 初始禁用，预览成功后启用
    }
    
    // 存储导入数据
    this.importItems = [];
    this.importPurchaseAt = null;
}

    /**
     * 预览Excel文件
     */
    previewExcel() {
        const fileInput = document.getElementById('excelFile');
        const purchaseAtInput = document.getElementById('importPurchaseAt');
        
        if (!fileInput || !fileInput.files || fileInput.files.length === 0) {
            this.showToast('请先选择Excel文件', 'warning');
            return;
        }
        
        if (!purchaseAtInput || !purchaseAtInput.value) {
            this.showToast('请选择采购执行时间', 'warning');
            return;
        }
        
        this.importPurchaseAt = this.formatDateTimeForBackend(purchaseAtInput.value);
        const file = fileInput.files[0];
        
        if (typeof XLSX === 'undefined') {
            this.showToast('Excel库未加载，请刷新页面重试', 'error');
            return;
        }
        
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: 'array' });
                const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
                
                // 不使用header:1，让它自动识别列名作为key
                const jsonData = XLSX.utils.sheet_to_json(firstSheet);
                console.log('解析结果:', jsonData);
                
                if (jsonData.length < 1) {
                    this.showToast('Excel文件内容为空', 'warning');
                    return;
                }
                
                const items = [];
                const tbody = document.getElementById('importPreviewBody');
                if (tbody) tbody.innerHTML = '';
                
                let validCount = 0;
                let errorCount = 0;
                
                // 遍历每一行数据
                for (let i = 0; i < jsonData.length; i++) {
                    try {
                        const row = jsonData[i];
                        console.log(`处理第${i + 1}行:`, row);
                        
                        if (!row) continue;
                        
                        // 直接从row对象中获取值（键是列名）
                        const skuCode = row['SKU编号'] || row['skucode'] || row['SKU'] || row['sku'] || row['sku_code'] || null;
                        const typeStr = row['采购类型'] || row['type'] || row['purchase_type'] || null;
                        const quantity = this.parseNumber(row['数量'] || row['quantity'] || row['qty'] || row[' Quantity']);
                        const unitPrice = this.parseNumber(row['单价'] || row['unitprice'] || row['price'] || row[' Price']);
                        const requestedBy = row['采购申请人'] || row['requestedby'] || row['申请人'] || row['申请人姓名'] || null;
                        const executedBy = row['采购执行人'] || row['executedby'] || row['执行人'] || row['执行人姓名'] || null;
                        const remarks = row['备注'] || row['remarks'] || row['remark'] || null;
                        
                        let purchaseType = 0;
                        if (typeStr) {
                            const typeLower = typeStr.toString().toLowerCase();
                            if (typeLower.includes('淘宝') || typeLower === '1') purchaseType = 1;
                            else if (typeLower.includes('1688') || typeLower === '2') purchaseType = 2;
                        }
                        
                        const errors = [];
                        if (!skuCode) errors.push('SKU编号缺失');
                        if (!quantity || quantity <= 0) errors.push('数量无效');
                        if (!requestedBy) errors.push('申请人缺失');
                        
                        const isValid = errors.length === 0;
                        
                        if (isValid) validCount++;
                        else errorCount++;
                        
                        const tr = document.createElement('tr');
                        tr.innerHTML = `
                            <td>${i + 1}</td>
                            <td>${skuCode || '<span style="color:red">缺失</span>'}</td>
                            <td>${this.purchaseTypeMap[purchaseType] || '普通采购'}</td>
                            <td>${quantity || '-'}</td>
                            <td>${unitPrice ? '¥' + unitPrice : '-'}</td>
                            <td>${requestedBy || '<span style="color:red">缺失</span>'}</td>
                            <td>${executedBy || '-'}</td>
                            <td>${remarks || '-'}</td>
                            <td>
                                <span style="color: ${isValid ? 'green' : 'red'}">
                                    ${isValid ? '✓ 有效' : '✗ ' + errors.join(', ')}
                                </span>
                            </td>
                        `;
                        if (tbody) tbody.appendChild(tr);
                        
                        if (isValid) {
                            items.push({
                                sku_code: skuCode.toString().trim(),
                                purchase_type: purchaseType,
                                quantity: parseInt(quantity),
                                unit_price: unitPrice > 0 ? parseFloat(unitPrice) : null,
                                requested_by: requestedBy.toString().trim(),
                                executed_by: executedBy ? executedBy.toString().trim() : null,
                                remarks: remarks
                            });
                        }
                    } catch (rowError) {
                        console.error(`第${i + 1}行解析错误:`, rowError);
                        errorCount++;
                    }
                }
                
                const previewCount = document.getElementById('previewCount');
                if (previewCount) previewCount.textContent = items.length;
                
                const importPreview = document.getElementById('importPreview');
                if (importPreview) importPreview.style.display = 'block';
                
                this.importItems = items;
                
                const confirmBtn = document.getElementById('confirmImportBtn');
                if (confirmBtn) {
                    confirmBtn.disabled = items.length === 0;
                    if (items.length === 0) {
                        confirmBtn.innerHTML = '<i class="fas fa-upload"></i> 无有效数据';
                        this.showToast('未找到有效数据，请检查Excel格式', 'error');
                    } else {
                        confirmBtn.innerHTML = `<i class="fas fa-upload"></i> 确认导入 (${items.length}条)`;
                        this.showToast(`找到${items.length}条有效数据`, 'success');
                    }
                }
                
            } catch (error) {
                console.error('Excel解析失败:', error);
                this.showToast('Excel解析失败: ' + error.message, 'error');
            }
        };
        
        reader.onerror = (error) => {
            console.error('文件读取失败:', error);
            this.showToast('文件读取失败', 'error');
        };
        
        reader.readAsArrayBuffer(file);
    }
    
    /**
     * 确认导入Excel
     */
    async confirmImportExcel() {
        if (!this.importItems || this.importItems.length === 0) {
            this.showToast('没有可导入的数据，请先预览', 'warning');
            return;
        }
        
        if (!this.importPurchaseAt) {
            this.showToast('请选择采购执行时间', 'warning');
            return;
        }
        
        const confirmBtn = document.getElementById('confirmImportBtn');
        if (confirmBtn) {
            confirmBtn.disabled = true;
            confirmBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 导入中...';
        }
        
        try {
            console.log('发送导入数据:', JSON.stringify({ items: this.importItems, purchase_at: this.importPurchaseAt }));
            const result = await window.apiClient.importPurchaseOrders(this.importItems, this.importPurchaseAt);
            console.log('导入结果:', result);
            const successCount = result.success_count || this.importItems.length;
            this.showToast(`导入成功：共添加${successCount}条物料记录`, 'success');
            this.closeModal('importExcelModal');
            await this.loadPurchaseOrders(this.getFilterParams());
        } catch (error) {
            console.error('导入失败:', error);
            let errorMsg = error.message || '导入失败';
            if (error.response && error.response.data) {
                const data = error.response.data;
                if (data.failed_items && data.failed_items.length > 0) {
                    errorMsg += '\n失败原因：\n' + data.failed_items.slice(0, 5).join('\n');
                    if (data.failed_items.length > 5) {
                        errorMsg += '\n...等' + data.failed_items.length + '条';
                    }
                }
            }
            this.showToast(errorMsg, 'error');
            if (confirmBtn) {
                confirmBtn.disabled = false;
                confirmBtn.innerHTML = `<i class="fas fa-upload"></i> 确认导入 (${this.importItems.length}条)`;
            }
        }
    }
        
    /**
     * 辅助方法：从rowData中获取单元格值（支持多种可能的列名）
     */
    getCellValue(rowData, possibleNames) {
    for (const name of possibleNames) {
        if (rowData[name] !== undefined && rowData[name] !== null && rowData[name] !== '') {
            return rowData[name];
        }
    }
    return null;
}

/**
 * 辅助方法：解析数字
 */
parseNumber(value) {
    if (value === undefined || value === null || value === '') return null;
    const parsed = parseFloat(value);
    return isNaN(parsed) ? null : parsed;
}

/**
 * 确认删除采购申请
 */
    async confirmDelete() {
        if (!this.currentDeleteId) return;
        
        try {
            await window.apiClient.deletePurchaseOrder(this.currentDeleteId);
            this.showToast('采购申请删除成功', 'success');
            this.closeModal('deleteModal');
            await this.loadPurchaseOrders(this.getFilterParams());
        } catch (error) {
            this.showToast(`删除失败: ${error.message}`, 'error');
        }
    }

    /**
     * 确认批量更新状态
     */
    async confirmBatchUpdate() {
        const idsStr = document.getElementById('batchIds').value.trim();
        const statusKey = document.getElementById('batchStatus').value;
        
        if (!idsStr) {
            this.showToast('请输入采购单ID（多个用逗号分隔）', 'warning');
            return;
        }
        if (!statusKey) {
            this.showToast('请选择目标状态', 'warning');
            return;
        }
        
        const ids = idsStr.split(',').map(id => id.trim()).filter(Boolean);
        const status = this.statusMap[statusKey];
        
        if (ids.length === 0) {
            this.showToast('请输入有效的采购单ID', 'warning');
            return;
        }

        try {
            const response = await window.apiClient.batchUpdatePurchaseStatus(ids, status);
            this.showToast(`批量更新成功，共更新 ${response.updated_count} 条记录`, 'success');
            this.closeModal('batchUpdateModal');
            await this.loadPurchaseOrders(this.getFilterParams());
        } catch (error) {
            this.showToast(`批量更新失败: ${error.message}`, 'error');
        }
    }

    /**
     * 确认更新锁定状态
     */
    async confirmLockStatusUpdate() {
        if (!this.currentLockId) return;
        
        const lockStatus = parseInt(document.getElementById('newLockStatus').value);
        const reason = document.getElementById('lockReason').value.trim() || '无';
        
        if (![0, 1, 2].includes(lockStatus)) {
            this.showToast('无效的锁定状态值', 'error');
            return;
        }

        try {
            await window.apiClient.updatePurchaseLockStatus(
                this.currentLockId, 
                lockStatus, 
                reason
            );
            this.showToast('锁定状态更新成功', 'success');
            this.closeModal('lockModal');
            await this.loadPurchaseOrders(this.getFilterParams());
        } catch (error) {
            this.showToast(`更新失败: ${error.message}`, 'error');
        }
    }

async refreshData() {
    try {
        this.showLoading(true);

        /* 1. 清空所有筛选条件（添加 skuNameFilter） */
        ['statusFilter', 'skuFilter', 'skuNameFilter', 'lockStatusFilter', 'startDateFilter', 'endDateFilter', 'searchInput']
            .forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = '';
            });

        /* 2. 分页重置 */
        this.currentPage = 1;
        this.pageSize  = 20;
        document.getElementById('pageSizeSelect') && (document.getElementById('pageSizeSelect').value = 20);

        /* 3. 重新加载无筛选数据 */
        await Promise.all([
            this.loadSkuCatalog(),
            this.loadPurchaseOrders({})
        ]);

        this.showToast('已刷新并清除筛选', 'success');
    } catch (error) {
        this.showToast(`刷新失败: ${error.message}`, 'error');
    } finally {
        this.showLoading(false);
    }
}
    /**
     * 关闭指定模态框
     */
    closeModal(modalId) {
        const modal = document.getElementById(modalId);
        if (modal) {
            modal.classList.remove('show');
            document.body.style.overflow = '';
        }
    }

    /**
     * 关闭所有模态框
     */
    closeAllModals() {
        document.querySelectorAll('.modal.show').forEach(modal => {
            modal.classList.remove('show');
        });
        document.body.style.overflow = '';
        this.currentEditId = null;
        this.currentDeleteId = null;
        this.currentLockId = null;
    }

    /**
     * 显示/隐藏加载状态
     */
    showLoading(show) {
        const spinner = document.getElementById('loadingSpinner');
        const table = document.getElementById('purchaseTable');
        
        if (show) {
            if (spinner) spinner.style.display = 'flex';
            if (table) table.style.opacity = '0.5';
        } else {
            if (spinner) spinner.style.display = 'none';
            if (table) table.style.opacity = '1';
        }
    }
formatDateTimeForBackend(datetimeLocalValue) {
    if (!datetimeLocalValue) return null;
    const date = new Date(datetimeLocalValue);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}
    /**
     * 显示/隐藏空状态
     */
    showEmptyState(show) {
        const emptyState = document.getElementById('emptyState');
        const table = document.getElementById('purchaseTable');
        
        if (show) {
            if (emptyState) emptyState.style.display = 'flex';
            if (table) table.style.display = 'none';
        } else {
            if (emptyState) emptyState.style.display = 'none';
            if (table) table.style.display = 'table';
        }
    }

    /**
     * 显示消息提示
     */
    showToast(message, type = 'info') {
        const toast = document.getElementById('toast');
        if (!toast) return;

        const iconEl = toast.querySelector('.toast-icon');
        const messageEl = toast.querySelector('.toast-message');
        
        const iconMap = {
            success: 'fas fa-check-circle',
            error: 'fas fa-exclamation-circle',
            warning: 'fas fa-exclamation-triangle',
            info: 'fas fa-info-circle'
        };
        if (iconEl) iconEl.className = `toast-icon ${iconMap[type] || iconMap.info}`;
        if (messageEl) messageEl.textContent = message;
        toast.className = `toast ${type}`;
        
        toast.classList.add('show');
        setTimeout(() => toast.classList.remove('show'), 4000);
    }

    /**
     * 初始化筛选器
     */
    setupFilters() {
        // 状态筛选器
        const statusFilter = document.getElementById('statusFilter');
        if (statusFilter) {
            statusFilter.innerHTML = `
                <option value="">全部状态</option>
                <option value="待审批">待审批</option>
                <option value="正在采购">正在采购</option>
                <option value="已采购">已采购</option>
                <option value="运输中">运输中</option>
                <option value="已入库">已入库</option>
            `;
        }

        // 锁定状态筛选器
        const lockFilter = document.getElementById('lockStatusFilter');
        if (lockFilter) {
            lockFilter.innerHTML = `
                <option value="">全部锁定状态</option>
                <option value="0">未锁定</option>
                <option value="1">锁定1级</option>
                <option value="2">锁定2级</option>
            `;
        }
    }

    // ==================== 工具方法 ====================
    /**
     * 获取状态对应的CSS类名
     */
    getStatusClass(status) {
        const classMap = {
  '待审批': 'draft',      // 用你已有的 draft 类
  '正在采购': 'approved', // 用你已有的 approved 类
  '已采购': 'approved',
  '运输中': 'approved',
  '已入库': 'completed'   // 用你已有的 completed 类
};
        return classMap[status] || 'pending';
    }

    /**
     * 获取锁定状态对应的CSS类名
     */
    getLockStatusClass(lockStatus) {
        const classMap = {
            0: 'unlocked',
            1: 'lock-level-1',
            2: 'lock-level-2'
        };
        return classMap[lockStatus] || '';
    }

    /**
     * 根据SKU代码获取物品名称
     */
    getSkuName(skuCode) {
        if (!skuCode) return '-';
        const sku = this.skuCatalog.find(s => s.sku_code === skuCode);
        return sku ? this.escapeHtml(sku.name) : '-';
    }

    /**
     * 格式化日期时间
     */
    formatDateTime(dateString) {
        if (!dateString) return '-';
        try {
            const date = new Date(dateString);
            return date.toLocaleString('zh-CN', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit'
            }).replace(/\//g, '-');
        } catch (error) {
            return dateString;
        }
    }

    /**
     * 格式化数字
     */
    formatNumber(num, decimal = 2, useComma = true) {
        const formatted = parseFloat(num || 0).toFixed(decimal);
        if (useComma) {
            return formatted.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        } else {
            return formatted;
        }
    }

    /**
     * HTML转义
     */
    escapeHtml(text) {
        if (!text) return '';
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    trimTrailing6(num) {
  const [int, dec] = Number(num).toFixed(6).split('.');
  if (!dec) return int;
  const trimmed = dec.replace(/0+$/, '');
  return trimmed ? `${int}.${trimmed}` : int;
}
    /**
     * 批量加载采购单的主图
     */
    async loadPrimaryImagesForOrders() {
        const promises = this.filteredOrders.map(async (order) => {
            try {
                const result = await window.apiClient.getEntityImages('purchase_order', order.id, true);
                order.primaryImage = result.items && result.items.length > 0 ? result.items[0] : null;
                order.imageCount = result.total || 0;
            } catch (error) {
                console.error(`加载采购单 ${order.id} 的主图失败:`, error);
                order.primaryImage = null;
                order.imageCount = 0;
            }
        });
        await Promise.all(promises);
    }

    /**
     * 渲染主图单元格
     */
    renderPrimaryImageCell(order) {
        if (!order.primaryImage) {
            return '<div class="table-image-wrapper"><i class="fas fa-image no-image"></i></div>';
        }
        
        const thumbnailUrl = order.primaryImage.thumbnail_url || order.primaryImage.url;
        const imageCount = order.imageCount || 0;
        
        return `
            <div class="table-image-wrapper clickable" onclick="purchaseManager.viewPurchaseImages(${order.id})" title="点击查看图片">
                <img src="${thumbnailUrl}" 
                     alt="主图" 
                     class="table-image"
                     loading="lazy"
                     onerror="this.style.display='none'; this.nextElementSibling.style.display='inline';" />
                <span class="image-error" style="display:none;"><i class="fas fa-image-slash"></i></span>
                ${imageCount > 1 ? `<span class="image-count-badge">${imageCount}</span>` : ''}
            </div>
        `;
    }

    /**
     * 查看采购单图片（从列表主图点击）
     */
    async viewPurchaseImages(orderId) {
        try {
            const result = await window.apiClient.getEntityImages('purchase_order', orderId);
            const images = result.items || [];
            
            if (images.length === 0) {
                this.showToast('该采购单暂无图片', 'info');
                return;
            }

            // 显示图片查看器
            this.showImageViewer(images, 0);
        } catch (error) {
            console.error('加载图片失败:', error);
            this.showToast(`加载图片失败: ${error.message}`, 'error');
        }
    }

    /**
     * 显示图片查看器
     */
    showImageViewer(images, startIndex = 0) {
        let viewer = document.getElementById('purchase-image-viewer-modal');
        
        if (!viewer) {
            viewer = document.createElement('div');
            viewer.id = 'purchase-image-viewer-modal';
            viewer.className = 'image-viewer-modal';
            viewer.innerHTML = `
                <button class="image-viewer-close">&times;</button>
                <button class="image-viewer-nav prev"><i class="fas fa-chevron-left"></i></button>
                <div class="image-viewer-content">
                    <img id="purchase-image-viewer-img" class="image-viewer-img" src="" alt="" />
                </div>
                <button class="image-viewer-nav next"><i class="fas fa-chevron-right"></i></button>
                <div class="image-viewer-counter" id="purchase-image-viewer-counter"></div>
            `;
            document.body.appendChild(viewer);

            const closeBtn = viewer.querySelector('.image-viewer-close');
            const prevBtn = viewer.querySelector('.image-viewer-nav.prev');
            const nextBtn = viewer.querySelector('.image-viewer-nav.next');

            closeBtn.addEventListener('click', () => {
                viewer.classList.remove('show');
            });

            prevBtn.addEventListener('click', () => {
                const currentIndex = parseInt(viewer.dataset.currentIndex || 0);
                const images = JSON.parse(viewer.dataset.images || '[]');
                if (currentIndex > 0) {
                    this.updateImageViewer(viewer, images, currentIndex - 1);
                }
            });

            nextBtn.addEventListener('click', () => {
                const currentIndex = parseInt(viewer.dataset.currentIndex || 0);
                const images = JSON.parse(viewer.dataset.images || '[]');
                if (currentIndex < images.length - 1) {
                    this.updateImageViewer(viewer, images, currentIndex + 1);
                }
            });

            viewer.addEventListener('click', (e) => {
                if (e.target === viewer) {
                    viewer.classList.remove('show');
                }
            });
        }

        viewer.dataset.images = JSON.stringify(images);
        this.updateImageViewer(viewer, images, startIndex);
        viewer.classList.add('show');
    }

    /**
     * 更新图片查看器内容
     */
    updateImageViewer(viewer, images, index) {
        const img = images[index];
        document.getElementById('purchase-image-viewer-img').src = img.url;
        document.getElementById('purchase-image-viewer-counter').textContent = `${index + 1} / ${images.length}`;
        viewer.dataset.currentIndex = index;
    }

    /**
     * 初始化图片上传组件
     * @param {number|null} entityId - 采购单的ID，新增时为null
     */
    initImageUploadComponent(entityId) {
        // 创建或重新初始化图片上传组件
        this.imageUploadComponent = new ImageUploadComponent('purchase-image-upload', {
            entityType: 'purchase_order',
            entityId: entityId,
            maxFiles: 10,
            maxFileSize: 10 * 1024 * 1024, // 10MB
            allowedTypes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
            enableDragSort: true,
            onUploadSuccess: (result) => {
                console.log('图片上传成功:', result);
            },
            onUploadError: (error) => {
                console.error('图片上传失败:', error);
            },
            onDeleteSuccess: (imageId) => {
                console.log('图片删除成功:', imageId);
            }
        });

        // 如果是编辑模式，加载已有图片
        if (entityId) {
            this.imageUploadComponent.loadImages('purchase_order', entityId);
        }
    }

    /**
     * 切换详情页图片
     */
    switchDetailImage(orderId, index) {
        if (!this.currentDetailImages || !this.currentDetailImages[index]) return;

        this.currentDetailImageIndex = index;

        const mainImage = document.querySelector('#purchase-detail-main-image img');
        if (mainImage) {
            mainImage.src = this.currentDetailImages[index].url;
        }

        // 更新小点指示器active状态
        const indicators = document.querySelectorAll('.purchase-detail-indicator');
        indicators.forEach((indicator, i) => {
            if (i === index) {
                indicator.classList.add('active');
            } else {
                indicator.classList.remove('active');
            }
        });

        // 更新箭头按钮状态
        this.updateDetailNavButtons();
    }

    /**
     * 上一张图片
     */
    prevDetailImage() {
        if (!this.currentDetailImages || this.currentDetailImageIndex <= 0) return;
        this.switchDetailImage(null, this.currentDetailImageIndex - 1);
    }

    /**
     * 下一张图片
     */
    nextDetailImage() {
        if (!this.currentDetailImages || this.currentDetailImageIndex >= this.currentDetailImages.length - 1) return;
        this.switchDetailImage(null, this.currentDetailImageIndex + 1);
    }

    /**
     * 更新导航按钮状态
     */
    updateDetailNavButtons() {
        const prevBtn = document.getElementById('purchase-detail-prev-btn');
        const nextBtn = document.getElementById('purchase-detail-next-btn');

        if (prevBtn) {
            prevBtn.disabled = this.currentDetailImageIndex === 0;
        }
        if (nextBtn) {
            nextBtn.disabled = this.currentDetailImageIndex === this.currentDetailImages.length - 1;
        }
    }
}

// 全局函数
window.showAddModal = () => purchaseManager.showAddModal();
window.closeAllModals = () => purchaseManager.closeAllModals();
window.showBatchUpdateModal = () => purchaseManager.showBatchUpdateModal();
window.showImportExcelModal = () => purchaseManager.showImportExcelModal();

// 初始化应用
document.addEventListener('DOMContentLoaded', () => {
    window.purchaseManager = new PurchaseManager();
});

