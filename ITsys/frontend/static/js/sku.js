/**
 * ITsys SKU管理系统 - 主应用逻辑（适配3级分类）
 */
class SkuManager {
    constructor() {
        this.skus = [];
        this.filteredSkus = [];
        this.currentEditId = null;
        this.currentDeleteId = null;
        this.categories = []; // 仅包含3级分类：21(一级)、22(二级)、30(三级)
        this.allSkus = [];
        this.currentPage = 1;
        this.pageSize = 20;
        this.totalPages = 1;
        this.totalItems = 0;
        this.imageUploadComponent = null; // 图片上传组件实例
        this.zoneMap = {
            0: { name: '正常仓', className: 'zone-normal' },
            1: { name: '隔离仓', className: 'zone-quarantine' },
            2: { name: '呆滞仓', className: 'zone-dead' }
        };
        this.currentDetailImages = [];
        this.currentDetailImageIndex = 0;
        
        // 延迟初始化，确保DOM加载完成
        setTimeout(() => {
            this.init();
        }, 100);
    }

    /**
     * 重置并刷新列表
     */
    resetAndRefresh() {
        // 1. 清空输入框
        ['searchInput', 'filterSelectedCategoryId', 'zoneFilter'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });

        // 2. 重置三级分类选择器
        this.resetFilterCategorySelection();

        // 3. 分页重置
        this.currentPage = 1;
        this.pageSize = 20;
        const pageSizeSelect = document.getElementById('pageSizeSelect');
        if (pageSizeSelect) pageSizeSelect.value = 20;

        // 4. 重新加载无筛选数据
        this.loadSkus();

        // 5. 提示
        this.showToast('已刷新并清除筛选', 'success');
    }

    /**
     * 显示仓库区域设置模态框
     */
    async showSkuZoneModal(skuId) {
        try {
            const sku = await apiClient.getSkuById(skuId);
            
            // 设置当前值
            document.getElementById('skuZoneSkuId').value = skuId;
            // document.getElementById('skuZoneCurrent').textContent = 
            //     this.zoneMap[sku.warehouse_zone]?.name || '未知';
            document.getElementById('skuNewZone').value = sku.warehouse_zone || 0;
            document.getElementById('skuZoneReason').value = sku.quarantine_reason || '';
            
            // 根据选择显示/隐藏隔离原因输入框
            this.toggleZoneReasonField(sku.warehouse_zone || 0);
            
            // 绑定change事件
            const newZoneSelect = document.getElementById('skuNewZone');
            if (newZoneSelect) {
                newZoneSelect.addEventListener('change', (e) => {
                    this.toggleZoneReasonField(parseInt(e.target.value));
                });
            }
            
            // 显示模态框
            const modal = document.getElementById('skuZoneModal');
            if (modal) {
                modal.classList.add('show');
                document.body.style.overflow = 'hidden';
            }
        } catch (error) {
            this.showToast(`加载SKU信息失败：${error.message}`, 'error');
        }
    }

    /**
     * 切换隔离原因字段显示
     */
    toggleZoneReasonField(warehouseZone) {
        const reasonGroup = document.getElementById('skuZoneReasonGroup');
        if (!reasonGroup) return;
        
        if (warehouseZone === 1) {
            reasonGroup.style.display = 'block';
        } else {
            reasonGroup.style.display = 'none';
        }
    }

    /**
     * 确认修改仓库区域
     */
    async confirmSkuZoneChange() {
        const skuId = document.getElementById('skuZoneSkuId').value;
        const newZone = parseInt(document.getElementById('skuNewZone').value);
        const reason = document.getElementById('skuZoneReason').value.trim();
        
        if (newZone === 1 && !reason) {
            this.showToast('选择隔离仓必须填写隔离原因', 'warning');
            return;
        }
        
        try {
            const updateData = {
                warehouse_zone: newZone
            };
            
            if (newZone === 1) {
                updateData.quarantine_reason = reason;
            } else {
                updateData.quarantine_reason = null;
            }
            
            await this.updateSkuZone(skuId, updateData);
            this.closeSkuZoneModal();
        } catch (error) {
            // 错误已在updateSkuZone中处理
        }
    }

 /**
 * 更新SKU仓库区域（增强版 - 处理找不到SKU的情况）
 */
async updateSkuZone(skuId, updateData) {
    try {
        console.log('开始更新仓库区域，SKU ID:', skuId, '数据:', updateData);
        this.showLoading(true);
        
        const response = await apiClient.updateSkuZone(skuId, updateData);
        
        if (response && response.hasOwnProperty('warehouse_zone')) {
            // ✅ 关键：检查是否成功更新了本地数据
            const updateSuccess = this.updateLocalSkuData(skuId, {
                warehouse_zone: response.warehouse_zone,
                quarantine_reason: response.quarantine_reason || null
            });
            
            if (!updateSuccess) {
                // 如果本地找不到该SKU，强制重新加载数据
                console.warn('本地找不到该SKU，强制重新加载数据...');
                throw new Error('本地数据不存在');
            }
            
            // ✅ 强制重新渲染当前页
            this.renderPage();
            
            // ✅ 延迟后检查DOM是否更新
            setTimeout(() => {
                const badge = document.querySelector(`tr[data-sku-id="${skuId}"] .zone-badge`);
                if (badge) {
                    const expectedZone = this.zoneMap[response.warehouse_zone];
                    if (badge.textContent.trim() !== expectedZone.name) {
                        console.warn('DOM更新滞后，强制刷新');
                        this.renderPage();
                    }
                }
            }, 100);
            
            this.showToast('仓库区域更新成功', 'success');
        } else {
            // 如果响应不完整，重新加载数据
            throw new Error('API响应不完整');
        }
        
        this.showLoading(false);
        return response;
    } catch (error) {
        this.showLoading(false);
        console.error('仓库区域更新失败:', error);
        this.showToast(`仓库区域更新失败: ${error.message}，正在刷新数据...`, 'error');
        
        // ✅ 失败后备：重新加载数据确保一致性
        await this.loadSkus(this.currentPage, this.pageSize, true);
        
        throw error;
    }
}
/**
 * 更新本地SKU数据（终极修复版 - 解决ID类型不匹配问题）
 */
updateLocalSkuData(skuId, updatedFields) {
    console.log('更新本地SKU数据:', { skuId, updatedFields });
    
    let updated = false;
    
    // ✅ 统一转换为字符串进行比较
    const targetId = String(skuId);
    
    // 1. 更新 allSkus（主数据源）
    const allIndex = this.allSkus.findIndex(sku => String(sku.id) === targetId);
    if (allIndex !== -1) {
        const oldValue = this.allSkus[allIndex].warehouse_zone;
        // 创建新对象替换，确保引用变化触发视图更新
        this.allSkus[allIndex] = { ...this.allSkus[allIndex], ...updatedFields };
        console.log(`✅ 更新allSkus[${allIndex}]，warehouse_zone: ${oldValue} -> ${this.allSkus[allIndex].warehouse_zone}`);
        updated = true;
    }

    // 2. 同步更新 filteredSkus
    const filteredIndex = this.filteredSkus.findIndex(sku => String(sku.id) === targetId);
    if (filteredIndex !== -1) {
        const updatedFromAll = this.allSkus.find(sku => String(sku.id) === targetId);
        if (updatedFromAll) {
            this.filteredSkus[filteredIndex] = { ...updatedFromAll };
            console.log(`✅ 同步更新filteredSkus[${filteredIndex}]`);
            updated = true;
        }
    }

    // 3. 同步更新当前页显示的 skus
    const displayIndex = this.skus.findIndex(sku => String(sku.id) === targetId);
    if (displayIndex !== -1) {
        const updatedFromFiltered = this.filteredSkus.find(sku => String(sku.id) === targetId);
        if (updatedFromFiltered) {
            this.skus[displayIndex] = { ...updatedFromFiltered };
            console.log(`✅ 同步更新skus[${displayIndex}]`);
            updated = true;
        }
    }
    
    if (!updated) {
        // ❌ 如果还找不到，说明数据根本不存在，需要重新加载
        console.error(`❌ 未在任何SKU列表中找到SKU ${targetId}，准备重新加载数据...`);
        // 返回 false 让调用者知道需要重新加载
        return false;
    }
    
    return true;
}
    /**
     * 关闭仓库区域模态框
     */
    closeSkuZoneModal() {
        const modal = document.getElementById('skuZoneModal');
        if (modal) {
            modal.classList.remove('show');
            document.body.style.overflow = '';
        }
    }

    /**
     * 初始化：加载数据+绑定事件
     */
    async init() {
        try {
            this.bindEvents();
            await this.loadAllCategories();
            this.populateLevel1Categories('form');
            await this.loadSkus();
            this.checkSkuBackendConnection();
        } catch (error) {
            console.error('初始化失败:', error);
        }
    }

    /**
     * 检查SKU后端服务连接
     */
    async checkSkuBackendConnection() {
        try {
            await apiClient.skuHealthCheck();
            console.log('SKU后端服务连接正常');
        } catch (error) {
            this.showToast('无法连接到SKU后端服务，请确保服务已启动', 'error');
        }
    }

    /* 更新底部分页控件文字 & 按钮状态 */
    updatePagination() {
        const cur = document.getElementById('currentPage');
        const tot = document.getElementById('totalPages');
        const sum = document.getElementById('totalItems');
        if (cur) cur.textContent = this.currentPage;
        if (tot) tot.textContent = this.totalPages;
        if (sum) sum.textContent = this.totalItems;

        const prevBtn = document.getElementById('prevPage');
        const nextBtn = document.getElementById('nextPage');
        if (prevBtn) prevBtn.disabled = this.currentPage === 1;
        if (nextBtn) nextBtn.disabled = this.currentPage === this.totalPages;
    }

    prevPage() {
        if (this.currentPage > 1) {
            this.currentPage--;
            this.renderPage();
        }
    }

    nextPage() {
        if (this.currentPage < this.totalPages) {
            this.currentPage++;
            this.renderPage();
        }
    }
