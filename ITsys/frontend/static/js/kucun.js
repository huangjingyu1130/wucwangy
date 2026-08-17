 /* ITsys 库存管理系统 - 库存管理核心模块
 * 功能：库存CRUD、出库管理、地域关联校验、分类适配、锁定状态控制
 */
class InventoryManager {
    constructor() {
        // 数据存储
        this.inventoryList = [];
        this.filteredList = [];
        this.regions = []; // 地域数据（用于校验）
        this.categories = []; // 分类数据（3级分类）
        this.skuList = []; // SKU数据（用于自动填充）

        // 状态管理
        this.currentEditId = null;
        this.currentDeleteId = null;
        this.currentOutboundId = null;
        this.imageUploadComponent = null; // 图片上传组件实例
        this.currentLocationCode = null; // 继续入库时保留的库位码

        // 分页参数 
        this.currentPage = 1;
        this.pageSize = 20;
        this.totalPages = 1;
        this.totalItems = 0;

        // 初始化
        this.init();
    }

    /**
     * 初始化系统
     */
    async init() {
        this.currentTab = 'general'; // 'general' 或 'workbench'
        this.workbenchInventory = [];
        this.workbenchCurrentPage = 1;
        this.workbenchPageSize = 20;
        this.workbenchTotalItems = 0;

        this.bindEvents();
        this.bindTabEvents(); // 绑定标签页切换事件
        try {
            // 并行加载基础数据
            await Promise.all([
                this.loadRegions(),
                this.loadCategories(),
                this.loadSkus()
            ]);
            // 加载库存数据
            await this.loadInventory();
            // 初始化分类级联选择器
            this.initCategorySelectors();
            // 初始化操作台物资的分类选择器
            this.initWorkbenchCategorySelectors();
            // 自动填充飞书用户名到申请人字段
            this.fillApplicantFromFeishu();
        } catch (error) {
            this.showToast(`初始化失败: ${error.message}`, 'error');
            console.error('系统初始化错误:', error);
        }
                // 新增/编辑弹窗
// 放在 init() 最后
this.initAutocomplete('skuCode', 'skuAutocompleteList', this.skuList, 'sku_code');
this.initAutocomplete('location', 'locationAutocompleteList', this.inventoryList, 'location');
this.bindSkuAutoFill();

    }

    /**
     * 处理库位变化，自动切换标签页
     */
    handleLocationChange(location) {
    if (!location) return;

    if (location === '操作台') {
        this.switchToTab('workbench');
        // ✅ 显示操作台物品名称输入框
        const itemNameGroup = document.getElementById('workbenchItemNameGroup');
        if (itemNameGroup) itemNameGroup.style.display = 'block';
        // 同步SKU对应的物品名称
        this.syncWorkbenchItemName();
    } else if (location === 'A区' || location === 'B区') {
        this.switchToTab('general');
        // ✅ 隐藏操作台物品名称输入框
        const itemNameGroup = document.getElementById('workbenchItemNameGroup');
        const itemNameInput = document.getElementById('workbenchItemName');
        if (itemNameGroup) itemNameGroup.style.display = 'none';
        if (itemNameInput) {
            itemNameInput.value = '';
            itemNameInput.readOnly = false;
            itemNameInput.style.backgroundColor = '';
        }
    }
}
/**
 * 同步操作台物品名称（根据SKU自动填充）
 */
syncWorkbenchItemName() {
    const location = document.getElementById('location')?.value;
    if (location !== '操作台') return;

    const skuCode = document.getElementById('skuCode')?.value.trim();
    const itemNameInput = document.getElementById('workbenchItemName');
    if (!itemNameInput) return;

    if (skuCode) {
        // 有SKU，自动填充名称并设为只读
        const skuName = this.getSkuName(skuCode);
        itemNameInput.value = skuName !== '-' ? skuName : '';
        itemNameInput.readOnly = true;
        itemNameInput.style.backgroundColor = '#f5f5f5';
    } else {
        // 无SKU，允许手动输入
        itemNameInput.readOnly = false;
        itemNameInput.style.backgroundColor = '';
    }
}


    /**
     * 切换到指定标签页
     */
    switchToTab(tabName) {
    const tabId = tabName === 'workbench' ? 'workbench-materials-tab' : 'general-materials-tab';
    
    // 更新按钮状态
    document.querySelectorAll('.tab-container .tab-btn').forEach(btn => {
        btn.classList.remove('active');
        if (btn.getAttribute('data-tab') === tabId) {
            btn.classList.add('active');
        }
    });
    
    // 隐藏所有标签内容 - 只使用 tab-content 类
    document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.remove('active');
        content.style.display = 'none';
    });
    
    // 显示目标标签内容
    const targetContent = document.getElementById(tabId);
    if (targetContent) {
        targetContent.classList.add('active');
        targetContent.style.display = 'block';
        console.log('switchToTab 显示标签:', tabId, targetContent.style.display); // 调试
    }
    
    // 更新当前标签页
    this.currentTab = tabName;
    
    // 根据标签页加载数据
    if (tabName === 'workbench') {
        this.loadWorkbenchInventory();
    } else {
        this.loadInventory();
    }
}


    /**
     * 绑定标签页切换事件
     */
    bindTabEvents() {
    const tabBtns = document.querySelectorAll('.tab-container .tab-btn');
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const tabId = btn.getAttribute('data-tab');
            
            // 更新按钮状态
            tabBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            
            // 隐藏所有标签内容 - 只使用 tab-content 类
            document.querySelectorAll('.tab-content').forEach(content => {
                content.classList.remove('active');
                content.style.display = 'none';
            });
            
            // 显示目标标签内容
            const targetContent = document.getElementById(tabId);
            if (targetContent) {
                targetContent.classList.add('active');
                targetContent.style.display = 'block';
                console.log('显示标签:', tabId, targetContent.style.display); // 调试
            } else {
                console.error('未找到标签内容:', tabId); // 调试
            }
            
            // 更新当前标签页
            this.currentTab = tabId === 'general-materials-tab' ? 'general' : 'workbench';
            
            // 根据标签页加载数据
            if (this.currentTab === 'workbench') {
                this.loadWorkbenchInventory();
            } else {
                this.loadInventory();
            }
        });
    });
}


    /**
     * 从飞书获取当前用户信息并填充申请人/入库人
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
                }
            } catch (e) {
                console.warn('获取飞书用户信息失败:', e);
            }
            
            if (!userName && retryCount < maxRetries - 1) {
                await new Promise(r => setTimeout(r, 800));
            }
            retryCount++;
        }
        
        if (!userName) {
            console.log('获取飞书用户名失败，已尝试' + maxRetries + '次');
            return;
        }
        
        // 填充入库人
        const receivedByInput = document.getElementById('receivedBy');
        if (receivedByInput && (!receivedByInput.value || !receivedByInput.value.trim())) {
            receivedByInput.value = userName;
            console.log('已自动填充入库人:', userName);
            // 手机端自动填充后设为只读
            if (window.innerWidth <= 768) {
                receivedByInput.setAttribute('readonly', 'readonly');
                receivedByInput.style.backgroundColor = '#f5f5f5';
            }
        }
        
    }

bindEvents() {
    // 头部按钮事件
    const addInventoryBtn = document.getElementById('addInventoryBtn');
    if (addInventoryBtn) {
        addInventoryBtn.addEventListener('click', () => this.showAddModal());
    }
    
    const importInventoryBtn = document.getElementById('importInventoryBtn');
    if (importInventoryBtn) {
        importInventoryBtn.addEventListener('click', () => this.showImportModal());
    }
    
    // 修改刷新按钮的事件处理
    const refreshBtn = document.getElementById('refreshBtn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', () => {
            this.resetFilters(); // 重置筛选条件
            this.loadInventory(); // 重新加载数据
        });
    }
    
    // 扫码按钮 - 入库扫SKU码
    document.getElementById('scanSkuCodeBtn')?.addEventListener('click', () => this.scanSkuCode());
    // 扫码按钮 - 入库扫库位码
    document.getElementById('scanLocationBtn')?.addEventListener('click', () => this.scanLocationCode());
    
    // 拍照按钮（手机端）
    const takePhotoBtn = document.getElementById('takePhotoBtn');
    if (takePhotoBtn) {
        takePhotoBtn.addEventListener('click', () => this.takePhoto());
    }
    
    const showLowStockBtn = document.getElementById('showLowStockBtn');
    if (showLowStockBtn) {
        showLowStockBtn.addEventListener('click', () => {
            const modal = document.getElementById('lowStockModal');
            if (modal) {
                modal.classList.add('show');
                document.body.style.overflow = 'hidden';
                this.initModalCascade('low');   // 关键：DOM 已存在再初始化
                this.loadLowStockData();
            }
        });
    }
    
    const showSkuSummaryBtn = document.getElementById('showSkuSummaryBtn');
    if (showSkuSummaryBtn) {
        showSkuSummaryBtn.addEventListener('click', () => {
            const modal = document.getElementById('skuSummaryModal');
            if (modal) {
                modal.classList.add('show');
                document.body.style.overflow = 'hidden';
                this.initModalCascade('summary');
                this.loadSkuSummaryData();
            }
        });
    }
    
    // document.getElementById('showPoInventoryBtn').addEventListener('click', () => this.showPoInventoryModal());
    
    const refreshStatsBtn = document.getElementById('refreshStatsBtn');
    if (refreshStatsBtn) {
        refreshStatsBtn.addEventListener('click', () => this.loadInventoryStats());
    }

    // 筛选器事件
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        searchInput.addEventListener('input', () => this.handleFilterChange());
    }
    
    const startDateFilter = document.getElementById('startDateFilter');
    if (startDateFilter) {
        startDateFilter.addEventListener('change', () => this.handleFilterChange());
    }
    
    const endDateFilter = document.getElementById('endDateFilter');
    if (endDateFilter) {
        endDateFilter.addEventListener('change', () => this.handleFilterChange());
    }
    
    const hasStockFilter = document.getElementById('hasStockFilter');
    if (hasStockFilter) {
        hasStockFilter.addEventListener('change', () => this.handleFilterChange());
    }
    
    const lockStatusFilter = document.getElementById('lockStatusFilter');
    if (lockStatusFilter) {
        lockStatusFilter.addEventListener('change', () => this.handleFilterChange());
    }
    
    const resetBtn = document.getElementById('resetBtn');
    if (resetBtn) {
        resetBtn.addEventListener('click', () => this.resetFilters());
    }
    
    const qcTypeFilter = document.getElementById('qcTypeFilter');
    if (qcTypeFilter) {
        qcTypeFilter.addEventListener('change', () => this.handleFilterChange());
    }
    
    const regionFilter = document.getElementById('regionFilter');
    if (regionFilter) {
        regionFilter.addEventListener('change', () => this.handleFilterChange());
    }
    
    // document.getElementById('regionFilter').addEventListener('change', (e) => {
    //     document.getElementById('filterRegionId').value = e.target.value; // 数字
    //     this.handleFilterChange();
    // });
    
    // 分类级联选择事件（筛选区）
    // SKU 汇总"查询"按钮
    // 统一关闭所有弹窗（含锁定弹窗）
    // 筛选区分类级联实时生效
    ['filter-category-level1','filter-category-level2','filter-category-level3']
        .forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('change', () => {
                    this.updateCategoryHidden('filter');   // 把最细粒度 id 写进隐藏域
                    this.handleFilterChange();             // 立即重新加载主列表
                });
            }
        });
    
    const lowStockQueryBtn = document.getElementById('lowStockQueryBtn');
    if (lowStockQueryBtn) {
        lowStockQueryBtn.addEventListener('click', () => this.loadLowStockData());
    }
    
    const summaryQueryBtn = document.getElementById('summaryQueryBtn');
    if (summaryQueryBtn) {
        summaryQueryBtn.addEventListener('click', () => this.loadSkuSummaryData());
    }
    
    document.addEventListener('click', e => {
        const closeBtn = e.target.closest('[data-close]');
        if (closeBtn) {
            inventoryManager.closeAllModals();
        }
    });
    
    // =============== 采购单自动加载（事件委托版） ===============
    document.body.addEventListener('change', e => {
        // 新增/编辑弹窗里的 SKU 输入框
        if (e.target.id === 'skuCode') {
            const sku = e.target.value.trim();
            if (sku) {
                this.autoFillCategory(sku);   // 你原来就有的分类自动带出
                this.loadPoBySku(sku);        // 拉采购单
            } else {
                // SKU 被清空，重置采购单下拉
                const sel = document.getElementById('poCodeSelect');
                if (sel) {
                    sel.innerHTML = '<option value="">-- 请输入SKU后自动加载 --</option>';
                    sel.disabled = true;
                }
                const poCode = document.getElementById('poCode');
                if (poCode) {
                    poCode.value = '';
                }
            }
        }
    });
    
    // 库存锁定状态-确认按钮
    const invConfirmLockBtn = document.getElementById('invConfirmLockBtn');
    if (invConfirmLockBtn) {
        invConfirmLockBtn.addEventListener('click', () => this.confirmInvLockUpdate());
    }
    
    document.getElementById('summaryQueryBtn')?.addEventListener('click', () => this.loadSkuSummaryData());
    document.getElementById('lowStockQueryBtn')?.addEventListener('click', () => this.loadLowStockData());
    
    const filterCategoryLevel1 = document.getElementById('filter-category-level1');
    if (filterCategoryLevel1) {
        filterCategoryLevel1.addEventListener('change', (e) => 
            this.handleCategoryChange(e.target.value, 'filter-category-level2', 'filter-category-level3'));
    }
    
    const filterCategoryLevel2 = document.getElementById('filter-category-level2');
    if (filterCategoryLevel2) {
        filterCategoryLevel2.addEventListener('change', (e) => 
            this.handleCategoryChange(e.target.value, 'filter-category-level3'));
    }
    
    ['filter-category-level1', 'filter-category-level2', 'filter-category-level3']
        .forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('change', () => this.handleFilterChange());
            }
        });
    
    const refreshSkuSummaryBtn = document.getElementById('refreshSkuSummaryBtn');
    if (refreshSkuSummaryBtn) {
        refreshSkuSummaryBtn.addEventListener('click', () => {
            this.loadSkuSummaryData();   
        });
    }
    
    // 表单提交事件
    const inventoryForm = document.getElementById('inventoryForm');
    if (inventoryForm) {
        inventoryForm.addEventListener('submit', (e) => this.handleInventorySubmit(e));
    }
    
    // document.getElementById('outboundForm').addEventListener('submit', (e) => this.handleOutboundSubmit(e));
    // document.getElementById('searchPoBtn').addEventListener('click', () => this.searchPoInventory());

    // 分页事件
    const prevPage = document.getElementById('prevPage');
    if (prevPage) {
        prevPage.addEventListener('click', () => this.prevPage());
    }
    
    const nextPage = document.getElementById('nextPage');
    if (nextPage) {
        nextPage.addEventListener('click', () => this.nextPage());
    }
    
    const pageSizeSelect = document.getElementById('pageSizeSelect');
    if (pageSizeSelect) {
        pageSizeSelect.addEventListener('change', (e) => {
            this.pageSize = parseInt(e.target.value);
            this.currentPage = 1;
            this.loadInventory();   // ✅ 重新走后端
        });
    }

    // 删除确认事件
    const confirmDeleteBtn = document.getElementById('confirmDeleteBtn');
    if (confirmDeleteBtn) {
        confirmDeleteBtn.addEventListener('click', () => this.confirmDelete());
    }

    // 模态框关闭事件
    document.querySelectorAll('.modal-close, .modal [data-close]').forEach(elem => {
        if (elem) {
            elem.addEventListener('click', () => this.closeAllModals());
        }
    });

    // 键盘事件（ESC关闭模态框）
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.closeAllModals();
    });

    // ✅ 新增/编辑弹窗内分类联动（提出去绑定）
    const categoryLevel1 = document.getElementById('category-level1');
    if (categoryLevel1) {
        categoryLevel1.addEventListener('change', (e) =>
            this.handleCategoryChange(e.target.value, 'category-level2', 'category-level3'));
    }
    
    const categoryLevel2 = document.getElementById('category-level2');
    if (categoryLevel2) {
        categoryLevel2.addEventListener('change', (e) =>
            this.handleCategoryChange(e.target.value, 'category-level3'));
    }
    
    // 统一绑定三个统计弹窗的关闭按钮
    ['lowStockModal', 'skuSummaryModal', 'poInventoryModal'].forEach(id => {
        const btn = document.querySelector(`#${id} .modal-close`);
        if (btn) btn.addEventListener('click', () => this.closeAllModals());
    });
    
    // SKU 模糊下拉（新增/编辑弹窗）- 使用正确的输入框ID
    this.initAutocomplete('skuCodeInput', 'skuAutocompleteList', this.skuList, 'sku_code');
    // 库位模糊下拉（新增/编辑弹窗）
    this.initAutocomplete('location', 'locationAutocompleteList', this.inventoryList, 'location');
    
    // SKU 模糊下拉（新增/编辑弹窗）
    const skuInput = document.getElementById('skuCodeInput');
    if (skuInput) {
        skuInput.addEventListener('input', e => this.onSkuInput(e.target.value));
        // 点外部关闭
        document.addEventListener('click', ev => {
            if (!ev.target.closest('#skuCodeInput')) {
                const list = document.getElementById('skuAutocompleteList');
                if (list) {
                    list.style.display = 'none';
                }
            }
        });
    }
    
    const exportInventoryBtn = document.getElementById('exportInventoryBtn');
    if (exportInventoryBtn) {
        exportInventoryBtn.addEventListener('click', () => this.openExportModal());
    }

    // 库位输入时自动识别地域（手机端）
    const locationInput = document.getElementById('location');
    if (locationInput) {
        locationInput.addEventListener('input', e => this.onLocationInput(e.target.value));
    }

    // ============== 操作台物资筛选事件 ==============
    const workbenchSearchInput = document.getElementById('workbenchSearchInput');
    if (workbenchSearchInput) {
        workbenchSearchInput.addEventListener('input', () => this.handleWorkbenchFilterChange());
    }

    const workbenchRegionFilter = document.getElementById('workbenchRegionFilter');
    if (workbenchRegionFilter) {
        workbenchRegionFilter.addEventListener('change', () => this.handleWorkbenchFilterChange());
    }

    const workbenchQcTypeFilter = document.getElementById('workbenchQcTypeFilter');
    if (workbenchQcTypeFilter) {
        workbenchQcTypeFilter.addEventListener('change', () => this.handleWorkbenchFilterChange());
    }

    const workbenchHasStockFilter = document.getElementById('workbenchHasStockFilter');
    if (workbenchHasStockFilter) {
        workbenchHasStockFilter.addEventListener('change', () => this.handleWorkbenchFilterChange());
    }

    const workbenchLockStatusFilter = document.getElementById('workbenchLockStatusFilter');
    if (workbenchLockStatusFilter) {
        workbenchLockStatusFilter.addEventListener('change', () => this.handleWorkbenchFilterChange());
    }

    const workbenchStartDateFilter = document.getElementById('workbenchStartDateFilter');
    if (workbenchStartDateFilter) {
        workbenchStartDateFilter.addEventListener('change', () => this.handleWorkbenchFilterChange());
    }

    const workbenchEndDateFilter = document.getElementById('workbenchEndDateFilter');
    if (workbenchEndDateFilter) {
        workbenchEndDateFilter.addEventListener('change', () => this.handleWorkbenchFilterChange());
    }

    const workbenchResetBtn = document.getElementById('workbenchResetBtn');
    if (workbenchResetBtn) {
        workbenchResetBtn.addEventListener('click', () => this.resetWorkbenchFilters());
    }

    const workbenchRefreshStatsBtn = document.getElementById('workbenchRefreshStatsBtn');
    if (workbenchRefreshStatsBtn) {
        workbenchRefreshStatsBtn.addEventListener('click', () => this.loadWorkbenchStats());
    }

    // 操作台物资分页事件
    const workbenchPrevPage = document.getElementById('workbenchPrevPage');
    if (workbenchPrevPage) {
        workbenchPrevPage.addEventListener('click', () => this.workbenchPrevPage());
    }

    const workbenchNextPage = document.getElementById('workbenchNextPage');
    if (workbenchNextPage) {
        workbenchNextPage.addEventListener('click', () => this.workbenchNextPage());
    }

    const workbenchPageSizeSelect = document.getElementById('workbenchPageSizeSelect');
    if (workbenchPageSizeSelect) {
        workbenchPageSizeSelect.addEventListener('change', (e) => {
            this.workbenchPageSize = parseInt(e.target.value);
            this.workbenchCurrentPage = 1;
            this.doWorkbenchFrontFilter();
        });
    }
}

    /**
     * 加载地域数据（用于校验）
     */
    async loadRegions() {
        try {
            this.regions = await apiClient.getRegions();
            // 初始化库存表单中的地域选择器
            this.initRegionSelector();
        } catch (error) {
            this.showToast(`地域数据加载失败: ${error.message}`, 'warning');
            console.warn('地域数据加载失败，将跳过地域校验:', error);
            this.regions = [];
        }
    }