renderPage() {
    console.log('🔄 renderPage 被调用:', {
        currentPage: this.currentPage,
        pageSize: this.pageSize,
        filteredSkus总数: this.filteredSkus.length
    });
    
    const start = (this.currentPage - 1) * this.pageSize;
    const end = start + this.pageSize;
    
    // 关键：每次都重新切片，确保获取最新数据
    this.skus = this.filteredSkus.slice(start, end);
    
    console.log('   当前页数据切片:', { start, end, 当前页记录数: this.skus.length });
    console.log('   当前页IDs:', this.skus.map(s => s.id));
    
    this.renderSkus();
    this.updatePagination();
    
    console.log('✅ renderPage 完成');
}

    /**
     * 绑定所有DOM事件
     */
    bindEvents() {
        try {
            // 1. 头部按钮事件
            const refreshBtn = document.getElementById('refreshBtn');
            if (refreshBtn) {
                refreshBtn.addEventListener('click', () => this.resetAndRefresh());
            }

            const addSkuBtn = document.getElementById('addSkuBtn');
            if (addSkuBtn) {
                addSkuBtn.addEventListener('click', () => this.showAddModal());
            }

            // 2. 筛选器事件（仅三级分类）
            this.bindFilterEvents();
            
            // 3. 表单事件
            const skuForm = document.getElementById('skuForm');
            if (skuForm) {
                skuForm.addEventListener('submit', (e) => this.handleFormSubmit(e));
            }

            // 4. 删除确认事件
            const confirmDeleteBtn = document.getElementById('confirmDeleteBtn');
            if (confirmDeleteBtn) {
                confirmDeleteBtn.addEventListener('click', () => this.confirmDelete());
            }

            // 5. 全局ESC关闭模态框
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    this.closeModal();
                    this.closeDeleteModal();
                    this.closeDetailModal();
                    this.closeSkuZoneModal();
                    this.closeSkuLockModal();
                }
            });

            // 统一关闭所有弹窗（点 × 图标）
            document.addEventListener('click', e => {
                if (e.target.classList.contains('js-modal-close')) {
                    const modal = e.target.closest('.modal');
                    if (modal) {
                        modal.classList.remove('show');
                        document.body.style.overflow = '';
                    }
                }
            });
            
            // 锁定状态弹窗提交
            const skuLockForm = document.getElementById('skuLockForm');
            if (skuLockForm) {
                skuLockForm.addEventListener('submit', e => this.handleSkuLockSubmit(e));
            }
            
            // 分页按钮
            const prevPageBtn = document.getElementById('prevPage');
            const nextPageBtn = document.getElementById('nextPage');
            const pageSizeSelect = document.getElementById('pageSizeSelect');
            
            if (prevPageBtn) prevPageBtn.addEventListener('click', () => this.prevPage());
            if (nextPageBtn) nextPageBtn.addEventListener('click', () => this.nextPage());
            if (pageSizeSelect) {
                pageSizeSelect.addEventListener('change', (e) => {
                    const newSize = parseInt(e.target.value);
                    this.loadSkus(1, newSize, true);
                });
            }

            console.log('事件绑定完成');
        } catch (error) {
            console.error('事件绑定失败:', error);
        }
    }

    /**
     * 绑定筛选器事件（适配三级分类）
     */
    bindFilterEvents() {
        // 筛选区域三级分类事件
        const filterSelectors = [
            'filter-category-level1',
            'filter-category-level2', 
            'filter-category-level3'
        ];

        filterSelectors.forEach((selectorId, index) => {
            const selector = document.getElementById(selectorId);
            if (selector) {
                selector.addEventListener('change', (e) => {
                    this.handleFilterCategoryChange(index + 1, e.target.value);
                });
            }
        });

        // 表单区域三级分类事件
        const formSelectors = [
            'category-level1',
            'category-level2',
            'category-level3'
        ];
        
        const zoneFilter = document.getElementById('zoneFilter');
        if (zoneFilter) {
            zoneFilter.addEventListener('change', () => this.applyFilters());
        }
        
        formSelectors.forEach((selectorId, index) => {
            const selector = document.getElementById(selectorId);
            if (selector) {
                selector.addEventListener('change', (e) => {
                    this.handleFormCategoryChange(index + 1, e.target.value);
                });
            }
        });

        // 搜索框
        const searchInput = document.getElementById('searchInput');
        if (searchInput) {
            searchInput.addEventListener('input', () => this.applyFilters());
        }
    }

    /**
 * 加载所有分类数据（只保留3级分类：21/22/30）
 */
async loadAllCategories() {
    try {
        const allCategories = await apiClient.getCategories();
        this.categories = allCategories.filter(category => [21, 22, 30].includes(category.level_code));
        this.initCategorySelectors();
        console.log('分类数据加载完成:', this.categories.length);
        return this.categories; // 返回以便链式调用
    } catch (error) {
        console.error('加载分类失败:', error);
        this.showToast(`加载分类失败: ${error.message}`, 'warning');
        this.categories = [];
        throw error;
    }
}

    /* ===== 锁定状态正式弹窗 ===== */
    async showSkuLockModal(skuId) {
        try {
            const sku = await apiClient.getSkuById(skuId);
            const map = ['未锁定', '锁定1级（禁止删除）', '锁定2级（禁止更改删除）'];

            // 安全回填
            const curStatusEl = document.getElementById('skuCurrentLockStatus');
            const newStatusEl = document.getElementById('skuNewLockStatus');
            const reasonEl = document.getElementById('skuLockReason');
            const modalEl = document.getElementById('skuLockModal');
            const skuIdEl = document.getElementById('skuLockSkuId');

            if (curStatusEl) curStatusEl.textContent = map[sku.lock_status || 0];
            if (newStatusEl) newStatusEl.value = sku.lock_status || 0;
            if (reasonEl) reasonEl.value = '';
            if (skuIdEl) skuIdEl.value = skuId;

            if (modalEl) {
                modalEl.classList.add('show');
                document.body.style.overflow = 'hidden';
            }
        } catch (error) {
            this.showToast(`加载SKU信息失败：${error.message}`, 'error');
        }
    }

    async handleSkuLockSubmit(e) {
        e.preventDefault();
        const skuId = document.getElementById('skuLockSkuId').value;
        const status = parseInt(document.getElementById('skuNewLockStatus').value);
        const reason = document.getElementById('skuLockReason').value.trim();

        if (![0, 1, 2].includes(status)) {
            this.showToast('请选择有效的锁定状态', 'warning');
            return;
        }

        try {
            await this.updateSkuLockStatus(skuId, status, reason);
            this.closeSkuLockModal();
        } catch (error) {
            // 错误已在updateSkuLockStatus中处理
        }
    }

    closeSkuLockModal() {
        const modal = document.getElementById('skuLockModal');
        if (modal) {
            modal.classList.remove('show');
            document.body.style.overflow = '';
        }
    }

    /**
     * 初始化所有分类选择器
     */
    initCategorySelectors() {
        this.initFilterCategorySelectors();
        this.initFormCategorySelectors();
    }

    /**
     * 初始化筛选区域的分类选择器
     */
    initFilterCategorySelectors() {
        this.populateLevel1Categories('filter');
    }

    /**
     * 初始化表单的分类选择器
     */
    initFormCategorySelectors() {
        this.populateLevel1Categories('form');
    }

    /**
     * 填充一级分类（level_code=21）
     */
    populateLevel1Categories(type = 'filter') {
        const prefix = type === 'filter' ? 'filter-' : '';
        const level1Selector = document.getElementById(`${prefix}category-level1`);
        if (!level1Selector) return;

        const level1Categories = this.categories.filter(cat => cat.level_code === 21);
        
        level1Selector.innerHTML = '<option value="">一级分类</option>';
        level1Categories.forEach(category => {
            const option = new Option(category.name, String(category.id));
            level1Selector.add(option);
        });
        console.log('populateLevel1Categories called, options count:', level1Selector.options.length);
    }

    /**
     * 处理筛选区域分类变化
     */
    handleFilterCategoryChange(level, categoryId) {
        if (categoryId) {
            if (level < 3) {
                this.loadSubCategories(categoryId, level + 1, 'filter');
            }
        } else {
            this.resetSubsequentSelectors(level, 'filter');
        }
        
        this.updateFilterSelectedCategory();
        this.applyFilters();
    }

    /**
     * 一级分类变化时立即触发筛选
     */
    onLevel1Change() {
        this.resetSubsequentSelectors(1, 'filter');
        const level1Id = document.getElementById('filter-category-level1').value;
        if (level1Id) {
            this.loadSubCategories(level1Id, 2, 'filter');
        }
        this.updateFilterSelectedCategory();
        this.applyFilters();
    }

    /**
     * 二级分类变化时立即触发筛选
     */
    onLevel2Change() {
        this.resetSubsequentSelectors(2, 'filter');
        const level2Id = document.getElementById('filter-category-level2').value;
        if (level2Id) {
            this.loadSubCategories(level2Id, 3, 'filter');
        }
        this.updateFilterSelectedCategory();
        this.applyFilters();
    }


handleFormCategoryChange(level, categoryId) {
    if (categoryId) {
        if (level < 3) {
            // 正常用户操作时，需要重置后续选择器（不传 skipReset 或使用默认值）
            this.loadSubCategories(categoryId, level + 1, 'form');
        }
    } else {
        this.resetSubsequentSelectors(level, 'form');
    }
    
    this.updateFormSelectedCategory();
}
    
    /**
     * 更新表单区域选中的分类ID
     */
    updateFormSelectedCategory() {
        let selectedCategoryId = '';
        
        for (let i = 3; i >= 1; i--) {
            const selector = document.getElementById(`category-level${i}`);
            if (selector && selector.value) {
                selectedCategoryId = selector.value;
                console.log(`[DEBUG] updateFormSelectedCategory: 找到级别${i}的分类ID=${selectedCategoryId}`);
                break;
            }
        }
        
        const hiddenInput = document.getElementById('selectedCategoryId');
        if (hiddenInput) {
            hiddenInput.value = selectedCategoryId;
            console.log(`[DEBUG] updateFormSelectedCategory: hiddenInput设置为 ${selectedCategoryId}`);
        }
        
        // 检测是否为电阻、电容、电感分类，自动生成参数
        this.autoGenerateParams(selectedCategoryId);
    }
    
    /**
     * 电子元件参数模板
     * precisionMap和voltageMap用于下拉显示详细说明，但保存时只取首字母
     */
    getElectronicParams(categoryId) {
        if (!categoryId) return null;
        
        // 获取分类名称
        const category = this.categories.find(c => c.id == categoryId);
        if (!category) return null;
        
        const categoryName = category.name || '';
        
        // 电阻精度：显示详细说明，保存时只取首字母
        const resistorPrecisionMap = [
            { value: '', label: '请选择' },
            { value: 'L', label: 'L - 0.01%' },
            { value: 'A', label: 'A - 0.05%' },
            { value: 'B', label: 'B - 0.1%' },
            { value: 'C', label: 'C - 0.25%' },
            { value: 'D', label: 'D - 0.5%' },
            { value: 'F', label: 'F - 1%' },
            { value: 'G', label: 'G - 2%' },
            { value: 'J', label: 'J - 5%' },
            { value: 'K', label: 'K - 10%' },
            { value: 'M', label: 'M - 20%' },
            { value: 'N', label: 'N - 30%' }
        ];
        
        // 电容精度：显示详细说明，保存时只取首字母
        const capacitorPrecisionMap = [
            { value: '', label: '请选择' },
            { value: 'B', label: 'B - 0.1pF' },
            { value: 'C', label: 'C - 0.25pF' },
            { value: 'D', label: 'D - 0.5pF' },
            { value: 'F', label: 'F - 1%' },
            { value: 'G', label: 'G - 2%' },
            { value: 'J', label: 'J - 5%' },
            { value: 'K', label: 'K - 10%' },
            { value: 'M', label: 'M - 20%' },
            { value: 'Z', label: 'Z - +80%/-20%' }
        ];
        
        // 电容耐压：显示详细说明，保存时只取首字母
        const capacitorVoltageMap = [
            { value: '', label: '请选择' },
            { value: 'R', label: 'R - 4V' },
            { value: 'Q', label: 'Q - 6.3V' },
            { value: 'P', label: 'P - 10V' },
            { value: 'O', label: 'O - 16V' },
            { value: 'A', label: 'A - 25V' },
            { value: 'L', label: 'L - 35V' },
            { value: 'B', label: 'B - 50V' },
            { value: 'C', label: 'C - 100V' },
            { value: 'D', label: 'D - 200V' },
            { value: 'E', label: 'E - 250V' },
            { value: 'F', label: 'F - 350V' },
            { value: 'G', label: 'G - 500V' },
            { value: 'H', label: 'H - 630V' },
            { value: 'I', label: 'I - 1000V' },
            { value: 'J', label: 'J - 2000V' },
            { value: 'K', label: 'K - 3000V' }
        ];
        
        // 电阻参数
        if (categoryName.includes('电阻')) {
            return [
                { name: '封装', type: 'select', options: ['', '0105', '0201', '0402', '0603', '0805', '1206', '1210', '1812', '2010', '2512'] },
                { name: '阻值', type: 'text', placeholder: '如：10KΩ' },
                { name: '精度', type: 'select', options: resistorPrecisionMap, saveKey: 'value', displayKey: 'label' }
            ];
        }
        
        // 电容参数
        if (categoryName.includes('电容')) {
            return [
                { name: '封装', type: 'select', options: ['', '0105','0201', '0402', '0603', '0805', '1206', '1210', '1812', '2010', '2512'] },
                { name: '容值', type: 'text', placeholder: '如：100nF' },
                { name: '精度', type: 'select', options: capacitorPrecisionMap, saveKey: 'value', displayKey: 'label' },
                { name: '耐压', type: 'select', options: capacitorVoltageMap, saveKey: 'value', displayKey: 'label' }
            ];
        }
        
        // 电感参数
        if (categoryName.includes('电感')) {
            return [
                { name: '封装', type: 'text', placeholder: '如：0805' },
                { name: '感值', type: 'text', placeholder: '如：10µH' }
            ];
        }
        
        return null;
    }
    
    /**
     * 自动生成电子元件参数行
     */
    autoGenerateParams(categoryId) {
        const params = this.getElectronicParams(categoryId);
        const container = document.getElementById('skuParamsContainer');
        if (!container) return;
        
        // 如果不是电子元件分类，恢复默认参数行
        if (!params) {
            container.innerHTML = `
                <div class="param-row" style="display: flex; gap: 8px; margin-bottom: 8px; align-items: center;">
                    <input type="text" class="sku-param-name form-input" placeholder="参数名称（如阻值）" style="flex: 1;">
                    <span style="color: #666;">：</span>
                    <input type="text" class="sku-param-value form-input" placeholder="参数值（如10K）" style="flex: 1;">
                    <button type="button" class="btn btn-sm btn-secondary param-remove" onclick="skuManager.removeSkuParamRow(this)" style="display: none;">
                        <i class="fas fa-minus"></i>
                    </button>
                </div>
            `;
            return;
        }
        
        // 清空现有参数行
        container.innerHTML = '';
        
        // 生成参数行
        params.forEach((param, index) => {
            const row = document.createElement('div');
            row.className = 'param-row';
            row.style.cssText = 'display: flex; gap: 8px; margin-bottom: 8px; align-items: center;';
            
            // 参数名称（只读）
            const nameInput = document.createElement('input');
            nameInput.type = 'text';
            nameInput.className = 'sku-param-name form-input';
            nameInput.style.cssText = 'flex: 1;';
            nameInput.value = param.name;
            nameInput.readOnly = true;
            
            const colon = document.createElement('span');
            colon.style.cssText = 'color: #666;';
            colon.textContent = '：';
            
            let valueInput;
            
            if (param.type === 'select') {
                // 下拉选择框
                valueInput = document.createElement('select');
                valueInput.className = 'sku-param-value form-input';
                valueInput.style.cssText = 'flex: 1;';
                
                // 判断options是数组还是对象数组
                if (param.options && param.options.length > 0 && typeof param.options[0] === 'object') {
                    // 对象数组格式：{value, label}
                    param.options.forEach(opt => {
                        const option = document.createElement('option');
                        option.value = opt[param.saveKey || 'value'];
                        option.textContent = opt[param.displayKey || 'label'];
                        valueInput.appendChild(option);
                    });
                } else {
                    // 普通数组格式
                    param.options.forEach(opt => {
                        const option = document.createElement('option');
                        option.value = opt;
                        option.textContent = opt || '请选择';
                        valueInput.appendChild(option);
                    });
                }
            } else {
                // 文本输入框
                valueInput = document.createElement('input');
                valueInput.type = 'text';
                valueInput.className = 'sku-param-value form-input';
                valueInput.style.cssText = 'flex: 1;';
                valueInput.placeholder = param.placeholder || '';
            }
            
            // 删除按钮
            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'btn btn-sm btn-secondary param-remove';
            removeBtn.style.cssText = 'display: none;';
            removeBtn.innerHTML = '<i class="fas fa-minus"></i>';
            removeBtn.onclick = function() { skuManager.removeSkuParamRow(this); };
            
            row.appendChild(nameInput);
            row.appendChild(colon);
            row.appendChild(valueInput);
            row.appendChild(removeBtn);
            container.appendChild(row);
        });
    }


/**
 * 加载子分类（按层级规则：21→22→30）- 修复版，添加 skipReset 参数
 */
loadSubCategories(parentId, targetLevel, type = 'filter', skipReset = false) {
    const prefix = type === 'filter' ? 'filter-' : '';
    const targetSelector = document.getElementById(`${prefix}category-level${targetLevel}`);
    if (!targetSelector) {
        console.warn(`Target selector ${prefix}category-level${targetLevel} not found`);
        return;
    }

    const parentIdStr = String(parentId);
    const parentCategory = this.categories.find(cat => String(cat.id) === parentIdStr);
    
    if (!parentCategory) {
        console.warn(`Parent category ${parentId} not found`);
        targetSelector.disabled = true;
        targetSelector.innerHTML = `<option value="">${this.getLevelName(targetLevel)}</option>`;
        return;
    }

    let validChildLevelCode = null;
    switch (parentCategory.level_code) {
        case 21: validChildLevelCode = 22; break;
        case 22: validChildLevelCode = 30; break;
        case 30: validChildLevelCode = null; break;
        default: console.warn(`Unknown level_code: ${parentCategory.level_code}`);
    }

    if (!validChildLevelCode) {
        targetSelector.disabled = true;
        targetSelector.innerHTML = `<option value="">无${this.getLevelName(targetLevel)}</option>`;
        return;
    }

    const subCategories = this.categories.filter(cat => {
        const catParentId = cat.parent_id != null ? String(cat.parent_id) : null;
        return catParentId === parentIdStr && cat.level_code === validChildLevelCode;
    });
    
    console.log(`loadSubCategories: parent=${parentId}(${parentCategory.name}), level=${targetLevel}, found ${subCategories.length} children`);
    
    targetSelector.disabled = false;
    targetSelector.innerHTML = `<option value="">${this.getLevelName(targetLevel)}</option>`;
    
    if (subCategories.length > 0) {
        subCategories.forEach(category => {
            const option = new Option(category.name, String(category.id));
            targetSelector.add(option);
        });
    } else {
        targetSelector.disabled = true;
    }

    // 关键修复：根据 skipReset 参数决定是否重置后续选择器
    if (!skipReset) {
        this.resetSubsequentSelectors(targetLevel, type);
    }
}

    /**
     * 重置后续选择器（最多重置到三级）
     */
    resetSubsequentSelectors(fromLevel, type = 'filter') {
        const prefix = type === 'filter' ? 'filter-' : '';
        for (let level = fromLevel + 1; level <= 3; level++) {
            const selector = document.getElementById(`${prefix}category-level${level}`);
            if (selector) {
                selector.disabled = true;
                selector.innerHTML = `<option value="">${this.getLevelName(level)}</option>`;
            }
        }
    }

    /**
     * 获取层级名称
     */
    getLevelName(level) {
        const levelNames = {
            1: '一级分类',
            2: '二级分类',
            3: '三级分类'
        };
        return levelNames[level] || '分类';
    }

    /**
     * 更新筛选区域选中的分类ID
     */
    updateFilterSelectedCategory() {
        let selectedCategoryId = '';
        
        for (let i = 3; i >= 1; i--) {
            const selector = document.getElementById(`filter-category-level${i}`);
            if (selector && selector.value) {
                selectedCategoryId = selector.value;
                break;
            }
        }
        
        const hiddenInput = document.getElementById('filterSelectedCategoryId');
        if (hiddenInput) {
            hiddenInput.value = selectedCategoryId;
        }
    }


 getCategoryPath(categoryId) {
    const path = [];
    const targetId = String(categoryId);
    
    let current = this.categories.find(cat => String(cat.id) === targetId);
    const visited = new Set(); // 防止循环引用
    
    while (current && !visited.has(current.id)) {
        visited.add(current.id);
        path.unshift(current);
        
        // 检查 parent_id：null、undefined、0、"0"、"" 都视为无父级
        const parentId = current.parent_id;
        if (parentId == null || parentId === undefined || parentId === 0 || parentId === "0" || parentId === "") {
            break;
        }
        
        const parentIdStr = String(parentId);
        current = this.categories.find(cat => String(cat.id) === parentIdStr);
    }
    
    console.log('getCategoryPath result for', categoryId, ':', path.map(c => c.name));
    return path;
}
    /**
     * 重置筛选区域分类选择
     */
    resetFilterCategorySelection() {
        const filterSelectors = ['filter-category-level1', 'filter-category-level2', 'filter-category-level3'];
        filterSelectors.forEach((selectorId) => {
            const selector = document.getElementById(selectorId);
            if (selector) {
                if (selectorId === 'filter-category-level1') {
                    selector.innerHTML = '<option value="">一级分类</option>';
                } else {
                    selector.disabled = true;
                    selector.innerHTML = `<option value="">${this.getLevelName(Number(selectorId.split('-')[3]))}</option>`;
                }
            }
        });
        const hiddenInput = document.getElementById('filterSelectedCategoryId');
        if (hiddenInput) {
            hiddenInput.value = '';
        }
        this.populateLevel1Categories('filter');
        this.applyFilters();
    }

    /**
 * 重置表单分类选择（修复版 - 保留一级分类选项）
 */