openExportModal() {
  if (!this.allInventory || this.allInventory.length === 0) {
    this.showToast('暂无数据可预览', 'warning');
    return;
  }

  this.allInventory.forEach(item => {
    if (!item.region_name || item.region_name === '-') {
      const prefix = item.inventory_code ? item.inventory_code.split('-')[0] : '';
      if (prefix) {
        const reg = this.regions.find(r => r.region_code.toUpperCase() === prefix.toUpperCase());
        item.region_name = reg ? reg.region_name : prefix;
      } else {
        item.region_name = '-';
      }
    }
  });

  const head = ['序号', '库存ID', '库存编号', 'SKU编号', '物品名称', '地域', '库位', '入库数量', '当前库存', '锁定状态', '质检类型', '采购单号', '入库人', '入库时间', '备注'];
  const rows = this.allInventory.map((item, index) => [
    index + 1,
    item.id,
    item.inventory_code,
    item.sku_code,
    this.getSkuName(item.sku_code),
    item.region_name || '-',
    item.location || '-',
    item.received_qty,
    item.current_qty,
    this.getLockStatusText(item.lock_status),
    this.getQualityCheckTypeText(item.qc_type),
    item.po_code || '-',
    item.received_by || '-',
    this.formatDateTime(item.created_at),
    item.notes || ''
  ]);

  const table = `
    <table class="preview-table">
      <thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((tr, i) => `<tr class="${i % 2 ? 'even' : 'odd'}">${tr.map(td => `<td>${td}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>`;

  document.getElementById('exportTableWrapper').innerHTML = table;
  document.getElementById('exportInventoryModal').classList.add('show');
  document.body.style.overflow = 'hidden';

  document.getElementById('downloadCsvBtn').onclick = () => this.downloadCsv();

  
}
downloadCsv() {
  if (!this.allInventory || this.allInventory.length === 0) {
    this.showToast('暂无数据可导出', 'warning');
    return;
  }

  this.allInventory.forEach(item => {
    if (!item.region_name || item.region_name === '-') {
      const prefix = item.inventory_code ? item.inventory_code.split('-')[0] : '';
      if (prefix) {
        const reg = this.regions.find(r => r.region_code.toUpperCase() === prefix.toUpperCase());
        item.region_name = reg ? reg.region_name : prefix;
      } else {
        item.region_name = '-';
      }
    }
  });

  const head = ['序号', '库存ID', '库存编号', 'SKU编号', '物品名称', '地域', '库位', '入库数量', '当前库存', '锁定状态', '质检类型', '采购单号', '入库人', '入库时间', '备注'];
  const rows = this.allInventory.map((item, index) => [
    index + 1,
    item.id,
    item.inventory_code,
    item.sku_code,
    this.getSkuName(item.sku_code),
    item.region_name || '-',
    item.location || '-',
    item.received_qty,
    item.current_qty,
    this.getLockStatusText(item.lock_status),
    this.getQualityCheckTypeText(item.qc_type),
    item.po_code || '-',
    item.received_by || '-',
    this.formatDateTime(item.created_at),
    item.notes || ''
  ]);

  const escapeCsv = (val) => {
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  };

  const csvContent = [head, ...rows]
    .map(row => row.map(escapeCsv).join(','))
    .join('\n');

  const BOM = '\uFEFF';
  const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' });
  const filename = `库存导出_${new Date().toISOString().slice(0, 10)}.csv`;
  
  if (navigator.userAgent.match(/mobile/i)) {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = filename;
      link.click();
      this.showToast('CSV下载成功', 'success');
    };
    reader.readAsDataURL(blob);
  } else {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    this.showToast('CSV下载成功', 'success');
  }
}
closeExportModal() {
  document.getElementById('exportInventoryModal').classList.remove('show');
  document.body.style.overflow = '';
}
   /**
 * 加载分类数据（3级分类）——过滤掉脏数据
 */
async loadCategories() {
  try {
    const all = await apiClient.getCategories();
    const cleaned = all.filter(c => !/level/i.test(c.name));
    this.categories = cleaned.filter(c => [21, 22, 30].includes(c.level_code));
    console.log('分类加载完成（已清洗）:', this.categories.length);

    /* 关键：数据回来后立即把一级写进弹窗下拉 */
    this.populateLevel1Categories('low');      // 低库存
    this.populateLevel1Categories('summary');  // SKU 汇总
  } catch (e) {
    this.showToast('分类加载失败', 'warning');
    this.categories = [];
  }
}
/**
 * 填充一级分类选项
 * @param {string} prefix - 前缀：'filter' 或 'form'
 */
populateLevel1Categories(prefix = 'filter') {
    const sel = document.getElementById(`${prefix}-category-level1`);
    if (!sel) {
        console.error(`❌ ${prefix}-category-level1 元素不存在，跳过初始化`);
        return;
    }
    
    // 清空并填充一级分类
    sel.innerHTML = '<option value="">一级分类</option>';
    const level1 = this.categories.filter(c => c.level_code === 21);
    level1.forEach(c => sel.add(new Option(c.name, c.id)));
    
    // 禁用并清空二三级
    ['2', '3'].forEach(l => {
        const next = document.getElementById(`${prefix}-category-level${l}`);
        if (next) {
            next.disabled = true;
            next.innerHTML = `<option value="">${l}级分类</option>`;
        }
    });
}
   /**
 * 加载SKU数据（包含分类信息）
 */
async loadSkus() {
    try {
        const response = await apiClient.getSkuList({ page: 1, page_size: 999 });
        this.skuList = response.items || [];
        
        // ✅ 验证数据完整性
        if (this.skuList.length > 0) {
            const sample = this.skuList[0];
            console.log('✅ SKU数据示例:', sample);
            if (!sample.hasOwnProperty('category_id')) {
                console.error('❌ SKU数据缺少 category_id 字段！');
                this.showToast('SKU数据格式错误：缺少分类信息', 'error');
            }
        }
        
        console.log(`✅ SKU数据加载完成: ${this.skuList.length} 条`);
    } catch (error) {
        this.showToast(`SKU数据加载失败: ${error.message}`, 'warning');
        console.warn('SKU数据加载失败，自动填充功能将受限:', error);
        this.skuList = [];
    }
}

// 扫码功能 - 入库扫SKU码
scanSkuCode() {
    var _this = this;
    console.log('===== 入库扫码按钮被点击 =====');
    
    // 先进行JSAPI鉴权
    var authPromise = window.feishuJsapiAuth ? window.feishuJsapiAuth() : Promise.resolve();
    
    authPromise.then(function() {
        console.log('JSAPI鉴权完成');
        var ttObj = window.tt;
        if (!ttObj || !ttObj.scanCode) {
            _this.showToast('请在飞书APP内扫码', 'warning');
            console.error('tt对象不存在');
            return;
        }
        
        ttObj.scanCode({
            scanType: ['qrCode', 'barCode'],
            barCodeInput: true,
            success: function(res) {
                console.log('扫码成功:', res);
                var code = res.result;
                if (!code) {
                    _this.showToast('扫码结果为空', 'warning');
                    return;
                }
                document.getElementById('skuCodeInput').value = code;
                document.getElementById('skuCode').value = code;
                _this.autoFillCategory(code);
                _this.loadPoBySku(code);
            },
            fail: function(res) {
                console.log('scanCode fail:', res);
                _this.showToast('扫码失败: ' + (res.errMsg || JSON.stringify(res)), 'error');
            }
        });
    }).catch(function(e) {
        console.error('JSAPI鉴权失败:', e);
        _this.showToast('扫码功能需要配置可信域名', 'error');
    });
}

// 扫码功能 - 入库扫库位码
scanLocationCode() {
    var _this = this;
    console.log('===== 库位扫码按钮被点击 =====');
    
    // 先进行JSAPI鉴权
    var authPromise = window.feishuJsapiAuth ? window.feishuJsapiAuth() : Promise.resolve();
    
    authPromise.then(function() {
        console.log('JSAPI鉴权完成');
        var ttObj = window.tt;
        if (!ttObj || !ttObj.scanCode) {
            _this.showToast('请在飞书APP内扫码', 'warning');
            console.error('tt对象不存在');
            return;
        }
        
        ttObj.scanCode({
            scanType: ['qrCode', 'barCode'],
            barCodeInput: true,
            success: function(res) {
                console.log('扫码成功:', res);
                var code = res.result;
                if (!code) {
                    _this.showToast('扫码结果为空', 'warning');
                    return;
                }
                document.getElementById('location').value = code;
                _this.onLocationInput(code);
            },
            fail: function(res) {
                console.log('scanCode fail:', res);
                _this.showToast('扫码失败: ' + (res.errMsg || JSON.stringify(res)), 'error');
            }
        });
    }).catch(function(e) {
        console.error('JSAPI鉴权失败:', e);
        _this.showToast('扫码功能需要配置可信域名', 'error');
    });
}

/**
 * 拍照功能（仅手机端飞书环境）
 */
takePhoto() {
    var _this = this;
    console.log('===== 拍照按钮被点击 =====');
    
    // 先进行JSAPI鉴权
    var authPromise = window.feishuJsapiAuth ? window.feishuJsapiAuth() : Promise.resolve();
    
    authPromise.then(function() {
        console.log('JSAPI鉴权完成');
        var ttObj = window.tt;
        if (!ttObj || !ttObj.chooseImage) {
            _this.showToast('请在飞书APP内使用拍照功能', 'warning');
            console.error('tt.chooseImage不存在');
            return;
        }
        
        ttObj.chooseImage({
            sourceType: ['camera'],
            count: 1,
            sizeType: ['compressed'],
            cameraDevice: 'back',
            isSaveToAlbum: '0',
            success: function(res) {
                console.log('拍照成功:', res);
                if (!res.tempFilePaths || res.tempFilePaths.length === 0) {
                    _this.showToast('拍照失败：未获取到图片', 'warning');
                    return;
                }
                
                var imagePath = res.tempFilePaths[0];
                console.log('图片路径:', imagePath);
                
                // 将图片添加到上传组件
                _this.addPhotoToUploader(imagePath);
            },
            fail: function(res) {
                console.log('拍照失败:', res);
                _this.showToast('拍照失败: ' + (res.errMsg || JSON.stringify(res)), 'error');
            }
        });
    }).catch(function(e) {
        console.error('JSAPI鉴权失败:', e);
        _this.showToast('拍照功能需要配置可信域名', 'error');
    });
}

/**
 * 将拍照图片添加到上传组件
 */
addPhotoToUploader(imagePath) {
    var _this = this;
    
    // 如果图片上传组件未初始化，先初始化
    if (!this.imageUploadComponent) {
        this.initImageUploadComponent(null);
    }
    
    // 飞书返回的tempFilePath是ttfile://协议
    // 需要将其转换为File对象才能被上传组件处理
    if (imagePath.startsWith('ttfile://')) {
        // 使用fetch获取图片数据并转换为Blob
        fetch(imagePath)
            .then(function(response) { return response.blob(); })
            .then(function(blob) {
                var file = new File([blob], 'photo_' + Date.now() + '.jpg', { type: 'image/jpeg' });
                
                // 使用上传组件的previewFiles方法添加图片
                _this.imageUploadComponent.previewFiles([file]);
                
                console.log('拍照图片已添加到上传组件');
                _this.showToast('拍照成功，图片已添加', 'success');
            })
            .catch(function(error) {
                console.error('处理拍照图片失败:', error);
                _this.showToast('处理图片失败', 'error');
            });
    } else {
        // 如果不是ttfile协议，直接使用路径
        var tempImage = {
            id: 'temp-photo-' + Date.now(),
            url: imagePath,
            thumbnail_url: imagePath,
            original_filename: '拍照_' + new Date().toLocaleTimeString() + '.jpg',
            is_primary: _this.imageUploadComponent.images.length === 0 ? 1 : 0,
            isTemp: true
        };
        
        _this.imageUploadComponent.images.push(tempImage);
        _this.imageUploadComponent.renderPreviewList();
        
        console.log('拍照图片已添加到上传组件');
        _this.showToast('拍照成功，图片已添加', 'success');
    }
}

// 库位输入时自动识别地域
onLocationInput(locationCode) {
    if (!locationCode || !this.regions || this.regions.length === 0) return;
    
    // 提取库位码第一个-之前的部分作为地域前缀
    const prefix = locationCode.split('-')[0].toUpperCase();
    if (!prefix) return;
    
    // 查找匹配的地域
    const matchedRegion = this.regions.find(r => r.region_code.toUpperCase() === prefix);
    
    if (matchedRegion) {
        const regionSelect = document.getElementById('regionId');
        if (regionSelect && regionSelect.value !== String(matchedRegion.id)) {
            regionSelect.value = String(matchedRegion.id);
            console.log('自动识别地域:', matchedRegion.region_name, matchedRegion.region_code);
        }
    }
}

onSkuInput(keyword) {
  const box = document.getElementById('skuAutocompleteList');
  const hidden = document.getElementById('skuCode');
  if (!keyword) { 
      box.style.display = 'none'; 
      hidden.value = ''; 
      return; 
  }

  keyword = keyword.toLowerCase();
  const hits = this.skuList
    .filter(s => s.sku_code.toLowerCase().includes(keyword) ||
                 s.name.toLowerCase().includes(keyword))
    .slice(0, 15);
  
  if (!hits.length) { 
      box.style.display = 'none'; 
      return; 
  }

  // ✅ 在DOM元素中存储category_id，避免二次查找
  box.innerHTML = hits.map(s =>
    `<div class="autocomplete-item" 
          data-code="${s.sku_code}" 
          data-category="${s.category_id || ''}">
          ${s.sku_code} - ${s.name}
      </div>`
  ).join('');
  
  box.style.display = 'block';

  box.querySelectorAll('.autocomplete-item').forEach(el =>
    el.addEventListener('mousedown', e => {
      e.preventDefault();
      const code = el.dataset.code;
      const categoryId = el.dataset.category; // ✅ 直接获取分类ID
      
      document.getElementById('skuCodeInput').value = code;
      hidden.value = code;
      box.style.display = 'none';
      
      // ✅ 自动填充分类（关键）
      if (categoryId) {
          this.autoFillCategoryById(categoryId);
      } else {
          // 回退方案：按SKU编码查找
          this.autoFillCategory(code);
      }
      
      // 加载采购单
      this.loadPoBySku(code);
    })
  );
  this.syncWorkbenchItemName();
}

/**
 * 根据SKU编码自动填充分类（回退方案）
 * @param {string} skuCode - SKU编码
 */
autoFillCategory(skuCode) {
    if (!skuCode) {
        console.log('⚠️ SKU为空，不自动填充分类');
        return;
    }

    const sku = this.skuList.find(s => s.sku_code === skuCode);
    if (!sku) {
        console.warn(`❌ 未找到SKU: ${skuCode}`);
        return;
    }

    if (!sku.category_id) {
        console.warn(`⚠️ SKU ${skuCode} 未绑定分类`);
        return;
    }

    console.log(`✅ 找到SKU ${skuCode}，自动填充分类ID: ${sku.category_id}`);
    this.autoFillCategoryById(sku.category_id);
}
    /**
     * 加载库存列表数据
     */
/**
 * 加载库存列表数据（已修复空日期问题）
 */
async loadInventory() {
    try {
        this.showLoading(true);
        const filters = this.getFilterParams() || {};
        const response = await apiClient.getInventoryItems({
            ...filters,
            page: 1,
            page_size: 9999
        });

        this.allInventory = response.items || [];

        // 补齐地域名称
        this.allInventory.forEach(item => {
            if (item.region_id) {
                const reg = this.regions.find(r => r.id == item.region_id);
                item.region_name = reg ? reg.region_name : this.getRegionNameByCode(item.inventory_code);
            } else {
                item.region_name = this.getRegionNameByCode(item.inventory_code);
            }
        });

        // 补齐 SKU 名称（仅当后端未返回时）
        this.allInventory.forEach(item => {
            if (!item.sku_name || item.sku_name === '-') {
                const sku = this.skuList.find(s => s.sku_code === item.sku_code);
                item.sku_name = sku ? sku.name : '-';
            }
        });

        // 统一时间字段
        this.allInventory.forEach(it => {
            it.created_at = it.received_date || it.created_at || new Date().toISOString();
        });

        // ✅ 关键修改1：先执行前端筛选，生成当前页的 inventoryList
        this.doFrontFilter();

        // ✅ 关键修改2：为当前页的 inventoryList 加载主图
        await this.loadInventoryImages();

        // ✅ 关键修改3：重新渲染表格（此时图片URL已存在）
        this.renderInventoryList();

        this.loadInventoryStats();
        this.showEmptyState(this.inventoryList.length === 0);
        this.showLoading(false);
    } catch (error) {
        this.showLoading(false);
        this.showToast(`库存数据加载失败: ${error.message}`, 'error');
        console.error('库存加载错误:', error);
    }
}

    safeSetText(id, val) {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    }

    /**
     * 加载库存统计数据
     */
    async loadInventoryStats() {
        try {
            const filters = this.getFilterParams();
            const stats = await apiClient.getInventoryStats(filters);

            // 更新统计卡片 - 兼容两种字段名格式
            this.safeSetText('totalBatches', stats.total_batches || 0);
            this.safeSetText('totalReceivedQty', stats.total_received_qty || stats.total_received || 0);
            this.safeSetText('totalCurrentQty', stats.total_current_qty || stats.total_current || 0);
            this.safeSetText('totalOutboundQty', stats.total_outbound_qty || 0);
            this.safeSetText('utilizationRate', stats.utilization_rate ? `${stats.utilization_rate}%` : '0%');
            this.safeSetText('zeroStockBatches', stats.zero_stock_batches || stats.zero_stock || 0);
            this.safeSetText('activeBatches', stats.active_batches || stats.active || 0);
            this.safeSetText('lockedBatches', stats.locked_batches || 0);
        } catch (error) {
            console.warn('统计数据加载失败:', error);
        }
    }

    /**
     * 渲染库存列表
     */
    renderInventoryList() {
        const tbody = document.getElementById('inventoryTableBody');
        if (this.inventoryList.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="13" class="text-center text-muted" style="padding: 2rem;">
                        <i class="fas fa-box-open"></i> 没有找到匹配的库存记录
                    </td>
                </tr>
            `;
            return;
        }

        tbody.innerHTML = this.inventoryList.map(item => `
            <tr>
                <td>${item.id}</td>
                <td>${this.escapeHtml(item.inventory_code)}</td>
                <td>${this.escapeHtml(item.sku_code)}</td>
                <td>${this.getDisplayName(item)}</td>
                <td>${this.renderPrimaryImage(item)}</td>
                <td>${this.getRegionNameByCode(item.inventory_code)}</td>
                <td>${this.escapeHtml(item.location || '-')}</td>
                <td>${item.received_qty}</td>
                <td class="${item.current_qty <= 0 ? 'text-danger' : ''}">${item.current_qty}</td>
                <td>
                <span class="${this.getQualityCheckTypeClass(item.qc_type)}" 
                      title="${item.qc_type === 0 ? '需仓库质检' : item.qc_type === 1 ? '免检物品' : '代工厂预检'}">
                    ${this.getQualityCheckTypeText(item.qc_type)}
                </span>
            </td>
                <td>
                    <span class="status-badge lock-status-${item.lock_status}">
                        ${this.getLockStatusText(item.lock_status)}
                    </span>
                </td>
                <td class="mobile-hide">${this.escapeHtml(item.po_code || '-')}</td>
                <td>${this.escapeHtml(item.received_by || '-')}</td>
                <td>${this.formatDateTime(item.created_at)}</td>
                <td>
                    <div class="action-buttons">
                        <button class="action-btn view" onclick="console.log('点击查看，ID=', ${item.id}); inventoryManager.showDetailModal(${item.id})" title="查看">
                            <i class="fas fa-eye"></i>
                        </button>
                        <button class="action-btn edit" onclick="console.log('点击编辑，ID=', ${item.id}); inventoryManager.showEditModal(${item.id})" 
                            ${item.lock_status === 2 ? 'disabled' : ''}>
                            <i class="fas fa-edit"></i>
                        </button>
                        <button class="action-btn delete" onclick="console.log('点击删除，ID=', ${item.id}); inventoryManager.showDeleteModal(${item.id})"
    ${item.lock_status !== 0 || item.current_qty > 0 ? 'disabled' : ''} title="删除">
    <i class="fas fa-trash"></i>
</button>
<button class="action-btn lock" onclick="console.log('点击锁定，ID=', ${item.id}); inventoryManager.showLockStatusModal(${item.id})"
        title="修改锁定状态">
  <i class="fas fa-lock"></i>
</button>
                    </div>
                </td>
            </tr>
        `).join('');

        // 更新分页信息
        this.updatePagination();
    }

/**
 * 显示新增库存模态框
 */
showAddModal() {
    this.currentEditId = null;
    this.currentLocationCode = null; // 首次打开时清空保留的库位码
    document.getElementById('modalTitle').textContent = '新增入库记录';
    document.getElementById('submitBtn').innerHTML = '<i class="fas fa-save"></i> 保存';

    document.getElementById('inventoryForm').reset();
    document.getElementById('inventoryId').value = '';
    const itemNameGroup = document.getElementById('workbenchItemNameGroup');
    const itemNameInput = document.getElementById('workbenchItemName');
    if (itemNameGroup) itemNameGroup.style.display = 'none';
    if (itemNameInput) {
        itemNameInput.value = '';
        itemNameInput.readOnly = false;
        itemNameInput.style.backgroundColor = '';
    }
    
    // ✅ 确保分类数据已加载
    if (this.categories.length === 0) {
        console.log('🔄 分类数据未就绪，等待加载...');
        this.loadCategories().then(() => {
            this.populateLevel1Categories('form');
            this.resetFormCategorySelection();
        });
    } else {
        this.populateLevel1Categories('form');
        this.resetFormCategorySelection();
    }
    const qcTypeSelect = document.getElementById('qcType');
    if (qcTypeSelect) {
        qcTypeSelect.value = '0';
        qcTypeSelect.disabled = false; // 新增时可编辑
    }
    // 绑定事件（必须在DOM加载后）
    setTimeout(() => this.bindFormCategoryEvents(), 50);

    // 采购单下拉恢复初始状态
    const poSelect = document.getElementById('poCodeSelect');
    poSelect.innerHTML = '<option value="">-- 请输入SKU后自动加载 --</option>';
    poSelect.disabled = true;
    document.getElementById('poCode').value = '';
    document.getElementById('poHelp').textContent = '输入SKU后自动列出可入库采购单';

    this.initImageUploadComponent(null);
    
    // 强制清空入库人和申请人输入框并重新填充
    const receivedByInput = document.getElementById('receivedBy');
    if (receivedByInput) {
        receivedByInput.value = '';
    }
    const applicantInput = document.getElementById('outboundApplicant');
    if (applicantInput) {
        applicantInput.value = '';
    }
    
    // 打开弹窗后自动填充入库人
    console.log('打开新增弹窗，尝试填充入库人/申请人');
    this.fillApplicantFromFeishu();
    
    document.getElementById('inventoryModal').classList.add('show');
    document.body.style.overflow = 'hidden';
}

/**
 * 绑定新增/编辑弹窗的分类联动事件
 */
bindFormCategoryEvents() {
    const l1 = document.getElementById('form-category-level1');
    const l2 = document.getElementById('form-category-level2');
    const l3 = document.getElementById('form-category-level3');
    
    if (!l1) {
        console.error('❌ form-category-level1 元素未找到！请检查HTML结构');
        this.showToast('界面初始化失败：分类选择器不存在', 'error');
        return;
    }
    
    // 解绑旧事件，防止重复绑定
    l1.onchange = null;
    if (l2) l2.onchange = null;
    if (l3) l3.onchange = null;
    
    // 绑定新事件
    l1.onchange = () => this.handleCategoryChange(l1.value, 'form-category-level2', 'form-category-level3');
    if (l2) l2.onchange = () => this.handleCategoryChange(l2.value, 'form-category-level3');
    if (l3) l3.onchange = () => this.updateCategoryHidden('form');
}
/**
 * 根据库存编号前缀反查地域名称
 * 支持 1 位或多位字母，直到第一个 '-' 为止
 */
getRegionNameByCode(inventoryCode) {
    if (!inventoryCode) return '-';
    // 匹配开头连续的字母（不区分大小写）
    const m = inventoryCode.match(/^([A-Z]+)/i);
    if (!m) return '-';
    const prefix = m[1].toUpperCase();   // GZ | SZ | X | B ...
    const reg = this.regions.find(r => r.region_code === prefix);
    return reg ? reg.region_name : '-';
}

/* 显示库存锁定弹窗 */
async showLockStatusModal(id){
  try{
    const item = await apiClient.getInventoryItem(id);
    if (!item) {
        this.showToast('库存记录不存在，可能已被删除', 'error');
        await this.loadInventory();
        return;
    }
    this.currentLockId = id;               // 保存待提交ID
    document.getElementById('invLockCode').textContent      = item.inventory_code;
    document.getElementById('invLockCurStatus').textContent = this.getLockStatusText(item.lock_status);
    document.getElementById('invLockNewStatus').value       = item.lock_status;
    document.getElementById('invLockReason').value          = '';
    document.getElementById('inventoryLockModal').classList.add('show');
    document.body.style.overflow = 'hidden';
  }catch(e){
    console.error('获取库存信息失败:', e);
    if (e.message.includes('404') || e.message.includes('不存在')) {
        this.showToast('库存记录不存在，可能已被删除', 'error');
        await this.loadInventory();
    } else {
        this.showToast('获取库存信息失败：'+e.message,'error');
    }
  }
}

async showEditModal(id) {
  try {
    const item = await apiClient.getInventoryItem(id);
    this.currentEditId = id;

    document.getElementById('modalTitle').textContent = '编辑库存记录';
    document.getElementById('submitBtn').innerHTML = '<i class="fas fa-save"></i> 更新';

    // ✅ 关键：初始化分类选择器
    this.populateLevel1Categories('form');
    
    // ✅ 只读字段（不可改）
    const readOnlyHTML = `
      <input type="hidden" id="inventoryId" value="${item.id}">

      <div class="form-group readonly">
        <label>库存编号</label>
        <div class="static-text">${this.escapeHtml(item.inventory_code)}</div>
      </div>

      <div class="form-group readonly">
        <label>SKU 编号</label>
        <div class="static-text">
          ${this.escapeHtml(item.sku_code)} - ${this.getSkuName(item.sku_code)}
        </div>
      </div>

      <div class="form-group readonly">
        <label>地域</label>
        <div class="static-text">${this.getRegionNameByCode(item.inventory_code)}</div>
      </div>

      <div class="form-group readonly">
        <label>分类</label>
        <div class="static-text">${this.getCategoryPathName(item.category_id)}</div>
      </div>

      <div class="form-group readonly">
        <label>采购单号</label>
        <div class="static-text">${this.escapeHtml(item.po_code || '-')}</div>
      </div>
      <div class="form-group readonly">
                <label>质检类型</label>
                <div class="static-text">
                    <span class="${this.getQualityCheckTypeClass(item.qc_type)}">
                        ${this.getQualityCheckTypeText(item.qc_type)}
                    </span>
                    <small style="color:#666;margin-left:8px;">
                        ${item.qc_type === 0 ? '需等待质检合格后方可出库' : 
                          item.qc_type === 1 ? '可直接出库' : '代工厂已检测，可直接使用'}
                    </small>
                </div>
            </div>
    `;

    // ✅ 可编辑字段（仅两项）
    const editableHTML = `
      <div class="form-group">
        <label for="location">库位 <span class="required">*</span></label>
        <input type="text" id="location" class="form-input" required value="${this.escapeHtml(item.location || '')}" placeholder="如：A区-01-02">
      </div>

      <div class="form-group">
        <label for="notes">备注</label>
        <textarea id="notes" class="form-input" rows="3" placeholder="可选备注">${this.escapeHtml(item.notes || '')}</textarea>
      </div>

      <div id="inventory-image-upload"></div>

      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" onclick="inventoryManager.closeAllModals()">取消</button>
        <button type="submit" class="btn btn-primary" id="submitBtn">
          <i class="fas fa-save"></i> 更新
        </button>
      </div>
    `;

    // ✅ 整个表单内容替换
    document.getElementById('inventoryForm').innerHTML = readOnlyHTML + editableHTML;

    // ✅ 设置分类值（关键）
    if (item.category_id) {
      this.setFormCategorySelection(item.category_id);
    }

    // ✅ 初始化图片上传组件
    this.initImageUploadComponent(item.id);

    // ✅ 显示弹窗
    document.getElementById('inventoryModal').classList.add('show');
    document.body.style.overflow = 'hidden';

  } catch (error) {
    console.error('加载库存详情失败:', error);
    if (error.message.includes('404') || error.message.includes('不存在')) {
        this.showToast('库存记录不存在，可能已被删除', 'error');
        await this.loadInventory();
    } else {
        this.showToast(`加载库存详情失败: ${error.message}`, 'error');
    }
  }
}
async confirmInvLockUpdate(){
  if(!this.currentLockId) return;

  const newStatus = parseInt(document.getElementById('invLockNewStatus').value, 10);
  const reason    = document.getElementById('invLockReason').value.trim() || '手动调整';

  if(![0,1,2].includes(newStatus)){
    this.showToast('无效的锁定状态值','error');
    return;
  }

  try{
    // 1. 原生 fetch 保证方法、路径绝对正确
    const token   = localStorage.getItem('token') || '';
    const raw = await fetch(`${window.APP_CONFIG?.api?.baseURL || 'http://localhost:8090'}/api/inventory/${this.currentLockId}/lock-status`,{
      method: 'PUT',
      headers:{
        'Content-Type':'application/json',
        'Accept':'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({lock_status:newStatus,reason})
    });

    if(!raw.ok){
      // 把后端返回的 message 抛出来
      const err = await raw.json().catch(()=>({message:raw.statusText}));
      throw new Error(err.message || raw.statusText);
    }

    const res = await raw.json();
    this.showToast(res.message || '锁定状态已更新','success');
  }catch(e){
    console.error('锁定失败：',e);
    this.showToast(`更新失败：${e.message}`,'error');
  }finally{
    this.closeAllModals();
    this.currentLockId = null;
    await this.loadInventory();
  }
}
/**
 * 处理库存表单提交（新增 / 编辑）
 * 方案 2：编辑模式只读 location、notes，其余字段完全不读
 */
async handleInventorySubmit(e) {
  e.preventDefault();

  /* ================= 编辑模式：只传后端允许的两项 ================= */
  if (this.currentEditId) {
    const locationEl = document.getElementById('location');
    const notesEl    = document.getElementById('notes');

    const payload = {
      location: locationEl ? locationEl.value.trim() : '',   // 允许空串
      notes:    notesEl    ? notesEl.value.trim()    : ''
    };

    if (!payload.location) {
      this.showToast('库位不能为空', 'warning');
      this.showErrorModal('库位不能为空，请输入库位信息');
      return;
    }

    console.log('🔥 实际发送的 PUT 体', payload);
    await apiClient.updateInventoryItem(this.currentEditId, payload);
    this.showToast('库存记录更新成功', 'success');

    // 编辑模式下不处理图片，直接跳转
    this.closeAllModals();
    await this.loadInventory();
    return;
  }

    /* ================= 新增模式：保持原整套逻辑 ================= */
  try {
    // 1. 收集字段
     const skuValue = document.getElementById('skuCode').value.trim();
     const formData = {
       sku_code: skuValue ? skuValue : null,
       region_id: document.getElementById('regionId').value.trim(),
       location: document.getElementById('location').value.trim() || null,
       po_code: document.getElementById('poCode').value.trim() || null,
       category_id: document.getElementById('selectedCategoryId').value || null,
       notes: document.getElementById('notes').value.trim() || null,
       qc_type: parseInt(document.getElementById('qcType').value, 10) || 0,
       received_by: document.getElementById('receivedBy').value.trim() || null
     };

    // 2. 校验
    if (!formData.region_id) { 
        this.showToast('请选择地域', 'error'); 
        this.showErrorModal('请选择入库的地域');
        return; 
    }
    // if (!formData.category_id) { 
    //     this.showToast('请选择分类', 'warning'); 
    //     this.showErrorModal('请选择物品分类');
    //     return; 
    // }
    // SKU编号现在为可选项，不再强制验证
    if (!this.regions.some(r => r.id == formData.region_id)) {
        this.showToast('选择的地域不存在', 'error'); 
        this.showErrorModal('选择的地域不存在，请重新选择');
        return; 
    }
    if (formData.location === '操作台') {
      const skuCode = skuValue ? skuValue : null;
      const itemName = document.getElementById('workbenchItemName')?.value.trim();
      formData.item_name = itemName || null;
      
      // 校验：必须有SKU或物品名称
      if (!skuCode && !itemName) {
        this.showToast('操作台物资请选择SKU或输入物品名称', 'error');
        return;
      }
    } else {
      formData.item_name = null;
    }

    const receivedQty = parseInt(document.getElementById('receivedQty').value, 10);
    if (!receivedQty || receivedQty <= 0) { 
        this.showToast('入库数量必须大于0', 'error'); 
        this.showErrorModal('入库数量必须大于0，请输入正确的数量');
        return; 
    }
    formData.received_qty = receivedQty;

    // 3. 自动补分类
    if (!formData.category_id) {
      const skuDetail = this.skuList.find(s => s.sku_code === formData.sku_code);
      if (skuDetail?.category_id) formData.category_id = skuDetail.category_id;
    }

    // 4. 创建库存
    const result = await apiClient.createInventoryItem(formData);
    this.showToast(`库存记录创建成功（${this.getQualityCheckTypeText(formData.qc_type)}）`, 'success');

    // 5. 图片上传（新增模式）
    if (this.imageUploadComponent && this.imageUploadComponent.getUploadQueue().length > 0) {
      try {
        await this.imageUploadComponent.uploadQueuedFiles(result.id);
      } catch (uploadError) {
        console.error('图片上传失败:', uploadError);
        this.showToast(`图片上传失败: ${uploadError.message}`, 'warning');
      }
    }

    // 保存当前库位码用于继续入库
    this.currentLocationCode = formData.location;

    // 6. 显示继续入库确认弹窗
    document.getElementById('continueInboundModal').classList.add('show');
  } catch (err) {
    this.showToast(`操作失败: ${err.message}`, 'error');
    this.showErrorModal(`入库操作失败：${err.message}`);
  }
}

/**
 * 处理继续入库弹窗
 * @param {boolean} continueFlag - true=继续入库，false=退出
 */
handleContinueInbound(continueFlag) {
  document.getElementById('continueInboundModal').classList.remove('show');
  
  if (continueFlag) {
    // 继续入库：保留库位码，清空SKU和数量
    document.getElementById('skuCodeInput').value = '';
    document.getElementById('skuCode').value = '';
    document.getElementById('receivedQty').value = '';
    document.getElementById('notes').value = '';
    
    // 恢复采购单下拉
    const poSelect = document.getElementById('poCodeSelect');
    poSelect.innerHTML = '<option value="">-- 请输入SKU后自动加载 --</option>';
    poSelect.disabled = true;
    document.getElementById('poCode').value = '';
    document.getElementById('poHelp').textContent = '输入SKU后自动列出可入库采购单';
    
    // 重新初始化图片上传组件
    this.initImageUploadComponent(null);
    
    // 库位码保留
    const locationInput = document.getElementById('location');
    if (locationInput && this.currentLocationCode) {
      locationInput.value = this.currentLocationCode;
    }
    
    // 重新填充入库人
    this.fillApplicantFromFeishu();
    
    // 聚焦到SKU输入框
    setTimeout(() => {
      document.getElementById('skuCodeInput')?.focus();
    }, 100);
    
    this.showToast('请继续扫描或输入SKU码', 'info');
  } else {
    // 退出：关闭弹窗并刷新列表
    this.closeAllModals();
    this.loadInventory();
  }
}

/**
 * 关闭继续入库弹窗（等同于退出）
 */
closeContinueInboundModal() {
  document.getElementById('continueInboundModal').classList.remove('show');
  this.closeAllModals();
  this.loadInventory();
}

    /**
     * 显示出库模态框
     */
    async showOutboundModal(id) {
        try {
            this.currentOutboundId = id;
            const item = await apiClient.getInventoryItem(id);

            // 填充出库表单
            document.getElementById('outboundInventoryId').value = item.id;
            document.getElementById('outboundInventoryCodeInput').value = item.inventory_code;
            document.getElementById('outboundSkuCodeInput').value = item.sku_code;
            document.getElementById('outboundSkuName').value = item.sku_name || '-';
            document.getElementById('outboundCurrentQty').value = item.current_qty;
            document.getElementById('outboundQty').max = item.current_qty;
            document.getElementById('outboundQty').value = 1;
            document.getElementById('outboundNotes').value = '';

            // 显示模态框
            document.getElementById('outboundModal').classList.add('show');
            document.body.style.overflow = 'hidden';
        } catch (error) {
            this.showToast(`加载库存信息失败: ${error.message}`, 'error');
        }
    }

    /**
     * 处理出库提交
     */
    async handleOutboundSubmit(e) {
        e.preventDefault();
        if (!this.currentOutboundId) return;

        const outboundData = {
            outbound_qty: parseInt(document.getElementById('outboundQty').value, 10),
            applicant: document.getElementById('outboundApplicant').value.trim(),
            notes: document.getElementById('outboundNotes').value.trim() || null
        };

        // 出库校验
        if (!outboundData.outbound_qty || outboundData.outbound_qty <= 0) {
            this.showToast('出库数量必须大于0', 'error');
            this.showErrorModal('出库数量必须大于0，请输入正确的数量');
            return;
        }
        if (!outboundData.applicant) {
            this.showToast('申请人为必填项', 'error');
            this.showErrorModal('申请人为必填项，请填写申请人');
            return;
        }

        try {
            await apiClient.updateInventoryQty(this.currentOutboundId, outboundData);
            this.showToast('库存出库操作成功', 'success');
            this.closeAllModals();
            await this.loadInventory();
        } catch (error) {
            this.showToast(`出库失败: ${error.message}`, 'error');
            this.showErrorModal(`出库操作失败：${error.message}`);
        }
    }

    /**
     * 显示删除确认模态框
     */
    async showDeleteModal(id) {
    try {
        const item = await apiClient.getInventoryItem(id);
        if (!item) {
            this.showToast('库存记录不存在，可能已被删除', 'error');
            await this.loadInventory();
            return;
        }

        this.currentDeleteId = id;
        document.getElementById('deleteItemName').textContent = item.inventory_code;
        document.getElementById('deleteItemStock').textContent = item.current_qty;
        document.getElementById('deleteItemLockStatus').textContent = this.getLockStatusText(item.lock_status);

        // 清除之前的提示信息
        const deleteModalBody = document.getElementById('deleteModal').querySelector('.modal-body');
        deleteModalBody.innerHTML = `
            <p>确定要删除库存记录 "<span id="deleteItemName"></span>" 吗？</p>
            <p>当前库存: <span id="deleteItemStock"></span></p>
            <p>锁定状态: <span id="deleteItemLockStatus" class="badge"></span></p>
            <p class="text-warning"><i class="fas fa-info-circle"></i> 只有库存为0且未锁定的记录才能删除，此操作不可撤销。</p>
        `;

        document.getElementById('deleteModal').classList.add('show');
        document.body.style.overflow = 'hidden';
    } catch (error) {
        console.error('获取库存信息失败:', error);
        if (error.message.includes('404') || error.message.includes('不存在')) {
            this.showToast('库存记录不存在，可能已被删除', 'error');
            await this.loadInventory();
        } else {
            this.showToast(`获取库存信息失败: ${error.message}`, 'error');
        }
    }
}

    /**
     * 确认删除
     */
    async confirmDelete() {
    if (!this.currentDeleteId) return;

    try {
        const item = await apiClient.getInventoryItem(this.currentDeleteId);

        // 校验库存数量和锁定状态
        if (item.lock_status !== 0) {
            this.showToast('仅未锁定记录可删除', 'warning');
            return;
        }
        if (item.current_qty > 0) {
            this.showToast('库存必须为 0 才能删除', 'warning');
            return;
        }

        await apiClient.deleteInventoryItem(this.currentDeleteId);
        this.showToast('库存记录删除成功', 'success');
        this.closeAllModals();
        await this.loadInventory();
    } catch (error) {
        this.showToast(`删除失败: ${error.message}`, 'error');
    }
}

    /**
     * 按采购单查询库存
     */
    async searchPoInventory() {
        const poCode = document.getElementById('poSearchInput').value.trim();
        if (!poCode) {
            this.showToast('请输入采购单号', 'warning');
            return;
        }

        try {
            document.getElementById('poInventoryLoading').style.display = 'flex';
            const result = await apiClient.getInventoryByPo(poCode);

            document.getElementById('poInventoryInfo').textContent = `采购单 ${poCode} 关联的库存记录（共 ${result.items.length} 条）`;

            const tbody = document.getElementById('poInventoryTableBody');
            if (result.items.length === 0) {
                tbody.innerHTML = `<tr><td colspan="8" class="text-center text-muted">该采购单无关联库存记录</td></tr>`;
            } else {
                tbody.innerHTML = result.items.map(item => `
                    <tr>
                        <td>${item.id}</td>
                        <td>${this.escapeHtml(item.inventory_code)}</td>
                        <td>${this.escapeHtml(item.sku_code)}</td>
                        <td>${this.escapeHtml(item.sku_name || '-')}</td>
                        <td>${this.escapeHtml(item.location || '-')}</td>
                        <td>${item.received_qty}</td>
                        <td>${item.current_qty}</td>
                        <td>${this.formatDateTime(item.created_at)}</td>
                    </tr>
                `).join('');
            }
        } catch (error) {
            this.showToast(`查询失败: ${error.message}`, 'error');
        } finally {
            document.getElementById('poInventoryLoading').style.display = 'none';
        }
    }

getFilterParams() {
    const raw = {
        qc_type: (() => {
            const el = document.getElementById('qcTypeFilter');
            if (!el) return null;
            const v = el.value;
            return v !== '' ? parseInt(v, 10) : null;
        })(),
        region_id: (() => {
            const el = document.getElementById('regionFilter');
            if (!el) return null;
            const v = el.value;
            return v !== '' ? parseInt(v, 10) : null;
        })(),
        keyword: (() => {
            const el = document.getElementById('searchInput');
            return el ? el.value.trim() || null : null;
        })(),
        start_date: (() => {
            const el = document.getElementById('startDateFilter');
            return el ? el.value || null : null;
        })(),
        end_date: (() => {
            const el = document.getElementById('endDateFilter');
            return el ? el.value || null : null;
        })(),
        has_stock: (() => {
            const el = document.getElementById('hasStockFilter');
            if (!el) return null;
            const v = el.value;
            return v === 'true' ? true : v === 'false' ? false : null;
        })(),
        lock_status: (() => {
            const el = document.getElementById('lockStatusFilter');
            if (!el) return null;
            const v = el.value;
            return v !== '' ? parseInt(v, 10) : null;
        })(),
        category_id: (() => {
            const el = document.getElementById('filterSelectedCategoryId');
            return el ? el.value || null : null;
        })(),
    };

    return Object.fromEntries(
        Object.entries(raw).filter(([, v]) => v !== null && v !== undefined && v !== '')
    );
}
/**
 * 根据 SKU 编号自动带出分类
 */
autoFillCategory(skuCode) {
    if (!skuCode) return;

    // 1. 拿 SKU
    const sku = this.skuList.find(s => s.sku_code === skuCode);
    if (!sku || !sku.category_id) return;   // 没有分类就停在这里

    // 2. 写隐藏域
    document.getElementById('selectedCategoryId').value = sku.category_id;

    // 3. 一次性把完整路径展开到三级下拉
    this.setFormCategorySelection(sku.category_id);
}
/**
 * 通过分类ID直接填充选择器（高性能版）
 * @param {string|number} categoryId - SKU绑定的分类ID
 */
autoFillCategoryById(categoryId) {
    if (!categoryId) {
        console.warn('⚠️ 分类ID为空，无法填充');
        return;
    }
    
    console.log(`✅ 开始自动填充分类，ID: ${categoryId}`);
    
    // 确保分类选择器已初始化
    const l1 = document.getElementById('form-category-level1');
    if (!l1) {
        console.error('❌ form-category-level1 元素不存在');
        return;
    }
    
    if (l1.options.length <= 1) {
        console.log('🔄 分类选择器未填充，先加载一级分类');
        this.populateLevel1Categories('form');
    }
    
    // 设置分类路径
    this.setFormCategorySelection(categoryId, 'form');
    document.getElementById('selectedCategoryId').value = categoryId;
    
    console.log(`✅ 分类自动填充完成: ${categoryId}`);
}
    /**
     * 处理筛选条件变化
     */
    handleFilterChange() {
        this.currentPage = 1; // 重置到第一页
        this.doFrontFilter();
    }
/**
 * 前端筛选逻辑（按需筛选已加载的数据）
 */
doFrontFilter() {
    const filters = this.getFilterParams();
    let data = this.allInventory || [];

    // 显示所有通用物资，不做库位筛选

    /* 综合搜索关键词 - 搜索多个字段 */
    if (filters.keyword) {
        const reg = new RegExp(filters.keyword, 'i');
        data = data.filter(r =>
            reg.test(r.inventory_code) ||
            reg.test(r.sku_code) ||
            reg.test(r.sku_name || '') ||
            reg.test(r.location || '') ||
            reg.test(r.po_code || '') ||
            reg.test(r.notes || '')
        );
    }

    /* 分类筛选 */
    if (filters.category_id) {
        data = data.filter(r => this.isInSelectedCategory(r.category_id, filters.category_id));
    }

    /* 是否有库存 */
    if (filters.has_stock === true) {
        data = data.filter(r => r.current_qty > 0);
    } else if (filters.has_stock === false) {
        data = data.filter(r => r.current_qty <= 0);
    }

    /* 锁定状态筛选 */
    if (filters.lock_status !== null && filters.lock_status !== undefined) {
        data = data.filter(r => r.lock_status === filters.lock_status);
    }
     if (filters.qc_type !== null && filters.qc_type !== undefined) {
        data = data.filter(r => r.qc_type === filters.qc_type);
    }

    /* 分页逻辑 */
    this.totalItems = data.length;
    this.totalPages = Math.ceil(data.length / this.pageSize);
    this.inventoryList = data.slice(
        (this.currentPage - 1) * this.pageSize,
        this.currentPage * this.pageSize
    );

    this.renderInventoryList();
    this.updatePagination();
}

/**
 * 操作台物资前端筛选
 */
doWorkbenchFrontFilter() {
    console.log('执行 doWorkbenchFrontFilter, allInventory 长度:', this.allInventory?.length);
    const filters = this.getWorkbenchFilterParams();
    let data = this.allInventory || [];

    // 🔑 关键：只显示操作台物资（模糊匹配）
    data = data.filter(r => r.location && r.location.trim() === '操作台');
    console.log('筛选后操作台物资数量:', data.length);

    /* 综合搜索关键词 */
    if (filters.keyword) {
        const reg = new RegExp(filters.keyword, 'i');
        data = data.filter(r =>
            reg.test(r.inventory_code) ||
            reg.test(r.sku_code) ||
            reg.test(r.sku_name || '') ||
            reg.test(r.location || '') ||
            reg.test(r.po_code || '') ||
            reg.test(r.notes || '')
        );
    }

    /* 分类筛选 */
    if (filters.category_id) {
        data = data.filter(r => this.isInSelectedCategory(r.category_id, filters.category_id));
    }

    /* 是否有库存 */
    if (filters.has_stock === true) {
        data = data.filter(r => r.current_qty > 0);
    } else if (filters.has_stock === false) {
        data = data.filter(r => r.current_qty <= 0);
    }

    /* 锁定状态筛选 */
    if (filters.lock_status !== null && filters.lock_status !== undefined) {
        data = data.filter(r => r.lock_status === filters.lock_status);
    }
     if (filters.qc_type !== null && filters.qc_type !== undefined) {
        data = data.filter(r => r.qc_type === filters.qc_type);
    }

    /* 分页逻辑 */
    this.workbenchTotalItems = data.length;
    this.workbenchTotalPages = Math.ceil(data.length / (this.workbenchPageSize || 20));
    this.workbenchInventory = data.slice(
        ((this.workbenchCurrentPage || 1) - 1) * (this.workbenchPageSize || 20),
        (this.workbenchCurrentPage || 1) * (this.workbenchPageSize || 20)
    );

    this.renderWorkbenchList();
    this.updateWorkbenchPagination();
}
/**
 * 重置筛选条件
 */
    /**
 * 重置筛选条件
 */
resetFilters() {
    // 重置所有筛选输入框
    document.getElementById('searchInput').value = '';
    document.getElementById('startDateFilter').value = '';
    document.getElementById('endDateFilter').value = '';
    document.getElementById('hasStockFilter').value = '';
    document.getElementById('lockStatusFilter').value = '';
    document.getElementById('qcTypeFilter').value = '';
    document.getElementById('filterSelectedCategoryId').value = '';

    // 重置分类选择器
    document.getElementById('filter-category-level1').value = '';
    document.getElementById('filter-category-level2').value = '';
    document.getElementById('filter-category-level3').value = '';
    document.getElementById('filter-category-level2').disabled = true;
    document.getElementById('filter-category-level3').disabled = true;

    // 隐藏所有自动完成下拉列表
    document.querySelectorAll('.autocomplete-list').forEach(list => {
        list.style.display = 'none';
    });

    this.currentPage = 1;
    this.loadInventory();
}

/**
 * 初始化分类级联选择器（仅筛选区）
 */
initCategorySelectors() {
    // 只初始化筛选区分类
    this.populateLevel1Categories('filter');
    
    const filterL1 = document.getElementById('filter-category-level1');
    const filterL2 = document.getElementById('filter-category-level2');
    const filterL3 = document.getElementById('filter-category-level3');
    
    if (filterL1) {
        filterL1.onchange = () => this.handleCategoryChange(filterL1.value, 'filter-category-level2', 'filter-category-level3');
    }
    if (filterL2) {
        filterL2.onchange = () => this.handleCategoryChange(filterL2.value, 'filter-category-level3');
    }
    if (filterL3) {
        filterL3.onchange = () => this.updateCategoryHidden('filter');
    }
}

    /**
     * 处理分类选择变化（级联逻辑）
     */
  handleCategoryChange(parentId, targetLevelId, nextLevelId = null) {
    const prefix    = targetLevelId.startsWith('filter') ? 'filter-' : '';
    const targetSel = document.getElementById(targetLevelId);
    if (!targetSel) return;

    // 父级被清空
    const parent = this.categories.find(c => c.id == parentId);
    if (!parent) {
        targetSel.disabled = true;
        targetSel.innerHTML = `<option value="">${targetLevelId.split('-').pop()}级分类</option>`;
        if (nextLevelId) this.clearLevel(nextLevelId);
        this.updateCategoryHidden(prefix);
        return;
    }

    // 确定要加载的子级 level_code
    let childLevelCode;
    switch (parent.level_code) {
        case 21: childLevelCode = 22; break;
        case 22: childLevelCode = 30; break;
        default: childLevelCode = null;
    }

    // 渲染子级
    const children = this.categories.filter(c =>
        c.parent_id == parentId && c.level_code === childLevelCode
    );
    targetSel.disabled = false;
    targetSel.innerHTML = `<option value="">${targetLevelId.split('-').pop()}级分类</option>`;
    children.forEach(c => targetSel.add(new Option(c.name, c.id)));

    // 再下一级清空
    if (nextLevelId) this.clearLevel(nextLevelId);

    // 隐藏域只在最后一级变化时更新
    targetSel.onchange = () => {
  this.updateCategoryHidden(prefix);   // ← 先写隐藏域
  if (nextLevelId) this.handleCategoryChange(targetSel.value, nextLevelId);
};
this.updateCategoryHidden(prefix);     // ← 当前这次也要写
}
clearLevel(levelId) {
    const sel = document.getElementById(levelId);
    if (!sel) return;
    sel.disabled = true;
    sel.innerHTML = `<option value="">${levelId.split('-').pop()}级分类</option>`;
}
updateHidden(prefix = '') {
    const hid   = document.getElementById(prefix + 'SelectedCategoryId');
    const l3    = document.getElementById(prefix + 'category-level3');
    const l2    = document.getElementById(prefix + 'category-level2');
    const l1    = document.getElementById(prefix + 'category-level1');
    const val   = (l3?.value || l2?.value || l1?.value || '');
    if (hid) hid.value = val;
}
/**
 * 把当前选择的最细粒度分类ID写入隐藏域
 * @param {string} prefix - 前缀：'filter' 或 'form'
 */
updateCategoryHidden(prefix = 'filter') {
    // 构造隐藏域ID
    const hiddenId = prefix === 'filter' ? 'filterSelectedCategoryId' : 'selectedCategoryId';
    const hid = document.getElementById(hiddenId);
    
    if (!hid) {
        console.warn(`⚠️ 隐藏域未找到: ${hiddenId}`);
        return;
    }
    
    // 获取三个下拉框的值
    const l1 = document.getElementById(`${prefix}-category-level1`);
    const l2 = document.getElementById(`${prefix}-category-level2`);
    const l3 = document.getElementById(`${prefix}-category-level3`);
    
    // 优先取最细粒度的分类
    const selectedValue = (l3 && l3.value) || (l2 && l2.value) || (l1 && l1.value) || '';
    hid.value = selectedValue;
    
    console.log(`✅ 分类隐藏域更新: ${hiddenId} = ${selectedValue}`);
}
    /**
     * 初始化地域选择器
     */
initRegionSelector() {
    // 1. 新增/编辑弹窗里的下拉
    const modalSelect = document.getElementById('regionId');
    if (modalSelect) {
        modalSelect.innerHTML = '<option value="">请选择库存所在地域</option>';
        this.regions.forEach(r => {
            const opt = document.createElement('option');
            opt.value = r.id;
            opt.textContent = r.region_name;
            modalSelect.appendChild(opt);
        });
    }
    
    // 2. 筛选区域的地域下拉
    const filterSelect = document.getElementById('regionFilter');
    if (filterSelect) {
        filterSelect.innerHTML = '<option value="">全部地域</option>';
        this.regions.forEach(r => {
            const opt = document.createElement('option');
            opt.value = r.id;
            opt.textContent = r.region_name;
            filterSelect.appendChild(opt);
        });
    }

    // 3. 操作台物资的地域下拉（新增）
    const workbenchFilterSelect = document.getElementById('workbenchRegionFilter');
    if (workbenchFilterSelect) {
        workbenchFilterSelect.innerHTML = '<option value="">全部地域</option>';
        this.regions.forEach(r => {
            const opt = document.createElement('option');
            opt.value = r.id;
            opt.textContent = r.region_name;
            workbenchFilterSelect.appendChild(opt);
        });
    }
}

/**
 * 实时模糊下拉（筛选条专用）
 * @param {string} inputId      输入框 ID
 * @param {string} listId       下拉容器 ID
 * @param {Array}  dataList     已加载的 inventoryList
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

    // 模糊 + 去重
    const hits = [...new Set(
      dataList.map(i => i[field]).filter(v => v && v.toLowerCase().includes(key))
    )].slice(0, 8);

    if (!hits.length) { list.style.display = 'none'; return; }

    list.style.display = 'block';
    hits.forEach(text => {
      const div = document.createElement('div');
      div.className = 'autocomplete-item';
      div.textContent = text;
      div.addEventListener('mousedown', (e) => {
        e.preventDefault();
        input.value = text;
        list.style.display = 'none';
        this.handleFilterChange(); // 实时刷新列表
      });
      list.appendChild(div);
    });
  });

  // 点外部关闭
  document.addEventListener('click', e => {
    if (!input.contains(e.target) && !list.contains(e.target)) list.style.display = 'none';
  });
}
    /**
     * 分页控制：上一页
     */
    prevPage() {
        if (this.currentPage > 1) {
            this.currentPage--;
            this.loadInventory();
        }
    }

    /**
     * 分页控制：下一页
     */
    nextPage() {
        if (this.currentPage < this.totalPages) {
            this.currentPage++;
            this.loadInventory();
        }
    }

    /**
     * 更新分页信息显示
     */
    updatePagination() {
        document.getElementById('currentPage').textContent = this.currentPage;
        document.getElementById('totalPages').textContent = this.totalPages;
        document.getElementById('totalItems').textContent = this.totalItems;

        document.getElementById('prevPage').disabled = this.currentPage === 1;
        document.getElementById('nextPage').disabled = this.currentPage === this.totalPages;
    }

    /**
     * 显示/隐藏加载状态
     */
    showLoading(show) {
        const spinner = document.getElementById('loadingSpinner');
        const table = document.getElementById('inventoryTable');

        if (show) {
            spinner.style.display = 'flex';
            table.style.opacity = '0.5';
        } else {
            spinner.style.display = 'none';
            table.style.opacity = '1';
        }
    }

    /**
     * 显示/隐藏空状态
     */
    showEmptyState(show) {
        const emptyState = document.getElementById('emptyState');
        const table = document.getElementById('inventoryTable');
        const pagination = document.getElementById('pagination');

        if (show) {
            emptyState.style.display = 'flex';
            table.style.display = 'none';
            pagination.style.display = 'none';
        } else {
            emptyState.style.display = 'none';
            table.style.display = 'table';
            pagination.style.display = 'flex';
        }
    }


closeAllModals() {
    // 安全关闭所有弹窗
    document.querySelectorAll('.modal').forEach(modal => {
        if (modal && modal.classList) {
            modal.classList.remove('show');
        }
    });
    
    // 单独检查 detailModal
    const detailModal = document.getElementById('detailModal');
    if (detailModal) {
        detailModal.classList.remove('show');
    }
    
    // 安全重置 body 样式
    if (document.body) {
        document.body.style.overflow = '';
    }
}

    /**
     * 显示消息提示
     */
    showToast(message, type = 'info') {
        const toast = document.getElementById('toast');
        const icon = toast.querySelector('.toast-icon');
        const messageSpan = toast.querySelector('.toast-message');

        // 设置图标和样式
        const icons = {
            success: 'fas fa-check-circle',
            error: 'fas fa-exclamation-circle',
            warning: 'fas fa-exclamation-triangle',
            info: 'fas fa-info-circle'
        };

        icon.className = `toast-icon ${icons[type]}`;
        messageSpan.textContent = message;
        toast.className = `toast ${type} show`;

        // 3秒后自动关闭
        setTimeout(() => {
            toast.classList.remove('show');
        }, 3000);
    }

    /**
     * 显示错误提示模态框
     */
    showErrorModal(message) {
        const modal = document.getElementById('errorModal');
        const messageEl = document.getElementById('errorModalMessage');
        if (modal && messageEl) {
            messageEl.textContent = message;
            modal.classList.add('show');
            document.body.style.overflow = 'hidden';
        }
    }

    /**
     * 关闭错误提示模态框
     */
    closeErrorModal() {
        const modal = document.getElementById('errorModal');
        if (modal) {
            modal.classList.remove('show');
            document.body.style.overflow = '';
        }
    }

    /**
     * 工具方法：格式化日期时间
     */
    formatDateTime(dateString) {
        if (!dateString) return '-';
        const d = new Date(dateString);
        return isNaN(d) ? '-' : d.toLocaleString('zh-CN', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    /**
     * 工具方法：HTML转义（防止XSS）
     */
    escapeHtml(text) {
        if (!text) return '';
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    /**
     * 工具方法：获取锁定状态文本
     */
    getLockStatusText(status) {
        const statusMap = {
            0: '未锁定',
            1: '锁定1级',
            2: '锁定2级'
        };
        return statusMap[status] || '未知状态';
    }

    /**
     * 根据 category_id 取分类名称
     */
    getCategoryName(catId) {
        if (!catId) return '-';
        const c = this.categories.find(item => item.id == catId);
        return c ? c.name : '-';
    }

/**
 * 重置表单分类选择（弹窗专用）
 */
resetFormCategorySelection() {
    const l1 = document.getElementById('form-category-level1');
    const l2 = document.getElementById('form-category-level2');
    const l3 = document.getElementById('form-category-level3');
    const hidden = document.getElementById('selectedCategoryId');
    
    if (l1) l1.value = '';
    if (l2) {
        l2.value = '';
        l2.disabled = true;
    }
    if (l3) {
        l3.value = '';
        l3.disabled = true;
    }
    if (hidden) hidden.value = '';
}

/**
 * 将分类ID展开为完整路径并设置到三级选择器
 * @param {string|number} categoryId - 要设置的分类ID
 * @param {string} prefix - 选择器前缀：'form' 或 'filter'
 */
setFormCategorySelection(categoryId, prefix = 'form') {
    if (!categoryId) {
        console.log('⚠️ 分类ID为空，不设置选择器');
        return;
    }
    
    console.log(`🔄 展开分类路径，ID: ${categoryId}, 前缀: ${prefix}`);
    
    // 逆向查找完整路径（从叶子到根）
    const path = [];
    let cur = this.categories.find(c => c.id == categoryId);
    
    while (cur) {
        path.unshift(cur); // 插入到数组开头
        cur = cur.parent_id ? this.categories.find(c => c.id == cur.parent_id) : null;
    }
    
    if (!path.length) {
        console.warn(`❌ 未找到分类ID ${categoryId} 的路径`);
        return;
    }
    
    console.log('📂 分类路径:', path.map(c => `${c.name}(${c.id})`).join(' > '));
    
    // 逐级设置值并触发联动
    const levelIds = ['level1', 'level2', 'level3'];
    path.forEach((cat, idx) => {
        if (idx >= 3) return; // 最多三级
        
        const selId = `${prefix}-category-${levelIds[idx]}`;
        const sel = document.getElementById(selId);
        
        if (!sel) {
            console.error(`❌ 元素不存在: ${selId}`);
            return;
        }
        
        // 确保选项已加载（对于二三级，可能需要等待父级触发）
        if (sel.options.length <= 1 && idx === 0) {
            this.populateLevel1Categories(prefix);
        }
        
        // 设置值
        sel.value = cat.id;
        console.log(`✅ 设置 ${selId} = ${cat.name}(${cat.id})`);
        
        // 触发change事件以加载下一级
        sel.dispatchEvent(new Event('change'));
    });
    
    // 更新隐藏域
    const hiddenId = prefix === 'filter' ? 'filterSelectedCategoryId' : 'selectedCategoryId';
    const hidden = document.getElementById(hiddenId);
    if (hidden) {
        hidden.value = categoryId;
        console.log(`✅ 隐藏域 ${hiddenId} = ${categoryId}`);
    }
}
/**
 * 获取操作台物资筛选参数
 */
getWorkbenchFilterParams() {
    const raw = {
        qc_type: (() => {
            const el = document.getElementById('workbenchQcTypeFilter');
            if (!el) return null;
            const v = el.value;
            return v !== '' ? parseInt(v, 10) : null;
        })(),
        region_id: (() => {
            const el = document.getElementById('workbenchRegionFilter');
            if (!el) return null;
            const v = el.value;
            return v !== '' ? parseInt(v, 10) : null;
        })(),
        keyword: (() => {
            const el = document.getElementById('workbenchSearchInput');
            return el ? el.value.trim() || null : null;
        })(),
        has_stock: (() => {
            const el = document.getElementById('workbenchHasStockFilter');
            if (!el) return null;
            const v = el.value;
            return v === 'true' ? true : v === 'false' ? false : null;
        })(),
        lock_status: (() => {
            const el = document.getElementById('workbenchLockStatusFilter');
            if (!el) return null;
            const v = el.value;
            return v !== '' ? parseInt(v, 10) : null;
        })(),
        category_id: (() => {
            const hid = document.getElementById('workbenchSelectedCategoryId');
            return hid ? hid.value || null : null;
        })()
    };
    return Object.fromEntries(
        Object.entries(raw).filter(([, v]) => v !== null && v !== undefined && v !== '')
    );
}

/**
 * 更新操作台物资分页
 */
updateWorkbenchPagination() {
    const currentPageEl = document.getElementById('workbenchCurrentPage');
    const totalPagesEl = document.getElementById('workbenchTotalPages');
    const totalItemsEl = document.getElementById('workbenchTotalItems');
    if (currentPageEl) currentPageEl.textContent = this.workbenchCurrentPage || 1;
    if (totalPagesEl) totalPagesEl.textContent = this.workbenchTotalPages || 1;
    if (totalItemsEl) totalItemsEl.textContent = this.workbenchTotalItems || 0;
    const prevBtn = document.getElementById('workbenchPrevPage');
    const nextBtn = document.getElementById('workbenchNextPage');
    if (prevBtn) prevBtn.disabled = (this.workbenchCurrentPage || 1) === 1;
    if (nextBtn) nextBtn.disabled = (this.workbenchCurrentPage || 1) === (this.workbenchTotalPages || 1);
}

/**
 * 处理操作台物资筛选变化
 */
handleWorkbenchFilterChange() {
    this.workbenchCurrentPage = 1;
    this.doWorkbenchFrontFilter();
}

/**
 * 重置操作台物资筛选条件
 */
resetWorkbenchFilters() {
    const inputs = ['workbenchSearchInput', 'workbenchHasStockFilter', 'workbenchLockStatusFilter', 'workbenchQcTypeFilter'];
    inputs.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    const l1 = document.getElementById('workbench-filter-category-level1');
    const l2 = document.getElementById('workbench-filter-category-level2');
    const l3 = document.getElementById('workbench-filter-category-level3');
    if (l1) l1.value = '';
    if (l2) { l2.value = ''; l2.disabled = true; }
    if (l3) { l3.value = ''; l3.disabled = true; }
    const hid = document.getElementById('workbenchSelectedCategoryId');
    if (hid) hid.value = '';
    this.handleWorkbenchFilterChange();
}

showLowStockModal() {
  const modal = document.getElementById('lowStockModal');
  modal.classList.add('show');
  document.body.style.overflow = 'hidden';
  this.bindCascadeEvent('low');   // 只绑事件，不再写 option
  this.loadLowStockData();
}
   async loadLowStockData() {
  const tbody = document.getElementById('lowStockTableBody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="5" class="text-center">加载中...</td></tr>';

  /* 1. 分类：优先最细粒度 */
  const cat1 = document.getElementById('low-category-level1').value || null;
  const cat2 = document.getElementById('low-category-level2').value || null;
  const cat3 = document.getElementById('low-category-level3').value || null;
  const categoryId = cat3 ?? cat2 ?? cat1;

  /* 2. 阈值 */
  const threshold = parseInt(document.getElementById('lowThreshold').value, 10) || 10;

  try {
    /* 3. 调接口 */
    const res = await apiClient.getLowStockItems({ threshold, category_id: categoryId });

    /* 4. 渲染 */
    if (!res.items || res.items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted">暂无低库存记录</td></tr>';
      return;
    }
    tbody.innerHTML = res.items.map(i => `
      <tr>
        <td>${this.escapeHtml(i.sku_code)}</td>
        <td>${this.escapeHtml(i.sku_name)}</td>
        <td>${i.current_qty}</td>
        <td>${threshold}</td>
        <td><span class="badge badge-warning">低库存</span></td>
      </tr>`).join('');
  } catch (e) {
    tbody.innerHTML = '<tr><td colspan="5" class="text-center text-danger">加载失败</td></tr>';
    console.error('低库存加载失败:', e);
  }
}

/**
 * 获取质检类型文本
 */
getQualityCheckTypeText(type) {
    const typeMap = {
        0: '仓库质检',
        1: '免检', 
        2: '预检'
    };
    return typeMap[type] || '未知';
}

/**
 * 获取质检类型样式类
 */
getQualityCheckTypeClass(type) {
    const classMap = {
        0: 'badge badge-info',      // 蓝色 - 需质检
        1: 'badge badge-success',   // 绿色 - 免检
        2: 'badge badge-warning'    // 橙色 - 已预检
    };
    return classMap[type] || 'badge';
}
// 给任意弹窗初始化三级分类联动
initCascadeInModal(prefix) {
  this.populateLevel1Categories(prefix);   // 写一级、禁用二三级

  const l1 = document.getElementById(`${prefix}-category-level1`);
  const l2 = document.getElementById(`${prefix}-category-level2`);
  const l3 = document.getElementById(`${prefix}-category-level3`);
  if (!l1) return;

  l1.onchange = () => this.handleCategoryChange(l1.value, `${prefix}-category-level2`, `${prefix}-category-level3`);
  if (l2) l2.onchange = () => this.handleCategoryChange(l2.value, `${prefix}-category-level3`);
  if (l3) l3.onchange = () => this.updateCategoryHidden(prefix);
}
showSkuSummaryModal() {
  const modal = document.getElementById('skuSummaryModal');
  modal.classList.add('show');
  document.body.style.overflow = 'hidden';
  this.bindCascadeEvent('summary');
  this.loadSkuSummaryData();
}
    async loadSkuSummaryData() {
  const tbody = document.getElementById('skuSummaryTableBody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="6" class="text-center">加载中...</td></tr>';

  /* 1. 分类：优先最细粒度 */
  const cat1 = document.getElementById('summary-category-level1').value || null;
  const cat2 = document.getElementById('summary-category-level2').value || null;
  const cat3 = document.getElementById('summary-category-level3').value || null;
  const categoryId = cat3 ?? cat2 ?? cat1;

  /* 2. 库存状态 */
  const hasStock = document.getElementById('summaryHasStock').value === 'true';

  try {
    /* 3. 调接口 */
    const res = await apiClient.getInventorySummaryBySku({ category_id: categoryId, has_stock: hasStock });

    /* 4. 渲染 */
    if (!res.items || res.items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted">暂无数据</td></tr>';
      return;
    }
    tbody.innerHTML = res.items.map(i => `
      <tr>
        <td>${this.escapeHtml(i.sku_code)}</td>
        <td>${this.escapeHtml(i.sku_name)}</td>
        <td>${this.getCategoryPathName(i.category_id)}</td>
        <td>${i.total_batches}</td>
        <td>${i.total_received_qty}</td>
        <td>${i.total_current_qty}</td>
      </tr>`).join('');
  } catch (e) {
    tbody.innerHTML = '<tr><td colspan="6" class="text-center text-danger">加载失败</td></tr>';
    console.error('SKU 汇总加载失败:', e);
  }
}
    showPoInventoryModal() {
        const modal = document.getElementById('poInventoryModal');
        if (!modal) { alert('按采购单查库存功能待实现'); return; }
        modal.classList.add('show');
        document.body.style.overflow = 'hidden';
    }
getSkuName(skuCode) {
  if (!skuCode) return '-';
  const sku = this.skuList.find(s => s.sku_code === skuCode);
  return sku ? this.escapeHtml(sku.name) : '-';
}
getDisplayName(item) {
    // 如果有SKU编号且SKU名称存在，使用SKU名称
    if (item.sku_code && item.sku_name && item.sku_name !== '-' && item.sku_name.trim() !== '') {
        return this.escapeHtml(item.sku_name);
    }
    // 否则使用手动输入的物品名称
    if (item.item_name && item.item_name.trim() !== '') {
        return this.escapeHtml(item.item_name);
    }
    return '-';
}
// ==================== 操作台物资相关方法 ====================

/**
 * 加载操作台物资数据（复用通用库存数据）
 */
async loadWorkbenchInventory() {
    if (!this.allInventory || this.allInventory.length === 0) {
        await this.loadInventory();
    }
    this.doWorkbenchFrontFilter();
}

/**
 * 初始化操作台物资的分类筛选器
 */
initWorkbenchCategorySelectors() {
    this.populateLevel1Categories('workbench-filter');
    const l1 = document.getElementById('workbench-filter-category-level1');
    const l2 = document.getElementById('workbench-filter-category-level2');
    const l3 = document.getElementById('workbench-filter-category-level3');
    if (l1) {
        l1.onchange = () => this.handleCategoryChange(l1.value, 'workbench-filter-category-level2', 'workbench-filter-category-level3');
    }
    if (l2) {
        l2.onchange = () => this.handleCategoryChange(l2.value, 'workbench-filter-category-level3');
    }
    if (l3) {
        l3.onchange = () => this.updateCategoryHidden('workbench-filter');
    }
}

/**
 * 渲染操作台物资列表
 */
renderWorkbenchList() {
    const tbody = document.getElementById('workbenchInventoryTableBody');
    if (!tbody) {
        console.error('未找到 workbenchInventoryTableBody 元素');
        return;
    }
    
    console.log('renderWorkbenchList 被调用，数据条数:', this.workbenchInventory.length); // 调试
    
    if (this.workbenchInventory.length === 0) {
        tbody.innerHTML = `<tr><td colspan="13" class="text-center text-muted">暂无操作台物资记录</td></tr>`;
        // 即使没数据也确保表格可见
        const table = document.getElementById('workbenchInventoryTable');
        if (table) table.style.display = 'table';
    } else {
        tbody.innerHTML = this.workbenchInventory.map(item => `
            <tr>
                <td>${item.id}</td>
                <td>${this.escapeHtml(item.inventory_code)}</td>
                <td>${this.escapeHtml(item.sku_code)}</td>
                <td>${this.getDisplayName(item)}</td>
                <td>${this.renderPrimaryImage(item)}</td>
                <td>${this.getRegionNameByCode(item.inventory_code)}</td>
                <td>${this.escapeHtml(item.location || '-')}</td>
                <td>${item.received_qty}</td>
                <td class="${item.current_qty <= 0 ? 'text-danger' : ''}">${item.current_qty}</td>
                <td><span class="${this.getQualityCheckTypeClass(item.qc_type)}">${this.getQualityCheckTypeText(item.qc_type)}</span></td>
                <td class="mobile-hide">${this.escapeHtml(item.po_code || '-')}</td>
                <td>${this.escapeHtml(item.received_by || '-')}</td>
                <td>${this.formatDateTime(item.created_at)}</td>
                <td>
                    <div class="action-buttons">
                        <button class="action-btn view" onclick="inventoryManager.showDetailModal(${item.id})" title="查看"><i class="fas fa-eye"></i></button>
                        <button class="action-btn edit" onclick="inventoryManager.showEditModal(${item.id})" ${item.lock_status === 2 ? 'disabled' : ''}><i class="fas fa-edit"></i></button>
                        <button class="action-btn delete" onclick="inventoryManager.showDeleteModal(${item.id})" ${item.lock_status !== 0 || item.current_qty > 0 ? 'disabled' : ''}><i class="fas fa-trash"></i></button>
                        <button class="action-btn lock" onclick="inventoryManager.showLockStatusModal(${item.id})"><i class="fas fa-lock"></i></button>
                    </div>
                </td>
            </tr>
        `).join('');
    }
}

/**
 * 重置操作台物资筛选条件
 */
resetWorkbenchFilters() {
    const inputs = ['workbenchSearchInput', 'workbenchHasStockFilter', 'workbenchLockStatusFilter', 'workbenchQcTypeFilter'];
    inputs.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    const l1 = document.getElementById('workbench-filter-category-level1');
    const l2 = document.getElementById('workbench-filter-category-level2');
    const l3 = document.getElementById('workbench-filter-category-level3');
    if (l1) l1.value = '';
    if (l2) { l2.value = ''; l2.disabled = true; }
    if (l3) { l3.value = ''; l3.disabled = true; }
    const hid = document.getElementById('workbenchSelectedCategoryId');
    if (hid) hid.value = '';
    this.handleWorkbenchFilterChange();
}

/**
 * 加载操作台物资统计
 */
async loadWorkbenchStats() {
    try {
        const data = this.allInventory?.filter(r => r.location === '操作台') || [];
        document.getElementById('workbenchTotalBatches').textContent = data.length;
        document.getElementById('workbenchTotalReceivedQty').textContent = data.reduce((s, i) => s + (i.received_qty || 0), 0);
        document.getElementById('workbenchTotalCurrentQty').textContent = data.reduce((s, i) => s + (i.current_qty || 0), 0);
        document.getElementById('workbenchTotalOutboundQty').textContent = data.reduce((s, i) => s + ((i.received_qty || 0) - (i.current_qty || 0)), 0);
        document.getElementById('workbenchZeroStockBatches').textContent = data.filter(i => (i.current_qty || 0) === 0).length;
        document.getElementById('workbenchActiveBatches').textContent = data.filter(i => (i.current_qty || 0) > 0).length;
        document.getElementById('workbenchLockedBatches').textContent = data.filter(i => (i.lock_status || 0) > 0).length;
    } catch (e) {
        console.warn('操作台统计加载失败:', e);
    }
}

workbenchPrevPage() {
    if (this.workbenchCurrentPage > 1) {
        this.workbenchCurrentPage--;
        this.doWorkbenchFrontFilter();
    }
}

workbenchNextPage() {
    if (this.workbenchCurrentPage < this.workbenchTotalPages) {
        this.workbenchCurrentPage++;
        this.doWorkbenchFrontFilter();
    }
}


// 专门给弹窗绑定级联事件，防止重复绑定先解绑
bindCascadeEvent(prefix) {
  const l1 = document.getElementById(`${prefix}-category-level1`);
  const l2 = document.getElementById(`${prefix}-category-level2`);
  const l3 = document.getElementById(`${prefix}-category-level3`);
  if (!l1) return;
  l1.onchange = () => this.handleCategoryChange(l1.value, `${prefix}-category-level2`, `${prefix}-category-level3`);
  if (l2) l2.onchange = () => this.handleCategoryChange(l2.value, `${prefix}-category-level3`);
  if (l3) l3.onchange = () => this.updateCategoryHidden(prefix);
}
    async showDetailModal(id) {
    try {
        const item = await apiClient.getInventoryItem(id);

        /* ---------- 1. 图片加载（你已有） ---------- */
        let imagesHtml = '<div class="inventory-detail-no-images">暂无图片</div>';
        try {
            const imageResult = await apiClient.getEntityImages('inventory', id);
            if (imageResult.items && imageResult.items.length > 0) {
                const hasMultiple = imageResult.items.length > 1;
                imagesHtml = `
                    <div class="inventory-detail-images">
                        <div class="inventory-detail-image-main" id="detail-main-image">
                            <img src="${imageResult.items[0].url}" alt="库存图片" />
                            ${hasMultiple ? `
                                <button class="inventory-detail-nav prev" onclick="inventoryManager.prevDetailImage()" id="detail-prev-btn">
                                    <i class="fas fa-chevron-left"></i>
                                </button>
                                <button class="inventory-detail-nav next" onclick="inventoryManager.nextDetailImage()" id="detail-next-btn">
                                    <i class="fas fa-chevron-right"></i>
                                </button>
                            ` : ''}
                        </div>
                        ${hasMultiple ? `
                            <div class="inventory-detail-indicators">
                                ${imageResult.items.map((img, index) => `
                                    <button class="inventory-detail-indicator ${index === 0 ? 'active' : ''}" 
                                            onclick="inventoryManager.switchDetailImage(${id}, ${index})"
                                            title="${img.is_primary ? '主图' : '图片' + (index + 1)}">
                                    </button>
                                `).join('')}
                            </div>
                        ` : ''}
                    </div>
                `;
                this.currentDetailImages = imageResult.items;
                this.currentDetailImageIndex = 0;
            }
        } catch (error) {
            console.warn('加载图片失败:', error);
        }
document.getElementById('detailCategory').textContent = this.getCategoryPathName(item.category_id);
        /* ---------- 2. 兜底补全（新增在这段） ---------- */
        // 物品名称
        if (!item.sku_name) {
            const sku = this.skuList.find(s => s.sku_code === item.sku_code);
            item.sku_name = sku ? sku.name : '-';
        }
        // 地域名称
        if (!item.region_name) {
    if (item.region_id) {
        const reg = this.regions.find(r => r.id == item.region_id);
        item.region_name = reg ? reg.region_name : '-';
    } else {
        // 🔥 用库存编号前缀反查地域
        item.region_name = this.getRegionNameByCode(item.inventory_code);
    }
}
item.region_name = item.region_name || '-'; // 最终兜底
item.created_at = item.created_at || item.received_date || null;

        /* ---------- 3. 渲染图片 ---------- */
        const imagesContainer = document.getElementById('detailImagesContainer');
        if (imagesContainer) {
            imagesContainer.innerHTML = imagesHtml;
        }

        /* ---------- 4. 填充详情字段（你已有） ---------- */
        document.getElementById('detailId').textContent = item.id;
        document.getElementById('detailCode').textContent = item.inventory_code;
        document.getElementById('detailSkuCode').textContent = item.sku_code || '-';
        const detailSkuNameEl = document.getElementById('detailSkuName');
if (detailSkuNameEl) {
    let displayName = '-';
    if (item.sku_name && item.sku_name.trim() !== '' && item.sku_name !== '-') {
        displayName = item.sku_name;
    } else if (item.item_name && item.item_name.trim() !== '') {
        displayName = item.item_name;
    }
    detailSkuNameEl.textContent = displayName;
}
        document.getElementById('detailRegion').textContent = item.region_name || '-';
        document.getElementById('detailLocation').textContent = item.location || '-';
        document.getElementById('detailReceivedQty').textContent = item.received_qty;
        document.getElementById('detailCurrentQty').textContent = item.current_qty;
        const qcTypeElem = document.getElementById('detailQcType');
        if (qcTypeElem) {
            qcTypeElem.innerHTML = `
                <span class="${this.getQualityCheckTypeClass(item.qc_type)}">
                    ${this.getQualityCheckTypeText(item.qc_type)}
                </span>
                <small style="color:#666;margin-left:8px;display:block;margin-top:4px;">
                    ${item.qc_type === 0 ? '该物料入库后需进行仓库质检，合格后方可出库' : 
                      item.qc_type === 1 ? '该物料为免检品，可直接出库使用' : 
                      '该物料已由代工厂预检，入库即可使用'}
                </small>
            `;
        }
        document.getElementById('detailLockStatus').textContent = this.getLockStatusText(item.lock_status);
        // document.getElementById('detailLockReason').textContent = item.lock_reason || '-';
        document.getElementById('detailPoCode').textContent = item.po_code || '-';
        document.getElementById('detailCreatedAt').textContent = this.formatDateTime(item.created_at);

        /* ---------- 5. 显示模态框 ---------- */
        const detailModal = document.getElementById('detailModal');
        if (!detailModal) {
            console.error('致命错误：HTML中缺少 #detailModal 元素');
            this.showToast('界面初始化失败：详情弹窗元素不存在', 'error');
            return; // 阻止继续执行
        }
        
        // 确保 body 存在
        if (!document.body) {
            console.error('document.body 为 null');
            return;
        }

        detailModal.classList.add('show');
        document.body.style.overflow = 'hidden';
    } catch (e) {
        console.error('获取详情失败:', e);
        if (e.message.includes('404') || e.message.includes('不存在')) {
            this.showToast('库存记录不存在，可能已被删除', 'error');
            await this.loadInventory();
        } else {
            this.showToast('获取详情失败：' + e.message, 'error');
        }
    }
}
// /* 根据 SKU 加载可入库采购单 */
// async loadPoBySku(skuCode) {
//   const sel  = document.getElementById('poCodeSelect');
//   const help = document.getElementById('poHelp');
//   const hidden = document.getElementById('poCode');
//   sel.innerHTML = '<option value="">加载中...</option>';
//   sel.disabled = true;

//   try {
//     // 4.12 节接口：获取该 SKU 所有采购记录
//     const res = await apiClient.request(
//       `/api/purchase-orders/by-sku/${skuCode}`,
//       'GET'
//     );

//     // 只留“未入库完成”的状态
//     const validStatus = ['待审批', '正在采购', '已采购', '运输中'];
//     const list = (res.orders || []).filter(
//       o => validStatus.includes(o.status)
//     );

//     if (!list.length) {
//       sel.innerHTML = '<option value="">暂无待入库采购单</option>';
//       hidden.value = '';
//       help.textContent = '该SKU暂无待入库采购单，可留空继续';
//       return;
//     }

//     sel.disabled = false;
//     help.textContent = '请选择要入库的采购单';
//     sel.innerHTML =
//       '<option value="">-- 请选择 --</option>' +
//       list.map(
//         o =>
//           `<option value="${o.po_code}" data-po-id="${o.id}">
//              ${o.po_code}（剩余${o.quantity - (o.received_qty || 0)}）
//            </option>`
//       ).join('');

//     // 下拉变化时同步到隐藏域
//     sel.onchange = () => {
//       hidden.value = sel.value;
//       console.log('选中采购单：', sel.value);
//     };
//   } catch (e) {
//     sel.innerHTML = '<option value="">加载失败</option>';
//     hidden.value = '';
//     help.textContent = '获取采购单失败：' + e.message;
//   }
// }
async loadPoBySku(skuCode) {
    const sel = document.getElementById('poCodeSelect');
    if (!sel) return;                       // 节点被干掉了就直接返回
    sel.innerHTML = '<option value="">加载中</option>';
    sel.disabled = true;
    try {
        const res = await apiClient.request(`/api/purchase-orders/by-sku/${skuCode}`, 'GET');
        const list = (res.orders || []).filter(o =>
            ['待审批', '正在采购', '已采购', '运输中'].includes(o.status)
        );
        if (!list.length) {
            sel.innerHTML = '<option value="">暂无待入库采购单</option>';
            return;
        }
        sel.innerHTML = '<option value="">-- 请选择 --</option>' +
            list.map(o => `<option value="${o.po_code}">${o.po_code}(剩余${o.quantity - (o.received_qty || 0)})</option>`).join('');
        sel.disabled = false;
        sel.onchange = () => { document.getElementById('poCode').value = sel.value; };
    } catch (e) {
        console.error(e);
        sel.innerHTML = '<option value="">加载失败</option>';
    }
}
/**
 * 返回「一级>二级>三级」完整路径字符串
 * 如果某一级缺失就跳过，保证不中断
 */
getCategoryPathName(categoryId) {
    if (!categoryId) return '未分类';
    const path = [];
    let cur = this.categories.find(c => c.id == categoryId);
    while (cur) {
        path.unshift(cur.name);
        cur = cur.parent_id ? this.categories.find(c => c.id == cur.parent_id) : null;
    }
    return path.join(' > ') || '未分类';   // ← 添加返回值
}
bindSkuAutoFill() {
    const skuHidden = document.getElementById('skuCode');
    if (!skuHidden) return;

    skuHidden.addEventListener('change', () => {
        const sku = skuHidden.value.trim();
        if (sku) {
            this.autoFillCategory(sku);   // ← 新增这一行
            this.loadPoBySku(sku);
        } else {
            // SKU 被清空，重置采购单下拉
            const sel = document.getElementById('poCodeSelect');
            sel.innerHTML = '<option value="">-- 请输入SKU后自动加载 --</option>';
            sel.disabled = true;
            document.getElementById('poCode').value = '';
        }
    });
}
    /**
     * 初始化图片上传组件
     * @param {number|null} entityId - 库存ID，新增时为null
     */
    initImageUploadComponent(entityId) {
        // 创建或重新初始化图片上传组件
        this.imageUploadComponent = new ImageUploadComponent('inventory-image-upload', {
            entityType: 'inventory',
            entityId: entityId,
            maxFiles: 10,
            onUploadSuccess: (result) => {
                console.log('图片上传成功:', result);
            },
            onUploadError: (error) => {
                console.error('图片上传失败:', error);
                this.showToast(`图片上传失败: ${error.message}`, 'error');
            }
        });

        // 如果是编辑模式，加载已有图片
        if (entityId) {
            this.imageUploadComponent.loadImages('inventory', entityId);
        }
    }
/**
 * 判断库存记录是否属于用户所选分类（支持只选一级/二级）
 */
isInSelectedCategory(itemCatId, selectedCatId) {
  if (!selectedCatId) return true;          // 用户没选分类
  if (itemCatId == selectedCatId) return true; // 完全相等
  // 向上找祖先
  let p = this.categories.find(c => c.id == itemCatId);
  while (p && p.parent_id) {
    if (p.parent_id == selectedCatId) return true;
    p = this.categories.find(c => c.id == p.parent_id);
  }
  return false;
}
    /**
     * 加载库存列表的图片数据
     */
    async loadInventoryImages() {
    try {
        // 确保只处理当前表格需要显示的库存记录
        const itemsToLoad = this.inventoryList || [];
        if (itemsToLoad.length === 0) return;

        const imagePromises = itemsToLoad.map(async (item) => {
            try {
                // primaryOnly = true 只获取主图
                const result = await apiClient.getEntityImages('inventory', item.id, true);
                if (result.items && result.items.length > 0) {
                    // 存储主图URL（优先使用缩略图）
                    item.primary_image_url = result.items[0].thumbnail_url || result.items[0].url;
                } else {
                    item.primary_image_url = null;
                }
            } catch (error) {
                console.warn(`加载库存 ${item.id} 主图失败:`, error);
                item.primary_image_url = null;
            }
        });
        await Promise.all(imagePromises);
    } catch (error) {
        console.error('批量加载库存图片失败:', error);
    }
}

    /**
     * 渲染主图
     */
    renderPrimaryImage(item) {
        if (item.primary_image_url) {
            return `
                <div class="inventory-thumbnail-container">
                    <img src="${item.primary_image_url}" 
                         alt="主图" 
                         class="inventory-thumbnail"
                         onclick="inventoryManager.viewInventoryImage(${item.id}, 0)"
                         title="点击查看大图"
                         onerror="this.parentElement.innerHTML='<i class=\\'fas fa-image inventory-no-image\\'></i>'" />
                </div>
            `;
        }
        return `
            <div class="inventory-thumbnail-container">
                <i class="fas fa-image inventory-no-image"></i>
            </div>
        `;
    }
initModalCascade(prefix) {
  this.populateLevel1Categories(prefix);   // 写一级
  ['1','2','3'].forEach(l => {            // 先清旧事件
    const n = document.getElementById(`${prefix}-category-level${l}`);
    if (n) n.onchange = null;
  });
  const l1 = document.getElementById(`${prefix}-category-level1`);
  const l2 = document.getElementById(`${prefix}-category-level2`);
  const l3 = document.getElementById(`${prefix}-category-level3`);
  if (!l1) return;                         // 保险
  l1.onchange = () => this.handleCategoryChange(l1.value, `${prefix}-category-level2`, `${prefix}-category-level3`);
  if (l2) l2.onchange = () => this.handleCategoryChange(l2.value, `${prefix}-category-level3`);
  if (l3) l3.onchange = () => this.updateCategoryHidden(prefix);
}
    /**
     * 查看库存图片大图
     */
    async viewInventoryImage(inventoryId, startIndex = 0) {
        try {
            // 加载该库存的所有图片
            const imageResult = await apiClient.getEntityImages('inventory', inventoryId);
            if (!imageResult.items || imageResult.items.length === 0) {
                this.showToast('该库存暂无图片', 'info');
                return;
            }

            // 保存图片数据
            this.currentViewerImages = imageResult.items;
            this.currentViewerIndex = startIndex;

            // 创建或获取图片查看器
            this.showImageViewer();
        } catch (error) {
            console.error('加载图片失败:', error);
            this.showToast('加载图片失败', 'error');
        }
    }

    /**
     * 显示图片查看器
     */
    showImageViewer() {
        let viewer = document.getElementById('inventory-image-viewer-modal');
        
        if (!viewer) {
            // 首次创建查看器
            viewer = document.createElement('div');
            viewer.id = 'inventory-image-viewer-modal';
            viewer.className = 'image-viewer-modal';
            viewer.innerHTML = `
                <button class="image-viewer-close" onclick="inventoryManager.closeImageViewer()">
                    &times;
                </button>
                <button class="image-viewer-nav prev" onclick="inventoryManager.prevViewerImage()">
                    <i class="fas fa-chevron-left"></i>
                </button>
                <div class="image-viewer-content">
                    <img id="inventory-viewer-img" class="image-viewer-img" src="" alt="" />
                </div>
                <button class="image-viewer-nav next" onclick="inventoryManager.nextViewerImage()">
                    <i class="fas fa-chevron-right"></i>
                </button>
                <div class="image-viewer-counter" id="inventory-viewer-counter"></div>
            `;
            document.body.appendChild(viewer);

            // 点击背景关闭
            viewer.addEventListener('click', (e) => {
                if (e.target === viewer) {
                    this.closeImageViewer();
                }
            });
        }

        // 更新图片内容
        this.updateViewerImage();
        
        // 显示查看器
        viewer.classList.add('show');
    }

    /**
     * 更新查看器图片
     */
    updateViewerImage() {
        const img = this.currentViewerImages[this.currentViewerIndex];
        document.getElementById('inventory-viewer-img').src = img.url;
        document.getElementById('inventory-viewer-counter').textContent = 
            `${this.currentViewerIndex + 1} / ${this.currentViewerImages.length}`;
    }

    /**
     * 上一张查看器图片
     */
    prevViewerImage() {
        if (this.currentViewerIndex > 0) {
            this.currentViewerIndex--;
            this.updateViewerImage();
        }
    }

    /**
     * 下一张查看器图片
     */
    nextViewerImage() {
        if (this.currentViewerIndex < this.currentViewerImages.length - 1) {
            this.currentViewerIndex++;
            this.updateViewerImage();
        }
    }

    /**
     * 关闭图片查看器
     */
    closeImageViewer() {
        const viewer = document.getElementById('inventory-image-viewer-modal');
        if (viewer) {
            viewer.classList.remove('show');
        }
    }

    /**
     * 切换详情页图片
     */
    switchDetailImage(inventoryId, index) {
        if (!this.currentDetailImages || !this.currentDetailImages[index]) return;

        this.currentDetailImageIndex = index;

        const mainImage = document.querySelector('#detail-main-image img');
        if (mainImage) {
            mainImage.src = this.currentDetailImages[index].url;
        }

        // 更新小点指示器active状态
        const indicators = document.querySelectorAll('.inventory-detail-indicator');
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
        const prevBtn = document.getElementById('detail-prev-btn');
        const nextBtn = document.getElementById('detail-next-btn');

        if (prevBtn) {
            prevBtn.disabled = this.currentDetailImageIndex === 0;
        }
        if (nextBtn) {
            nextBtn.disabled = this.currentDetailImageIndex === this.currentDetailImages.length - 1;
        }
    }
    
    /**
     * 显示Excel导入模态框
     */
    showImportModal() {
        const modal = document.getElementById('importInventoryModal');
        if (!modal) {
            console.error('找不到 importInventoryModal');
            return;
        }
        
        this.closeAllModals();
        modal.classList.add('show');
        document.body.style.overflow = 'hidden';
        
        // 清空之前的选择
        const excelFile = document.getElementById('inventoryExcelFile');
        const importPreview = document.getElementById('inventoryImportPreview');
        const importPreviewBody = document.getElementById('inventoryImportPreviewBody');
        
        if (excelFile) excelFile.value = '';
        if (importPreview) importPreview.style.display = 'none';
        if (importPreviewBody) importPreviewBody.innerHTML = '';
        
        // 绑定预览按钮事件
        const previewBtn = document.getElementById('inventoryPreviewBtn');
        if (previewBtn) {
            previewBtn.onclick = () => this.previewInventoryExcel();
        }
        
        // 绑定确认导入按钮事件
        const confirmBtn = document.getElementById('inventoryConfirmImportBtn');
        if (confirmBtn) {
            confirmBtn.onclick = () => this.confirmImportInventory();
            confirmBtn.disabled = true;
        }
        
        // 存储导入数据
        this.importInventoryItems = [];
    }
    
    /**
     * 关闭导入模态框
     */
    closeImportModal() {
        const modal = document.getElementById('importInventoryModal');
        if (modal) {
            modal.classList.remove('show');
            document.body.style.overflow = '';
        }
    }
    
    /**
     * 预览Excel文件
     */
    previewInventoryExcel() {
        const fileInput = document.getElementById('inventoryExcelFile');
        
        if (!fileInput || !fileInput.files || fileInput.files.length === 0) {
            this.showToast('请先选择Excel文件', 'warning');
            return;
        }
        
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
                const jsonData = XLSX.utils.sheet_to_json(firstSheet);
                
                if (jsonData.length < 1) {
                    this.showToast('Excel文件内容为空', 'warning');
                    return;
                }
                
                const items = [];
                const tbody = document.getElementById('inventoryImportPreviewBody');
                if (tbody) tbody.innerHTML = '';
                
                let validCount = 0;
                let errorCount = 0;
                
                for (let i = 0; i < jsonData.length; i++) {
                    try {
                        const row = jsonData[i];
                        if (!row) continue;
                        
                        // 获取字段值
                        const skuCode = row['SKU编号'] || row['sku_code'] || row['SKU'] || row['sku'] || null;
                        const regionName = row['地域名称'] || row['地域'] || row['地域ID'] || row['region'] || null;
                        const receivedQty = row['入库数量'] || row['received_qty'] || row['数量'] || row['qty'] || null;
                        const location = row['库位'] || row['location'] || row['库位信息'] || null;
                        const poCode = row['采购单号'] || row['po_code'] || row['PO'] || null;
                        const notes = row['备注'] || row['notes'] || row['remark'] || null;
                        
                        // 根据地域名称查找地域ID
                        let regionId = null;
                        if (regionName) {
                            const region = this.regions.find(r => 
                                r.name === regionName || 
                                r.region_name === regionName ||
                                r.id == regionName
                            );
                            if (region) {
                                regionId = region.id;
                            }
                        }
                        
                        // 验证
                         const errors = [];
                         if (!regionId) errors.push('地域名称不存在');
                         if (!receivedQty || receivedQty <= 0) errors.push('入库数量无效');
                        
                        const isValid = errors.length === 0;
                        
                        if (isValid) validCount++;
                        else errorCount++;
                        
                        const tr = document.createElement('tr');
                        tr.innerHTML = `
                            <td>${i + 1}</td>
                            <td>${skuCode || '<span style="color:red">缺失</span>'}</td>
                            <td>${regionName || '-'}</td>
                            <td>${receivedQty || '-'}</td>
                            <td>${location || '-'}</td>
                            <td>${poCode || '-'}</td>
                            <td>${notes || '-'}</td>
                            <td>
                                <span style="color: ${isValid ? 'green' : 'red'}">
                                    ${isValid ? '✓ 有效' : '✗ ' + errors.join(', ')}
                                </span>
                            </td>
                        `;
                        if (tbody) tbody.appendChild(tr);
                        
                        if (isValid) {
                             items.push({
                                 sku_code: skuCode ? skuCode.toString().trim() : null,
                                 region_id: regionId,
                                 received_qty: parseInt(receivedQty),
                                 location: location ? location.toString().trim() : null,
                                 po_code: poCode ? poCode.toString().trim() : null,
                                 notes: notes ? notes.toString().trim() : null
                             });
                         }
                    } catch (rowError) {
                        console.error(`第${i + 1}行解析错误:`, rowError);
                        errorCount++;
                    }
                }
                
                const previewCount = document.getElementById('inventoryPreviewCount');
                if (previewCount) previewCount.textContent = items.length;
                
                const importPreview = document.getElementById('inventoryImportPreview');
                if (importPreview) importPreview.style.display = 'block';
                
                this.importInventoryItems = items;
                
                const confirmBtn = document.getElementById('inventoryConfirmImportBtn');
                if (confirmBtn) {
                    confirmBtn.disabled = items.length === 0;
                    if (items.length === 0) {
                        confirmBtn.innerHTML = '<i class="fas fa-upload"></i> 无有效数据';
                        this.showToast('未找到有效数据', 'error');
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
        
        reader.readAsArrayBuffer(file);
    }
    
    /**
     * 确认导入
     */
    async confirmImportInventory() {
        if (!this.importInventoryItems || this.importInventoryItems.length === 0) {
            this.showToast('没有可导入的数据，请先预览', 'warning');
            return;
        }
        
        const confirmBtn = document.getElementById('inventoryConfirmImportBtn');
        if (confirmBtn) {
            confirmBtn.disabled = true;
            confirmBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 导入中...';
        }
        
        let successCount = 0;
        let failedCount = 0;
        
        try {
            for (const item of this.importInventoryItems) {
                try {
                    await window.apiClient.createInventoryItem(item);
                    successCount++;
                } catch (err) {
                    console.error('导入失败:', err);
                    failedCount++;
                }
            }
            
            this.showToast(`导入完成：成功${successCount}条，失败${failedCount}条`, failedCount > 0 ? 'warning' : 'success');
            this.closeImportModal();
            await this.loadInventory();
            
        } catch (error) {
            console.error('导入失败:', error);
            this.showToast('导入失败: ' + error.message, 'error');
        }
        
        if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.innerHTML = `<i class="fas fa-upload"></i> 确认导入 (${this.importInventoryItems.length}条)`;
        }
    }
}

// 全局函数，供 HTML onclick 使用
window.closeModal = () => inventoryManager.closeAllModals();
window.showDetail = (id) => inventoryManager.showDetailModal(id);

// 初始化应用
document.addEventListener('DOMContentLoaded', () => {
    window.inventoryManager = new InventoryManager();
});