resetCategorySelection() {
    // 重置2、3级选择器
    [2, 3].forEach(l => {
        const sel = document.getElementById(`category-level${l}`);
        if (sel) {
            sel.innerHTML = `<option value="">${this.getLevelName(l)}</option>`;
            sel.disabled = true;
        }
    });

    // 重置1级选择器的值，但保留选项
    const level1Sel = document.getElementById('category-level1');
    if (level1Sel) {
        level1Sel.value = '';
    }

    const hiddenInput = document.getElementById('selectedCategoryId');
    if (hiddenInput) hiddenInput.value = '';
    
    const path = document.querySelector('.category-path');
    if (path) path.remove();

    // 不要在这里调用 populateLevel1Categories，避免重复填充
    // this.populateLevel1Categories('form');
    
    // 重置参数行为空
    this.autoGenerateParams(null);
}

setCategorySelection(categoryId) {
    console.log('setCategorySelection called with categoryId:', categoryId);
    if (!categoryId) {
        this.resetCategorySelection();
        return Promise.resolve();
    }
    
    // 如果分类数据未加载，等待加载完成
    if (!this.categories || this.categories.length === 0) {
        console.log('分类数据未加载，等待 loadAllCategories 完成...');
        return this.loadAllCategories().then(() => {
            return this.setCategorySelection(categoryId);
        });
    }
    
    const path = this.getCategoryPath(categoryId);
    console.log('getCategoryPath result:', path);
    
    if (!path || path.length === 0) {
        console.warn('未找到分类路径，categoryId:', categoryId);
        console.log('Available categories:', this.categories);
        this.resetCategorySelection();
        return Promise.resolve();
    }
    
    return this.setCategoryByPath(path);
}
/**
 * 根据路径设置分类选择（修复版 - 使用 skipReset 参数）
 */
setCategoryByPath(path) {
    console.log('setCategoryByPath:', path.map(p => p.name));
    
    // 重置表单分类选择（保留一级分类选项）
    this.resetCategorySelection();
    this.populateLevel1Categories('form');
    
    // 逐级加载和设置
    path.forEach((category, index) => {
        const level = index + 1;
        const selector = document.getElementById(`category-level${level}`);
        
        if (!selector) {
            console.warn(`Selector category-level${level} not found`);
            return;
        }
        
        // 如果不是最后一级，加载子分类到下一级
        // 关键：传入 skipReset=true，避免清空刚加载的选项
        if (level < 3) {
            this.loadSubCategories(category.id, level + 1, 'form', true);
        }
        
        // 设置当前选择器的值
        selector.value = String(category.id);
       console.log(`Level ${level} set to ${category.id}, options count: ${selector.options.length}, value after set: ${selector.value}`);
    });
    
    this.updateFormSelectedCategory();
}
/**
 * 等待选择器包含指定选项
 */
waitForOptions(selector, expectedValue, maxAttempts = 50, interval = 20) {
    return new Promise((resolve) => {
        let attempts = 0;
        
        const check = () => {
            attempts++;
            
            // 检查选项是否存在
            const optionExists = Array.from(selector.options).some(opt => opt.value === expectedValue);
            
            if (optionExists) {
                resolve();
            } else if (attempts >= maxAttempts) {
                console.warn(`等待选项 ${expectedValue} 超时，强制继续`);
                resolve(); // 超时后也继续，避免卡住
            } else {
                setTimeout(check, interval);
            }
        };
        
        check();
    });
}

    /**
     * 添加SKU编号参数行
     */
    addSkuParamRow() {
        const container = document.getElementById('skuParamsContainer');
        if (!container) return;

        const newRow = document.createElement('div');
        newRow.className = 'param-row';
        newRow.style = 'display: flex; gap: 8px; margin-bottom: 8px; align-items: center;';
        newRow.innerHTML = `
            <input type="text" class="sku-param-name form-input" placeholder="参数名称（如阻值）" style="flex: 1;">
            <span style="color: #666;">：</span>
            <input type="text" class="sku-param-value form-input" placeholder="参数值（如10K）" style="flex: 1;">
            <button type="button" class="btn btn-sm btn-secondary param-remove" onclick="skuManager.removeSkuParamRow(this)">
                <i class="fas fa-minus"></i>
            </button>
        `;

        container.appendChild(newRow);
        this.updateSkuParamRemoveButtons();
    }

    /**
     * 删除SKU编号参数行
     */
    removeSkuParamRow(btn) {
        const row = btn.closest('.param-row');
        if (row) row.remove();
        this.updateSkuParamRemoveButtons();
    }

    /**
     * 更新SKU参数删除按钮显示状态
     */
    updateSkuParamRemoveButtons() {
        const container = document.getElementById('skuParamsContainer');
        if (!container) return;
        const rows = container.querySelectorAll('.param-row');
        rows.forEach(row => {
            const removeBtn = row.querySelector('.param-remove');
            if (removeBtn) removeBtn.style.display = rows.length > 1 ? 'inline-block' : 'none';
        });
    }

    /**
     * 添加附加参数行
     */
    addExtraParamRow() {
        const container = document.getElementById('extraParamsContainer');
        if (!container) return;

        const newRow = document.createElement('div');
        newRow.className = 'param-row';
        newRow.style = 'display: flex; gap: 8px; margin-bottom: 8px; align-items: center;';
        newRow.innerHTML = `
            <input type="text" class="extra-param-name form-input" placeholder="参数名称" style="flex: 1;">
            <span style="color: #666;">：</span>
            <input type="text" class="extra-param-value form-input" placeholder="参数值" style="flex: 1;">
            <button type="button" class="btn btn-sm btn-secondary param-remove" onclick="skuManager.removeExtraParamRow(this)">
                <i class="fas fa-minus"></i>
            </button>
        `;

        container.appendChild(newRow);
        this.updateExtraParamRemoveButtons();
    }

    /**
     * 删除附加参数行
     */
    removeExtraParamRow(btn) {
        const row = btn.closest('.param-row');
        if (row) row.remove();
        this.updateExtraParamRemoveButtons();
    }

    /**
     * 更新附加参数删除按钮显示状态
     */
    updateExtraParamRemoveButtons() {
        const container = document.getElementById('extraParamsContainer');
        if (!container) return;
        const rows = container.querySelectorAll('.param-row');
        rows.forEach(row => {
            const removeBtn = row.querySelector('.param-remove');
            if (removeBtn) removeBtn.style.display = rows.length > 1 ? 'inline-block' : 'none';
        });
    }

    /**
     * 加载SKU列表
     */
    async loadSkus(page = 1, pageSize = this.pageSize, forceReload = false) {
    try {
        this.showLoading(true);

        if (forceReload || this.allSkus.length === 0) {
            const res = await apiClient.getSkuList({ page: 1, page_size: 9999 });
            this.allSkus = res.items || [];
            this.totalItems = res.total || this.allSkus.length;
        }

        if (forceReload || !this.filteredSkus.length) {
            this.filteredSkus = [...this.allSkus];
        }

        this.totalPages = Math.ceil(this.totalItems / pageSize);
        this.currentPage = Math.min(page, this.totalPages);
        this.pageSize = pageSize;

        // ✅ 先根据当前分页生成 skus 数组（但此时还没有图片）
        this.renderPage();   // 这个方法内部会调用 renderSkus()

        // ✅ 加载当前页 skus 的主图
        await this.loadPrimaryImages();

        // ✅ 图片加载完成后，重新渲染表格（现在 skus 中每个对象都有 primary_image_url）
        this.renderSkus();

        this.updateStats();
        this.showLoading(false);
        this.showEmptyState(this.filteredSkus.length === 0);
    } catch (error) {
        this.showLoading(false);
        this.showToast(`加载SKU失败: ${error.message}`, 'error');
    }
}

    /**
     * 批量加载SKU的主图信息
     */
    async loadPrimaryImages() {
    const imagePromises = this.skus.map(async (sku) => {
        try {
            const result = await apiClient.getEntityImages('sku', sku.id, true);
            if (result.items && result.items.length > 0) {
                sku.primary_image_url = result.items[0].thumbnail_url || result.items[0].url;
            }
        } catch (error) {
            console.warn(`加载SKU ${sku.id} 主图失败:`, error);
        }
    });
    await Promise.all(imagePromises);
}

 renderSkus() {
    const tbody = document.getElementById('skuTableBody');
    if (!tbody) return;

    console.log('开始渲染SKU表格，共', this.skus.length, '个SKU');
    
    if (this.filteredSkus.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="12" class="text-center" style="padding: 2rem; color: var(--text-muted);">
                    <i class="fas fa-search"></i> 没有找到匹配的SKU
                </td>
            </tr>
        `;
        return;
    }

    const lockStatusMap = {
        0: '未锁定',
        1: '锁定1级（禁止删除）',
        2: '锁定2级（禁止更改删除）'
    };

    tbody.innerHTML = this.skus.map((sku, index) => {
        const zoneInfo = this.zoneMap[sku.warehouse_zone] || this.zoneMap[0];
        
        // ✅ 修复：显示更新时间（优先显示 updated_at，不存在则显示 created_at）
        const displayTime = sku.last_move_date || sku.updated_at || sku.created_at;
        
        return `
            <tr data-sku-id="${sku.id}">
                <td>${sku.id}</td>
                <td><span class="sku-code">${this.escapeHtml(sku.sku_code)}</span></td>
                <td>${this.renderThumbnail(sku)}</td>
                <td>${this.escapeHtml(sku.name)}</td>
                <td>${this.escapeHtml(sku.vendor)}</td>
                <td>¥${this.trimTrailingZeros(sku.unit_price)}</td>
                <td>${this.getCategoryName(sku.category_id)}</td>
                <td>
                    <span class="zone-badge ${zoneInfo.className}" data-zone-value="${sku.warehouse_zone}">
                        ${zoneInfo.name}
                    </span>
                </td>
                <td>${sku.lock_status !== undefined ? lockStatusMap[sku.lock_status] : lockStatusMap[0]}</td>
                <!-- ✅ 修复：使用统一的时间字段 -->
                <td>${this.formatDateTime(displayTime)}</td>
                <td>
                    <div class="action-buttons">
                        ${this.renderActionButtons(sku)}
                    </div>
                </td>
            </tr>
        `;
    }).join('');
    
    console.log('SKU表格渲染完成');
}

// 抽离缩略图渲染逻辑
renderThumbnail(sku) {
    if (!sku.primary_image_url) {
        return '<div class="sku-thumbnail-container"><i class="fas fa-image sku-no-image"></i></div>';
    }
    return `
        <div class="sku-thumbnail-container">
            <img src="${sku.primary_image_url}" 
                 alt="${this.escapeHtml(sku.name)}" 
                 class="sku-thumbnail"
                 onclick="window.skuManager.viewSkuImage(${sku.id})"
                 onerror="this.parentElement.innerHTML='<i class=\\'fas fa-image sku-no-image\\'></i>'" />
        </div>
    `;
}

// 抽离操作按钮渲染逻辑
renderActionButtons(sku) {
    const showEditBtn = sku.lock_status !== 2;
    const showDeleteBtn = sku.lock_status < 1;
    
    return `
        <button class="action-btn btn-view" onclick="window.skuManager.showDetailModal(${sku.id})" title="查看详情">
            <i class="fas fa-eye"></i>
        </button>
        
        ${showEditBtn ? `
            <button class="action-btn btn-edit" onclick="window.skuManager.showEditModal(${sku.id})" title="编辑">
                <i class="fas fa-edit"></i>
            </button>
        ` : ''}
        
        ${showDeleteBtn ? `
            <button class="action-btn btn-delete" onclick="window.skuManager.showDeleteModal(${sku.id})" title="删除">
                <i class="fas fa-trash"></i>
            </button>
        ` : ''}
        
        <button class="action-btn btn-lock" onclick="window.skuManager.showSkuLockModal(${sku.id})" title="设置锁定状态">
            <i class="fas fa-lock"></i>
        </button>
        
        <button class="action-btn btn-warehouse" onclick="window.skuManager.showSkuZoneModal(${sku.id})" title="设置仓库区域">
            <i class="fas fa-warehouse"></i>
        </button>
    `;
}
    /**
     * 应用筛选器
     */
    applyFilters() {
        const categoryId = document.getElementById('filterSelectedCategoryId')?.value || '';
        const keyword = document.getElementById('searchInput')?.value.toLowerCase().trim() || '';
        const zone = document.getElementById('zoneFilter')?.value || '';

        // 构建分类ID到名称的映射
        const categoryMap = {};
        if (this.categories && this.categories.length) {
            this.categories.forEach(cat => {
                categoryMap[cat.id] = cat.name;
            });
        }

        this.filteredSkus = this.allSkus.filter(sku => {
            // 仓库区域筛选
            if (zone !== '') {
                const skuZone = sku.warehouse_zone !== undefined && sku.warehouse_zone !== null 
                    ? String(sku.warehouse_zone) 
                    : '0';
                if (skuZone !== zone) {
                    return false;
                }
            }

            // 分类筛选
            if (categoryId && sku.category_id) {
                const allMatchedCategoryIds = this.getAllChildCategoryIds(categoryId);
                if (!allMatchedCategoryIds.includes(sku.category_id.toString())) {
                    return false;
                }
            }

            // 关键字筛选
            if (keyword) {
                const categoryName = categoryMap[sku.category_id] || '';
                const matchFields = [
                    sku.name.toLowerCase(),
                    (sku.spec || '').toLowerCase(),
                    sku.sku_code.toLowerCase(),
                    sku.vendor.toLowerCase(),
                    categoryName.toLowerCase()
                ];
                if (!matchFields.some(field => field.includes(keyword))) {
                    return false;
                }
            }

            return true;
        });

        this.totalItems = this.filteredSkus.length;
        this.totalPages = Math.ceil(this.totalItems / this.pageSize);
        this.currentPage = 1;
        this.renderPage();
        this.updateStats();
    }

    /**
     * 获取分类的所有子分类ID
     */
    getAllChildCategoryIds(categoryId) {
        const result = [categoryId];
        
        const findChildren = (parentId) => {
            const children = this.categories.filter(cat => {
                return cat.parent_id && cat.parent_id.toString() === parentId;
            });
            
            children.forEach(child => {
                result.push(child.id.toString());
                findChildren(child.id.toString());
            });
        };
        
        findChildren(categoryId);
        return result;
    }

    updateStats() {
        const total = this.allSkus.length;
        const displayed = this.filteredSkus.length;

        const totalCount = document.getElementById('totalCount');
        const displayCount = document.getElementById('displayCount');
        
        if (totalCount) totalCount.textContent = total;
        if (displayCount) displayCount.textContent = displayed;
    }

    /**
     * 显示新增模态框
     */
    showAddModal() {
        this.currentEditId = null;
        const modalTitle = document.getElementById('skuModalTitle');
        const submitBtn = document.getElementById('skuSubmitBtn');
        
        if (modalTitle) modalTitle.innerHTML = '<i class="fas fa-plus"></i> 新增SKU';
        if (submitBtn) submitBtn.innerHTML = '<i class="fas fa-save"></i> 保存';
        
        const form = document.getElementById('skuForm');
        if (form) form.reset();
        
        const skuId = document.getElementById('skuId');
        if (skuId) skuId.value = '';
        
        this.resetCategorySelection();
        
        // 重置SKU编号参数容器
        const skuParamRows = document.querySelectorAll('#skuParamsContainer .param-row');
        skuParamRows.forEach((row, index) => {
            if (index > 0) row.remove();
            else {
                row.querySelector('.sku-param-name').value = '';
                row.querySelector('.sku-param-value').value = '';
            }
        });
        this.updateSkuParamRemoveButtons();
        
        // 重置附加参数容器
        const extraParamRows = document.querySelectorAll('#extraParamsContainer .param-row');
        extraParamRows.forEach((row, index) => {
            if (index > 0) row.remove();
            else {
                row.querySelector('.extra-param-name').value = '';
                row.querySelector('.extra-param-value').value = '';
            }
        });
        this.updateExtraParamRemoveButtons();
        
        this.initImageUploadComponent(null);

        // 重置赠品复选框
        const giftCheckbox = document.getElementById('skuIsGift');
        if (giftCheckbox) {
            giftCheckbox.checked = false;
            giftCheckbox.dispatchEvent(new Event('change'));
        }
        
        const modal = document.getElementById('skuModal');
        if (modal) {
            modal.classList.add('show');
            document.body.style.overflow = 'hidden';
        }
    }

    /**
     * 处理赠品复选框变化
     */
    handleGiftChange() {
        const isGiftCheckbox = document.getElementById('skuIsGift');
        const unitPriceInput = document.getElementById('skuUnitPrice');
        const nameInput = document.getElementById('skuName');

        if (isGiftCheckbox.checked) {
            if (unitPriceInput.value && parseFloat(unitPriceInput.value) > 0) {
                unitPriceInput.dataset.originalPrice = unitPriceInput.value;
            }
            unitPriceInput.value = '0';
            unitPriceInput.disabled = true;

            if (!nameInput.value.includes('（赠品）') && !nameInput.value.includes('(赠品)')) {
                nameInput.value = nameInput.value + '（赠品）';
            }
        } else {
            if (unitPriceInput.dataset.originalPrice) {
                unitPriceInput.value = unitPriceInput.dataset.originalPrice;
                delete unitPriceInput.dataset.originalPrice;
            }
            unitPriceInput.disabled = false;

            // 保持名称中的赠品标记，始终显示
        }
    }

    /**
     * 显示编辑模态框
     */
    async showEditModal(id) {
        try {
            // 先检查SKU是否被采购单或入库记录使用
            const usageCheck = await apiClient.checkSkuUsage(id);
            
            if (usageCheck.is_used) {
                this.showToast(`该SKU已有${usageCheck.purchase_count}条采购单和${usageCheck.inventory_count}条入库记录，无法修改参数`, 'error');
                return;
            }
            
            this.currentEditId = id;
            const sku = await apiClient.getSkuById(id);
            
            const modalTitle = document.getElementById('skuModalTitle');
            const submitBtn = document.getElementById('skuSubmitBtn');
            if (modalTitle) modalTitle.innerHTML = '<i class="fas fa-edit"></i> 编辑SKU';
            if (submitBtn) submitBtn.innerHTML = '<i class="fas fa-save"></i> 更新';
            
            const form = document.getElementById('skuForm');
            if (form) {
                document.getElementById('skuId').value = sku.id;

                // 处理赠品状态
                const giftCheckbox = document.getElementById('skuIsGift');
                const nameInput = document.getElementById('skuName');
                const unitPriceInput = document.getElementById('skuUnitPrice');

                let skuName = this.escapeHtml(sku.name);
                const isGift = skuName.includes('（赠品）') || skuName.includes('(赠品)') || sku.unit_price === 0;

                if (giftCheckbox) {
                    giftCheckbox.checked = isGift;
                }

                // 保持名称中的赠品标记，始终显示
                nameInput.value = skuName;

                document.getElementById('skuVendor').value = this.escapeHtml(sku.vendor);

                if (isGift) {
                    unitPriceInput.value = '0';
                    unitPriceInput.disabled = true;
                } else {
                    unitPriceInput.value = this.trimTrailingZeros(sku.unit_price);
                    unitPriceInput.disabled = false;
                }

                document.getElementById('skuSpec').value = this.escapeHtml(sku.spec || '');
                
                if (sku.category_id) {
                    if (!this.categories || this.categories.length === 0) {
                        console.warn('分类数据未加载，先加载分类');
                        await this.loadAllCategories();
                    }
                    await this.setCategorySelection(sku.category_id);
                } else {
                    this.resetCategorySelection();
                }
                
                document.getElementById('skuVendorItemCode').value = this.escapeHtml(sku.vendor_item_code || '');
                document.getElementById('skuNotes').value = this.escapeHtml(sku.notes || '');
                
                document.getElementById('skuPurchaseChannels').value =
                sku.purchase_channels ? sku.purchase_channels.join('\n') : '';

                // 加载SKU编号参数（参与SKU编号生成）
                const skuParamsContainer = document.getElementById('skuParamsContainer');
                if (skuParamsContainer) {
                    const existingSkuRows = skuParamsContainer.querySelectorAll('.param-row');
                    existingSkuRows.forEach((row, index) => {
                        if (index > 0) row.remove();
                    });

                    const firstSkuRow = existingSkuRows[0];
                    const firstSkuRowName = firstSkuRow.querySelector('.sku-param-name');
                    const firstSkuRowValue = firstSkuRow.querySelector('.sku-param-value');
                    firstSkuRowName.value = '';
                    firstSkuRowValue.value = '';

                    if (sku.sku_params && Object.keys(sku.sku_params).length > 0) {
                        const paramEntries = Object.entries(sku.sku_params);
                        paramEntries.forEach(([name, value], index) => {
                            if (index === 0) {
                                firstSkuRowName.value = this.escapeHtml(name);
                                firstSkuRowValue.value = this.escapeHtml(value);
                            } else {
                                this.addSkuParamRow();
                                const newRows = skuParamsContainer.querySelectorAll('.param-row');
                                const targetRow = newRows[newRows.length - 1];
                                targetRow.querySelector('.sku-param-name').value = this.escapeHtml(name);
                                targetRow.querySelector('.sku-param-value').value = this.escapeHtml(value);
                            }
                        });
                    }

                    this.updateSkuParamRemoveButtons();
                }

                // 加载附加参数（不参与SKU编号）
                const extraParamsContainer = document.getElementById('extraParamsContainer');
                if (extraParamsContainer) {
                    const existingExtraRows = extraParamsContainer.querySelectorAll('.param-row');
                    existingExtraRows.forEach((row, index) => {
                        if (index > 0) row.remove();
                    });

                    const firstExtraRow = existingExtraRows[0];
                    const firstExtraRowName = firstExtraRow.querySelector('.extra-param-name');
                    const firstExtraRowValue = firstExtraRow.querySelector('.extra-param-value');
                    firstExtraRowName.value = '';
                    firstExtraRowValue.value = '';

                    if (sku.params && Object.keys(sku.params).length > 0) {
                        const paramEntries = Object.entries(sku.params);
                        paramEntries.forEach(([name, value], index) => {
                            if (index === 0) {
                                firstExtraRowName.value = this.escapeHtml(name);
                                firstExtraRowValue.value = this.escapeHtml(value);
                            } else {
                                this.addExtraParamRow();
                                const newRows = extraParamsContainer.querySelectorAll('.param-row');
                                const targetRow = newRows[newRows.length - 1];
                                targetRow.querySelector('.extra-param-name').value = this.escapeHtml(name);
                                targetRow.querySelector('.extra-param-value').value = this.escapeHtml(value);
                            }
                        });
                    }

                    this.updateExtraParamRemoveButtons();
                }
            }
            
            this.initImageUploadComponent(sku.id);
            
            const modal = document.getElementById('skuModal');
            if (modal) {
                modal.classList.add('show');
                document.body.style.overflow = 'hidden';
            }
        } catch (error) {
            this.showToast(`获取SKU详情失败: ${error.message}`, 'error');
        }
    }

 /**
 * 处理表单提交（完整修复版）
 */
async handleFormSubmit(e) {
    e.preventDefault();
    
    // 调试：打印所有分类选择器的值
    const level1Val = document.getElementById('category-level1')?.value || '';
    const level2Val = document.getElementById('category-level2')?.value || '';
    const level3Val = document.getElementById('category-level3')?.value || '';
    const hiddenVal = document.getElementById('selectedCategoryId')?.value || '';
    console.log(`[DEBUG] 提交时分类选择器值 - L1: ${level1Val}, L2: ${level2Val}, L3: ${level3Val}, hidden: ${hiddenVal}`);
    
    // ✅ 关键：构建 formData 对象（这部分缺失了）
    const isGift = document.getElementById('skuIsGift')?.checked || false;
    const nameInput = document.getElementById('skuName');
    let skuName = nameInput.value.trim();

    // 保持名称中的（赠品）标记，始终显示
    if (isGift && !skuName.includes('（赠品）') && !skuName.includes('(赠品)')) {
        skuName = skuName + '（赠品）';
    }

    const formData = {
        name: skuName,
        vendor: document.getElementById('skuVendor').value.trim(),
        unit_price: isGift ? 0 : parseFloat(document.getElementById('skuUnitPrice').value.trim()),
        spec: document.getElementById('skuSpec').value.trim() || undefined,
        category_id: document.getElementById('selectedCategoryId').value || undefined,
        vendor_item_code: document.getElementById('skuVendorItemCode').value.trim() || undefined,
        notes: document.getElementById('skuNotes').value.trim() || undefined,
        is_gift: isGift
    };
    
    console.log(`[DEBUG] 提交formData.category_id: ${formData.category_id}`);

    // 购买渠道处理
    const channelsText = document.getElementById('skuPurchaseChannels').value.trim();
    if (channelsText) {
        formData.purchase_channels = channelsText
            .split(/\n|\r\n/)
            .map(l => l.trim())
            .filter(Boolean);
    }

    // SKU编号参数处理（参与SKU编号生成）
    const skuParamRows = document.querySelectorAll('#skuParamsContainer .param-row');
    const skuParams = {};
    let hasEmptySkuParam = false;

    skuParamRows.forEach(row => {
        const nameInput = row.querySelector('.sku-param-name');
        const valueInput = row.querySelector('.sku-param-value');
        const name = nameInput.value.trim();
        const value = valueInput.value.trim();

        if ((name && !value) || (!name && value)) {
            hasEmptySkuParam = true;
            if (name && !value) valueInput.style.borderColor = '#dc3545';
            if (!name && value) nameInput.style.borderColor = '#dc3545';
        } else {
            nameInput.style.borderColor = '';
            valueInput.style.borderColor = '';
            if (name && value) skuParams[name] = value;
        }
    });

    // 附加参数处理（不参与SKU编号）
    const extraParamRows = document.querySelectorAll('#extraParamsContainer .param-row');
    const extraParams = {};
    let hasEmptyExtraParam = false;

    extraParamRows.forEach(row => {
        const nameInput = row.querySelector('.extra-param-name');
        const valueInput = row.querySelector('.extra-param-value');
        const name = nameInput.value.trim();
        const value = valueInput.value.trim();

        if ((name && !value) || (!name && value)) {
            hasEmptyExtraParam = true;
            if (name && !value) valueInput.style.borderColor = '#dc3545';
            if (!name && value) nameInput.style.borderColor = '#dc3545';
        } else {
            nameInput.style.borderColor = '';
            valueInput.style.borderColor = '';
            if (name && value) extraParams[name] = value;
        }
    });

    if (hasEmptySkuParam || hasEmptyExtraParam) {
        this.showToast('所有参数需完整填写名称和值，不可只填一项', 'warning');
        return;
    }

    // 附加参数（不参与SKU编号）
    if (Object.keys(extraParams).length > 0) {
        formData.params = extraParams;
    }
    // SKU编号参数（参与SKU编号生成）
    if (Object.keys(skuParams).length > 0) {
        formData.sku_params = skuParams;
    }

    // 基础验证
    if (!formData.name) {
        this.showToast('物品名称为必填项', 'warning');
        return;
    }
    if (!formData.vendor) {
        this.showToast('厂商名称为必填项', 'warning');
        return;
    }
    // 赠品允许单价为0，非赠品必须大于0
    if (!formData.is_gift && (isNaN(formData.unit_price) || formData.unit_price <= 0.000000000000001)) {
        this.showToast('单价必须为大于0的数字', 'warning');
        return;
    }

    try {
        if (this.currentEditId) {
            // 编辑模式
            const result = await apiClient.updateSku(this.currentEditId, formData);
            
            if (result.sku_code) {
                this.showToast(`SKU更新成功，新编号: ${result.sku_code}`, 'success');
            } else {
                this.showToast('SKU更新成功', 'success');
            }
            
            if (this.imageUploadComponent && this.imageUploadComponent.getUploadQueue().length > 0) {
                try {
                    await this.imageUploadComponent.uploadQueuedFiles(this.currentEditId);
                } catch (uploadError) {
                    console.error('图片上传失败:', uploadError);
                    this.showToast('SKU更新成功，但新图片上传失败', 'warning');
                }
            }
            
            // 先刷新列表再关闭弹窗
            await this.loadSkus(1, this.pageSize, true);
            this.closeModal();
        } else {
            // ✅ 新增模式
            const result = await apiClient.createSku(formData);
            this.showToast('SKU创建成功', 'success');
            
            if (this.imageUploadComponent && this.imageUploadComponent.getUploadQueue().length > 0) {
                try {
                    await this.imageUploadComponent.uploadQueuedFiles(result.id);
                } catch (uploadError) {
                    console.error('图片上传失败:', uploadError);
                    this.showToast('SKU创建成功，但图片上传失败', 'warning');
                }
            }
            
            // ✅ 使用后端返回的完整数据
            const newSku = {
                id: result.id,
                sku_code: result.sku_code,
                name: formData.name,
                vendor: formData.vendor,
                unit_price: formData.unit_price,
                spec: formData.spec,
                category_id: formData.category_id,
                vendor_item_code: formData.vendor_item_code,
                notes: formData.notes,
                purchase_channels: formData.purchase_channels || [],
                params: formData.params || {},
                lock_status: 0,
                warehouse_zone: 0,
                quarantine_reason: null,
                // ✅ 修复时间显示：优先使用后端返回的时间
                updated_at: result.updated_at || this.formatDateTimeForStorage(new Date()),
                created_at: result.created_at || this.formatDateTimeForStorage(new Date())
            };
            
            // ✅ 添加到本地缓存
            this.allSkus.unshift(newSku);
            this.filteredSkus.unshift(newSku);
            
            // ✅ 重新渲染
            this.totalItems = this.filteredSkus.length;
            this.totalPages = Math.ceil(this.totalItems / this.pageSize);
            this.currentPage = 1;
            
            this.renderPage();
            this.updateStats();
        }
        
        this.closeModal();
    } catch (error) {
        this.showToast(`操作失败: ${error.message}`, 'error');
    }
}

// ✅ 添加辅助方法：生成标准时间格式
formatDateTimeForStorage(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    
    return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
}
    /**
     * 显示详情模态框
     */
    async showDetailModal(id) {
        try {
            const sku = await apiClient.getSkuById(id);

            const container = document.getElementById('skuDetailContainer');
            if (!container) return;

            const lockStatusDesc = {
                0: '未锁定',
                1: '锁定1级（禁止删除）',
                2: '锁定2级（禁止更改删除）'
            };
            const currentLockStatus = sku.lock_status !== undefined ? lockStatusDesc[sku.lock_status] : lockStatusDesc[0];

            const zoneInfo = this.zoneMap[sku.warehouse_zone] || this.zoneMap[0];
            const quarantineReason = sku.quarantine_reason ? 
                `<div class="detail-item full-width"><strong>隔离原因</strong>: ${this.escapeHtml(sku.quarantine_reason)}</div>` : '';

            let imagesHtml = '<div class="sku-detail-no-images">暂无图片</div>';
            try {
                const imageResult = await apiClient.getEntityImages('sku', id);
                if (imageResult.items && imageResult.items.length > 0) {
                    const hasMultiple = imageResult.items.length > 1;
                    imagesHtml = `
                        <div class="sku-detail-images">
                            <div class="sku-detail-image-main" id="detail-main-image">
                                <img src="${imageResult.items[0].url}" alt="${this.escapeHtml(sku.name)}" />
                                ${hasMultiple ? `
                                    <button class="sku-detail-nav prev" onclick="skuManager.prevDetailImage()" id="detail-prev-btn">
                                        <i class="fas fa-chevron-left"></i>
                                    </button>
                                    <button class="sku-detail-nav next" onclick="skuManager.nextDetailImage()" id="detail-next-btn">
                                        <i class="fas fa-chevron-right"></i>
                                    </button>
                                ` : ''}
                            </div>
                            ${hasMultiple ? `
                                <div class="sku-detail-indicators">
                                    ${imageResult.items.map((img, index) => `
                                        <button class="sku-detail-indicator ${index === 0 ? 'active' : ''}" 
                                                onclick="skuManager.switchDetailImage(${id}, ${index})"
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

            container.innerHTML = `
            <div class="detail-item full-width">
                <strong>商品图片</strong>:
                ${imagesHtml}
            </div>

            <div class="detail-grid">
                <div class="detail-item"><strong>SKU编号</strong>: ${this.escapeHtml(sku.sku_code)}</div>
                <div class="detail-item"><strong>物品名称</strong>: ${this.escapeHtml(sku.name)}</div>
                <div class="detail-item"><strong>厂商</strong>: ${this.escapeHtml(sku.vendor)}</div>
                <div class="detail-item"><strong>单价</strong>: ¥${this.trimTrailingZeros(sku.unit_price)}</div>
                <div class="detail-item"><strong>规格</strong>: ${this.escapeHtml(sku.spec || '-')}</div>
                <div class="detail-item"><strong>分类</strong>: ${this.getCategoryName(sku.category_id)}</div>
                <div class="detail-item">
                    <strong>仓库区域</strong>: 
                    <span class="zone-badge ${zoneInfo.className}">
                        ${zoneInfo.name}
                    </span>
                </div>
                <div class="detail-item"><strong>锁定状态</strong>: ${currentLockStatus}</div>
                <div class="detail-item"><strong>厂商物品码</strong>: ${this.escapeHtml(sku.vendor_item_code || '-')}</div>
                <div class="detail-item"><strong>最后更新</strong>: ${this.formatDateTime(sku.updated_at)}</div>
            </div>
            
            ${quarantineReason}
            
            <div class="detail-item full-width"><strong>购买渠道</strong>:
            ${sku.purchase_channels?.length ? `<ul class="channel-list">${sku.purchase_channels.map(ch => `<li>${this.escapeHtml(ch)}</li>`).join('')}</ul>` : '-'}
            </div>

            <div class="detail-item full-width"><strong>SKU参数（参与编号）</strong>:
            ${sku.sku_params && Object.keys(sku.sku_params).length > 0 ? 
                `<pre class="params-pre">${JSON.stringify(sku.sku_params, null, 2)}</pre>` : '-'}
            </div>
            <div class="detail-item full-width"><strong>附加参数</strong>:
            ${sku.params && Object.keys(sku.params).length > 0 ? 
                `<pre class="params-pre">${JSON.stringify(sku.params, null, 2)}</pre>` : '-'}
            </div>

            <div class="detail-item full-width"><strong>备注</strong>: ${this.escapeHtml(sku.notes || '-')}</div>
            `;

            const modal = document.getElementById('skuDetailModal');
            if (modal) {
                modal.classList.add('show');
                document.body.style.overflow = 'hidden';
            }
        } catch (error) {
            this.showToast(`获取详情失败: ${error.message}`, 'error');
        }
    }

    /**
     * 切换详情页图片
     */
    switchDetailImage(skuId, index) {
        if (!this.currentDetailImages || !this.currentDetailImages[index]) return;

        this.currentDetailImageIndex = index;

        const mainImage = document.querySelector('#detail-main-image img');
        if (mainImage) {
            mainImage.src = this.currentDetailImages[index].url;
        }

        const indicators = document.querySelectorAll('.sku-detail-indicator');
        indicators.forEach((indicator, i) => {
            if (i === index) {
                indicator.classList.add('active');
            } else {
                indicator.classList.remove('active');
            }
        });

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

    showDeleteModal(id) {
        const sku = this.skus.find(item => item.id === id);
        if (!sku) return;
        
        this.currentDeleteId = id;
        const deleteItemName = document.getElementById('deleteItemName');
        if (deleteItemName) {
            deleteItemName.textContent = `${this.escapeHtml(sku.name)}（${this.escapeHtml(sku.sku_code)}）`;
        }
        
        const deleteModal = document.getElementById('deleteModal');
        if (deleteModal) {
            deleteModal.classList.add('show');
            document.body.style.overflow = 'hidden';
        }
    }

 async confirmDelete() {
    if (!this.currentDeleteId) {
        console.warn('❌ currentDeleteId 为空');
        return;
    }
    
    const skuId = String(this.currentDeleteId); // 统一转为字符串
    console.log('=== 删除操作开始 ===', { skuId });
    
    try {
        // 1. 后端删除
        console.log('1. 调用后端删除 API...');
        await apiClient.deleteSku(skuId);
        console.log('✅ 后端删除成功');
        
        this.showToast('SKU删除成功', 'success');
        this.closeDeleteModal();
        
        // 2. 删除前状态
        console.log('2. 删除前本地数据:', {
            allSkus: this.allSkus.map(s => s.id),
            filteredSkus: this.filteredSkus.map(s => s.id),
            currentPage: this.currentPage,
            totalPages: this.totalPages
        });
        
        // 3. 从本地数组移除（强制类型转换比较）
        console.log('3. 开始移除本地数据...');
        
        // 移除 allSkus
        const allIndex = this.allSkus.findIndex(sku => String(sku.id) === skuId);
        console.log(`   allSkus 查找结果: 索引=${allIndex}`);
        if (allIndex !== -1) {
            const removed = this.allSkus.splice(allIndex, 1);
            console.log('   ✅ 从 allSkus 移除:', removed[0].id, removed[0].name);
        } else {
            console.warn('   ❌ 在 allSkus 中未找到匹配记录');
        }
        
        // 移除 filteredSkus
        const filteredIndex = this.filteredSkus.findIndex(sku => String(sku.id) === skuId);
        console.log(`   filteredSkus 查找结果: 索引=${filteredIndex}`);
        if (filteredIndex !== -1) {
            const removed = this.filteredSkus.splice(filteredIndex, 1);
            console.log('   ✅ 从 filteredSkus 移除:', removed[0].id, removed[0].name);
        } else {
            console.warn('   ❌ 在 filteredSkus 中未找到匹配记录');
        }
        
        // 4. 重新计算分页
        console.log('4. 重新计算分页参数...');
        this.totalItems = this.filteredSkus.length;
        this.totalPages = Math.ceil(this.totalItems / this.pageSize);
        console.log('   新分页:', { totalItems: this.totalItems, totalPages: this.totalPages });
        
        // 调整当前页码（防止超出范围）
        const oldPage = this.currentPage;
        this.currentPage = Math.min(this.currentPage, this.totalPages || 1);
        if (oldPage !== this.currentPage) {
            console.log(`   页码调整: ${oldPage} -> ${this.currentPage}`);
        }
        
        // 5. 强制重新渲染
        console.log('5. 调用 renderPage()...');
        this.renderPage();
        
        // 6. 验证渲染结果
        setTimeout(() => {
            const tbody = document.getElementById('skuTableBody');
            const remainingRows = tbody.querySelectorAll('tr[data-sku-id]');
            console.log('6. DOM渲染验证:', {
                界面显示行数: remainingRows.length,
                当前页应有数据数: this.skus.length,
                第一行ID: remainingRows[0]?.dataset.skuId
            });
        }, 100);
        
        this.updateStats();
        console.log('=== 删除操作完成 ===');
        
    } catch (error) {
        console.error('❌ 删除失败:', error);
        this.showToast(`删除失败: ${error.message}`, 'error');
    }
}
   /**
 * 更新SKU锁定状态（修复版 - 立即刷新）
 */
async updateSkuLockStatus(skuId, lockStatus, reason = '') {
    try {
        this.showLoading(true);
        
        // 1. 调用后端API
        const response = await apiClient.updateSkuLock(skuId, { lock_status: lockStatus, reason });
        
        if (response && response.hasOwnProperty('lock_status')) {
            // 2. ✅ 更新本地数据数组（关键）
            const targetId = String(skuId); // 统一转为字符串比较
            
            // 更新 allSkus
            const allIndex = this.allSkus.findIndex(sku => String(sku.id) === targetId);
            if (allIndex !== -1) {
                this.allSkus[allIndex] = {
                    ...this.allSkus[allIndex],
                    lock_status: response.lock_status
                };
                console.log(`✅ 更新 allSkus[${allIndex}] lock_status -> ${response.lock_status}`);
            }
            
            // 更新 filteredSkus
            const filteredIndex = this.filteredSkus.findIndex(sku => String(sku.id) === targetId);
            if (filteredIndex !== -1) {
                this.filteredSkus[filteredIndex] = {
                    ...this.filteredSkus[filteredIndex],
                    lock_status: response.lock_status
                };
                console.log(`✅ 更新 filteredSkus[${filteredIndex}] lock_status -> ${response.lock_status}`);
            }
            
            // 3. ✅ 重新渲染当前页（立即生效）
            this.renderPage();
            this.showToast('锁定状态更新成功', 'success');
            
            // 4. ✅ 延迟验证DOM更新
            setTimeout(() => {
                const statusCell = document.querySelector(`tr[data-sku-id="${skuId}"] td:nth-child(9)`);
                if (statusCell) {
                    const expectedText = ['未锁定', '锁定1级（禁止删除）', '锁定2级（禁止更改删除）'][response.lock_status];
                    if (statusCell.textContent.includes(expectedText)) {
                        console.log('✅ DOM状态验证成功');
                    } else {
                        console.warn('⚠️ DOM更新滞后，强制刷新');
                        this.renderPage();
                    }
                }
            }, 100);
        } else {
            throw new Error('API响应不完整');
        }
        
        this.showLoading(false);
        return response;
    } catch (error) {
        this.showLoading(false);
        const errorMsg = error.response?.data?.message || `锁定状态更新失败: ${error.message}`;
        this.showToast(errorMsg, 'error');
        throw error;
    }
}

    showLoading(show) {
        const spinner = document.getElementById('loadingSpinner');
        const table = document.getElementById('skuTable');
        if (show) {
            if (spinner) spinner.style.display = 'flex';
            if (table) table.style.opacity = '0.5';
        } else {
            if (spinner) spinner.style.display = 'none';
            if (table) table.style.opacity = '1';
        }
    }

    showEmptyState(show) {
        const empty = document.getElementById('emptyState');
        const table = document.getElementById('skuTable');
        if (show) {
            if (empty) empty.style.display = 'flex';
            if (table) table.style.display = 'none';
        } else {
            if (empty) empty.style.display = 'none';
            if (table) table.style.display = 'table';
        }
    }

    closeModal() {
        const modal = document.getElementById('skuModal');
        if (modal) {
            modal.classList.remove('show');
            document.body.style.overflow = '';
        }
        this.currentEditId = null;
    }

    closeDeleteModal() {
        const modal = document.getElementById('deleteModal');
        if (modal) {
            modal.classList.remove('show');
            document.body.style.overflow = '';
        }
        this.currentDeleteId = null;
    }

    closeDetailModal() {
        const modal = document.getElementById('skuDetailModal');
        if (modal) {
            modal.classList.remove('show');
            document.body.style.overflow = '';
        }
    }

    showToast(message, type = 'info') {
        const toast = document.getElementById('toast');
        if (!toast) return;

        const icon = toast.querySelector('.toast-icon');
        const text = toast.querySelector('.toast-message');
        const iconMap = {
            success: 'fas fa-check-circle',
            error: 'fas fa-exclamation-circle',
            warning: 'fas fa-exclamation-triangle',
            info: 'fas fa-info-circle'
        };
        
        if (icon) icon.className = `toast-icon ${iconMap[type]}`;
        if (text) text.textContent = message;
        
        toast.className = `toast ${type}`;
        toast.classList.add('show');
        
        const duration = type === 'info' ? 2000 : 4000;
        setTimeout(() => {
            toast.classList.remove('show');
        }, duration);
    }

    getCategoryName(categoryId) {
        if (!categoryId) return '<span class="text-muted">未分类</span>';
        const cat = this.categories.find(c => c.id == categoryId);
        return cat ? this.escapeHtml(cat.name) : '<span class="text-muted">未知分类</span>';
    }

    /**
 * 格式化日期时间（修复版 - 添加多个兜底方案）
 */
formatDateTime(dateString) {
    // 空值检查
    if (!dateString) {
        return '<span class="text-muted">-</span>';
    }

    try {
        const date = new Date(dateString);
        
        // 检查日期是否有效
        if (isNaN(date.getTime())) {
            throw new Error('Invalid date');
        }

        // 方案1：使用 toLocaleString
        let formatted = date.toLocaleString('zh-CN', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        });

        // 方案2：如果 toLocaleString 返回空（某些浏览器的问题）
        if (!formatted || formatted.trim() === '') {
            const year = date.getFullYear();
            const month = String(date.getMonth() + 1).padStart(2, '0');
            const day = String(date.getDate()).padStart(2, '0');
            const hours = String(date.getHours()).padStart(2, '0');
            const minutes = String(date.getMinutes()).padStart(2, '0');
            formatted = `${year}-${month}-${day} ${hours}:${minutes}`;
        }

        return formatted;
    } catch (e) {
        console.warn('日期格式化失败:', dateString, e);
        return `<span class="text-muted" title="无效日期: ${dateString}">-</span>`;
    }
}

    escapeHtml(text) {
        if (!text) return '';
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    trimTrailingZeros(num) {
        const [int, dec] = Number(num).toFixed(6).split('.');
        if (!dec) return int;
        const trimmed = dec.replace(/0+$/, '');
        return trimmed ? `${int}.${trimmed}` : int;
    }

    /**
     * 初始化图片上传组件
     */
    initImageUploadComponent(entityId) {
        this.imageUploadComponent = new ImageUploadComponent('sku-image-upload', {
            entityType: 'sku',
            entityId: entityId,
            maxFiles: 10,
            maxFileSize: 10 * 1024 * 1024,
            allowedTypes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
            enableDragSort: true,
            onUploadSuccess: (result) => {
                console.log('图片上传成功:', result);
            },
            onUploadError: (error) => {
                console.error('图片上传失败:', error);
            }
        });

        if (entityId) {
            this.imageUploadComponent.loadImages('sku', entityId);
        }
    }

    /**
     * 查看SKU图片
     */
    async viewSkuImage(skuId) {
        try {
            const result = await apiClient.getEntityImages('sku', skuId);
            if (!result.items || result.items.length === 0) {
                this.showToast('该SKU暂无图片', 'info');
                return;
            }

            const viewer = document.getElementById('image-viewer-modal') || this.createImageViewer();
            const images = result.items;
            
            document.getElementById('image-viewer-img').src = images[0].url;
            document.getElementById('image-viewer-counter').textContent = `1 / ${images.length}`;
            viewer.dataset.currentIndex = 0;
            viewer.dataset.skuId = skuId;
            viewer.classList.add('show');
        } catch (error) {
            console.error('加载图片失败:', error);
            this.showToast('加载图片失败', 'error');
        }
    }

    /**
     * 创建图片查看器
     */
    createImageViewer() {
        const viewer = document.createElement('div');
        viewer.id = 'image-viewer-modal';
        viewer.className = 'image-viewer-modal';
        viewer.innerHTML = `
            <button class="image-viewer-close">
                &times;
            </button>
            <button class="image-viewer-nav prev">
                <i class="fas fa-chevron-left"></i>
            </button>
            <div class="image-viewer-content">
                <img id="image-viewer-img" class="image-viewer-img" src="" alt="" />
            </div>
            <button class="image-viewer-nav next">
                <i class="fas fa-chevron-right"></i>
            </button>
            <div class="image-viewer-counter" id="image-viewer-counter"></div>
        `;
        document.body.appendChild(viewer);

        viewer.querySelector('.image-viewer-close').addEventListener('click', () => {
            viewer.classList.remove('show');
        });

        viewer.querySelector('.image-viewer-nav.prev').addEventListener('click', async () => {
            const currentIndex = parseInt(viewer.dataset.currentIndex || 0);
            const skuId = viewer.dataset.skuId;
            const result = await apiClient.getEntityImages('sku', skuId);
            if (currentIndex > 0) {
                const newIndex = currentIndex - 1;
                document.getElementById('image-viewer-img').src = result.items[newIndex].url;
                document.getElementById('image-viewer-counter').textContent = `${newIndex + 1} / ${result.items.length}`;
                viewer.dataset.currentIndex = newIndex;
            }
        });

        viewer.querySelector('.image-viewer-nav.next').addEventListener('click', async () => {
            const currentIndex = parseInt(viewer.dataset.currentIndex || 0);
            const skuId = viewer.dataset.skuId;
            const result = await apiClient.getEntityImages('sku', skuId);
            if (currentIndex < result.items.length - 1) {
                const newIndex = currentIndex + 1;
                document.getElementById('image-viewer-img').src = result.items[newIndex].url;
                document.getElementById('image-viewer-counter').textContent = `${newIndex + 1} / ${result.items.length}`;
                viewer.dataset.currentIndex = newIndex;
            }
        });

        return viewer;
    }
}

// 初始化SKU管理应用
document.addEventListener('DOMContentLoaded', () => {
    window.skuManager = new SkuManager();
});