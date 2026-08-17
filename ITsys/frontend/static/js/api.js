/**
 * API 接口管理模块
 * 负责与后端 Rust API 的通信
 */

class ApiClient {
    constructor() {
        // 从配置文件读取API设置，如果配置不存在则使用默认值
        const config = window.APP_CONFIG || {};
        const apiConfig = config.api || {};
        
        this.baseURL = apiConfig.baseURL || 'http://localhost:8090';
        this.timeout = apiConfig.timeout || 10000;
        this.enableLogging = apiConfig.enableLogging !== false; // 默认启用日志
    }

    // ==================== 认证相关 API ====================

    /**
     * 用户密码登录
     * @param {string} username - 用户名
     * @param {string} password - 密码
     * @returns {Promise<Object>} - 登录结果 {token, user}
     */
    async login(username, password) {
        return this.post('/api/auth/login', { username, password });
    }

    /**
     * 获取飞书登录URL
     * @returns {Promise<Object>} - {url, state}
     */
    async getFeishuLoginUrl() {
        return this.get('/api/auth/feishu/login-url');
    }

    /**
     * 获取当前登录用户信息
     * @returns {Promise<Object>} - 当前用户信息
     */
    async getCurrentUser() {
        const token = this.getToken();
        if (!token) {
            throw new Error('未登录');
        }
        return this.get('/api/auth/me');
    }

    /**
     * 检查权限
     * @param {string} permission - 权限编码
     * @returns {Promise<boolean>} - 是否有权限
     */
    async checkPermission(permission) {
        try {
            const result = await this.get('/api/auth/check-permission', { permission });
            return result.has_permission === true;
        } catch (e) {
            return false;
        }
    }

    /**
     * 获取所有权限列表
     * @returns {Promise<Array>} - 权限列表
     */
    async getPermissions() {
        return this.get('/api/auth/permissions');
    }

    /**
     * 获取所有角色列表
     * @returns {Promise<Array>} - 角色列表
     */
    async getRoles() {
        return this.get('/api/auth/roles');
    }

    /**
     * 获取所有用户列表
     * @returns {Promise<Array>} - 用户列表
     */
    async getUsers() {
        return this.get('/api/auth/users');
    }

    /**
     * 获取用户的角色列表
     * @param {number} userId - 用户ID
     * @returns {Promise<Array>} - 角色列表
     */
    async getUserRoles(userId) {
        return this.get(`/api/auth/users/${userId}/roles`);
    }

    /**
     * 获取角色的权限列表
     * @param {number} roleId - 角色ID
     * @returns {Promise<Array>} - 权限列表
     */
    async getRolePermissions(roleId) {
        return this.get(`/api/auth/roles/${roleId}/permissions`);
    }

    /**
     * 创建角色
     * @param {Object} roleData - 角色数据
     * @returns {Promise<Object>} - 创建结果
     */
    async createRole(roleData) {
        return this.post('/api/auth/roles', roleData);
    }

    /**
     * 更新角色
     * @param {number} roleId - 角色ID
     * @param {Object} roleData - 角色数据
     * @returns {Promise<Object>} - 更新结果
     */
    async updateRole(roleId, roleData) {
        return this.put(`/api/auth/roles/${roleId}`, roleData);
    }

    /**
     * 为用户分配角色
     * @param {number} userId - 用户ID
     * @param {Array<number>} roleIds - 角色ID数组
     * @returns {Promise<Object>} - 分配结果
     */
    async assignRoles(userId, roleIds) {
        return this.post(`/api/auth/users/${userId}/roles`, { role_ids: roleIds });
    }

    /**
     * 保存Token到本地存储
     */
    setToken(token) {
        localStorage.setItem('auth_token', token);
    }

    /**
     * 获取本地存储的Token
     */
    getToken() {
        return localStorage.getItem('auth_token');
    }

    /**
     * 清除Token
     */
    clearToken() {
        localStorage.removeItem('auth_token');
        localStorage.removeItem('current_user');
    }

    /**
     * 保存当前用户信息
     */
    setCurrentUser(user) {
        localStorage.setItem('current_user', JSON.stringify(user));
    }

    /**
     * 获取当前用户信息
     */
    getCurrentUserInfo() {
        const userStr = localStorage.getItem('current_user');
        return userStr ? JSON.parse(userStr) : null;
    }

    /**
     * 检查是否已登录
     */
    isLoggedIn() {
        return !!this.getToken();
    }

    /**
     * 退出登录
     */
    logout() {
        this.clearToken();
    }

    async request(endpoint, options = {}) {
    const url = `${this.baseURL}${endpoint}`;
    const token = this.getToken(); // 获取本地存储的token
    
    const defaultOptions = {
        headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            // 关键：添加Authorization头
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        timeout: this.timeout,
    };
    
    // 如果options里有headers，合并它们
    if (options.headers) {
        defaultOptions.headers = { ...defaultOptions.headers, ...options.headers };
    }
    
    const config = { ...defaultOptions, ...options };
    // 移除重复的headers处理，上面已经合并了

    try {
        if (this.enableLogging) {
            console.log(`[API] ${config.method || 'GET'} ${url}`, {
                body: config.body ? JSON.parse(config.body) : '',
                headers: { ...config.headers, Authorization: config.headers.Authorization ? 'Bearer ***' : 'none' } // 日志中隐藏真实token
            });
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), this.timeout);

        const response = await fetch(url, {
            ...config,
            signal: controller.signal
        });

        clearTimeout(timeoutId);

        // 401未授权处理
        if (response.status === 401) {
            this.clearToken(); // 清除无效token
            // 尝试获取后端返回的错误消息
            let errorMessage = '登录信息错误，请重新登录';
            try {
                const errorData = await response.json();
                if (errorData.message) {
                    errorMessage = errorData.message;
                }
            } catch (e) {}
            throw new Error(errorMessage);
        }

        if (!response.ok) {
            let errorMessage = `HTTP ${response.status}: ${response.statusText}`;
            let errorData = null;
            try {
                errorData = await response.json();
                if (errorData.message) {
                    errorMessage = errorData.message;
                }
            } catch (e) {}
            const err = new Error(errorMessage);
            err.response = { status: response.status, data: errorData };
            throw err;
        }

        const data = await response.json();
        return data;
    } catch (error) {
        console.error(`[API] Error:`, error);
        if (error.name === 'AbortError') {
            throw new Error('请求超时，请检查网络连接');
        }
        throw error;
    }
}
    /**
     * GET 请求
     * @param {string} endpoint - API端点
     * @param {Object} params - 查询参数
     * @returns {Promise<Object>} - 响应数据
     */
    async get(endpoint, params = {}) {
        const queryString = new URLSearchParams(params).toString();
        const url = queryString ? `${endpoint}?${queryString}` : endpoint;
        
        return this.request(url, {
            method: 'GET'
        });
    }

    /**
     * POST 请求
     * @param {string} endpoint - API端点
     * @param {Object} data - 请求数据
     * @returns {Promise<Object>} - 响应数据
     */
    async post(endpoint, data = {}) {
        return this.request(endpoint, {
            method: 'POST',
            body: JSON.stringify(data)
        });
    }

    /**
     * PUT 请求
     * @param {string} endpoint - API端点
     * @param {Object} data - 请求数据
     * @returns {Promise<Object>} - 响应数据
     */
    async put(endpoint, data = {}) {
        return this.request(endpoint, {
            method: 'PUT',
            body: JSON.stringify(data)
        });
    }

    /**
     * DELETE 请求
     * @param {string} endpoint - API端点
     * @returns {Promise<Object>} - 响应数据
     */
    async delete(endpoint) {
        return this.request(endpoint, {
            method: 'DELETE'
        });
    }

    // ==================== 分类相关 API ====================

    /**
     * 分类服务健康检查
     * @returns {Promise<string>} - 健康状态
     */
    async healthCheck() {
        const response = await fetch(`${this.baseURL}/api/categories/health`);
        return response.text();
    }

    /**
     * 获取分类列表
     * @param {Object} filters - 筛选条件
     * @param {number} [filters.parent_id] - 父分类ID
     * @param {number} [filters.level_code] - 层级代码
     * @returns {Promise<Array>} - 分类列表
     */
    async getCategories(filters = {}) {
        const params = {};
        if (filters.parent_id !== undefined && filters.parent_id !== '') {
            params.parent_id = filters.parent_id;
        }
        if (filters.level_code !== undefined && filters.level_code !== '') {
            params.level_code = filters.level_code;
        }
        
        // 如果不指定筛选条件，返回所有分类
        return this.get('/api/categories', params);
    }

    /**
     * 根据ID获取单个分类
     * @param {number} id - 分类ID
     * @returns {Promise<Object>} - 分类信息
     */
    async getCategory(id) {
        return this.get(`/api/categories/${id}`);
    }

    /**
     * 创建新分类
     * @param {Object} categoryData - 分类数据
     * @param {string} categoryData.name - 分类名称
     * @param {number} categoryData.level_code - 层级代码
     * @param {string} categoryData.symbol_code - 符号码
     * @param {number} [categoryData.parent_id] - 父分类ID
     * @returns {Promise<Object>} - 创建结果
     */
    async createCategory(categoryData) {
        const data = {
            name: categoryData.name,
            level_code: parseInt(categoryData.level_code),
            symbol_code: categoryData.symbol_code,
        };
        
        if (categoryData.parent_id && categoryData.parent_id !== '') {
            data.parent_id = parseInt(categoryData.parent_id);
        }
        
        return this.post('/api/categories', data);
    }

    /**
     * 更新分类
     * @param {number} id - 分类ID
     * @param {Object} categoryData - 更新的分类数据
     * @returns {Promise<Object>} - 更新结果
     */
    async updateCategory(id, categoryData) {
        const data = {};
        
        if (categoryData.name !== undefined && categoryData.name !== '') {
            data.name = categoryData.name;
        }
        
        if (categoryData.level_code !== undefined && categoryData.level_code !== '') {
            data.level_code = parseInt(categoryData.level_code);
        }
        
        if (categoryData.symbol_code !== undefined && categoryData.symbol_code !== '') {
            data.symbol_code = categoryData.symbol_code;
        }
        
        if (categoryData.parent_id !== undefined) {
            if (categoryData.parent_id === '' || categoryData.parent_id === null) {
                data.parent_id = null;
            } else {
                data.parent_id = parseInt(categoryData.parent_id);
            }
        }
        
        return this.put(`/api/categories/${id}`, data);
    }

    /**
     * 删除分类
     * @param {number} id - 分类ID
     * @returns {Promise<Object>} - 删除结果
     */
    async deleteCategory(id) {
        return this.delete(`/api/categories/${id}`);
    }

    /**
     * 获取分类的面包屑导航
     * @param {number} id - 分类ID
     * @returns {Promise<Object>} - 面包屑路径
     */
    async getCategoryBreadcrumb(id) {
        return this.get(`/api/categories/${id}/breadcrumb`);
    }

    /**
     * 检查同父分类下符号是否重复
     * @param {number|null} parentId - 父分类ID
     * @param {string} symbolCode - 分类符号
     * @param {number|null} excludeId - 排除的分类ID（编辑时使用）
     * @returns {Promise<boolean>} - 是否重复
     */
    async checkSymbolDuplicate(parentId, symbolCode, excludeId = null) {
        const params = {
            symbol_code: symbolCode
        };
        
        if (parentId) params.parent_id = parentId;
        if (excludeId) params.exclude_id = excludeId;
        
        try {
            const result = await this.get('/api/categories/check-symbol', params);
            return result.duplicate || false;
        } catch (error) {
            console.error('检查符号重复失败:', error);
            return false;
        }
    }

    /**
     * 根据层级获取可选的父分类
     * @param {number} levelCode - 当前层级代码
     * @returns {Promise<Array>} - 可选的父分类列表
     */
    async getParentCategoriesForLevel(levelCode) {
        try {
            let parentLevelCode;
            switch (parseInt(levelCode)) {
                case 22:
                    parentLevelCode = 21; // 二级分类的父级是一级分类
                    break;
                case 30:
                    parentLevelCode = 22; // 三级分类的父级是二级分类
                    break;
                default:
                    return []; // 一级分类没有父分类
            }
            
            const categories = await this.getCategories({ level_code: parentLevelCode });
            return categories.map(cat => ({
                value: cat.id,
                label: `${cat.name} (${cat.full_symbol})`,
                level_code: cat.level_code
            }));
        } catch (error) {
            console.error('获取父分类选项失败:', error);
            return [];
        }
    }

    /**
     * 验证层级关系
     * @param {number} levelCode - 层级代码
     * @param {number} parentId - 父分类ID
     * @returns {Promise<boolean>} - 是否有效
     */
    async validateLevelRelation(levelCode, parentId) {
        if (!parentId) {
            return parseInt(levelCode) === 21; // 只有一级分类可以没有父分类
        }
        
        try {
            const parent = await this.getCategory(parentId);
            const validRelations = {
                21: [22],  // 一级分类只能有二级分类作为子级
                22: [30],  // 二级分类只能有三级分类作为子级
                30: []     // 三级分类不能有子级
            };
            
            return validRelations[parent.level_code]?.includes(parseInt(levelCode)) || false;
        } catch (error) {
            console.error('验证层级关系失败:', error);
            return false;
        }
    }

    // ==================== 地域相关 API ====================

    /**
     * 地域服务健康检查
     * @returns {Promise<string>} - 健康状态
     */
    async checkRegionHealth() {
        const response = await fetch(`${this.baseURL}/api/regions/health`);
        return response.text();
    }

    /**
     * 获取地域列表
     * @param {Object} filters - 筛选条件
     * @param {number} [filters.status] - 状态筛选（0=停用，1=启用）
     * @param {string} [filters.keyword] - 关键词搜索（代码或名称）
     * @returns {Promise<Array>} - 地域列表
     */
    async getRegions(filters = {}) {
        const params = {};
        if (filters.status !== undefined && filters.status !== '') {
            params.status = filters.status;
        }
        if (filters.keyword) {
            params.keyword = filters.keyword;
        }
        
        return this.get('/api/regions', params);
    }

    /**
     * 根据ID获取单个地域
     * @param {number} id - 地域ID
     * @returns {Promise<Object>} - 地域详情
     */
    async getRegion(id) {
        return this.get(`/api/regions/${id}`);
    }

    /**
     * 创建新地域
     * @param {Object} regionData - 地域数据
     * @param {string} regionData.region_code - 地域代码（必填）
     * @param {string} regionData.region_name - 地域名称（必填）
     * @param {number} [regionData.sort_order] - 排序序号（可选）
     * @param {string} [regionData.notes] - 备注（可选）
     * @returns {Promise<Object>} - 创建结果
     */
    async createRegion(regionData) {
        const data = {
            region_code: regionData.region_code,
            region_name: regionData.region_name
        };
        
        if (regionData.sort_order !== null && regionData.sort_order !== undefined) {
            data.sort_order = parseInt(regionData.sort_order);
        }
        if (regionData.notes) {
            data.notes = regionData.notes;
        }
        
        return this.post('/api/regions', data);
    }

    /**
     * 更新地域
     * @param {number} id - 地域ID
     * @param {Object} regionData - 更新的地域数据
     * @returns {Promise<Object>} - 更新结果
     */
    async updateRegion(id, regionData) {
        const data = {};
        
        if (regionData.region_code !== undefined && regionData.region_code !== '') {
            data.region_code = regionData.region_code;
        }
        if (regionData.region_name !== undefined && regionData.region_name !== '') {
            data.region_name = regionData.region_name;
        }
        if (regionData.status !== undefined) {
            data.status = parseInt(regionData.status);
        }
        if (regionData.sort_order !== null && regionData.sort_order !== undefined) {
            data.sort_order = parseInt(regionData.sort_order);
        }
        if (regionData.notes !== undefined) {
            data.notes = regionData.notes;
        }
        
        return this.put(`/api/regions/${id}`, data);
    }

    /**
     * 删除地域
     * @param {number} id - 地域ID
     * @returns {Promise<Object>} - 删除结果
     */
    async deleteRegion(id) {
        return this.delete(`/api/regions/${id}`);
    }


   // ==================== SKU 相关 API ====================

/**
 * SKU服务健康检查
 */
async skuHealthCheck() {
    const response = await fetch(`${this.baseURL}/api/sku/health`);
    return response.text();
}

/**
 * 创建新 SKU
 * @param {Object} skuData - SKU 数据
 * @param {string} skuData.name - 物品名称（必填）
 * @param {string} skuData.vendor - 厂商名称（必填）
 * @param {number|string} skuData.unit_price - 单价（必填，需大于0）
 * @param {Array<string>} [skuData.purchase_channels] - 购买渠道（可选）
 * @param {Object} [skuData.params] - 产品参数（可选）
 * @param {string} [skuData.spec] - 规格型号（可选）
 * @param {number} [skuData.category_id] - 分类ID（可选，适配3级分类）
 * @param {string} [skuData.vendor_item_code] - 厂商物品码（可选）
 * @param {string} [skuData.notes] - 备注（可选）
 * @returns {Promise<Object>} - 创建结果（含 id 和 sku_code）
 */
async createSku(skuData) {
    // 数据校验：确保必填字段存在且单价有效
    if (!skuData.name || !skuData.vendor) {
        throw new Error('物品名称和厂商名称为必填项');
    }

    const unitPrice = Number(skuData.unit_price);
    const isGift = skuData.is_gift || false;

    // 赠品允许单价为0，非赠品必须大于0
    if (!isGift && (isNaN(unitPrice) || unitPrice <= 0)) {
        throw new Error('单价必须为大于0的数字');
    }

    // 构造请求数据，过滤空值（可选字段不存在时不传递）
    const data = {
        name: skuData.name,
        vendor: skuData.vendor,
        unit_price: isGift ? 0 : unitPrice,
        lock_status: 0 // 默认为未锁定状态
    };

    // 添加赠品标记
    if (isGift) {
        data.is_gift = true;
    }

    // 可选字段按需添加
    if (skuData.purchase_channels) data.purchase_channels = skuData.purchase_channels;
    if (skuData.params) data.params = skuData.params;
    if (skuData.sku_params) data.sku_params = skuData.sku_params;
    if (skuData.spec) data.spec = skuData.spec;
    if (skuData.category_id !== undefined && skuData.category_id !== '') {
        data.category_id = parseInt(skuData.category_id);
    }
    if (skuData.vendor_item_code) data.vendor_item_code = skuData.vendor_item_code;
    if (skuData.notes) data.notes = skuData.notes;

    return this.post('/api/sku-catalog', data);
}

/**
 * 查询 SKU 列表（分页）
 * @param {Object} [filters] - 筛选参数
 * @param {number} [filters.category_id] - 按分类ID筛选（适配3级分类）
 * @param {string} [filters.vendor] - 按厂商名称筛选
 * @param {string} [filters.keyword] - 关键字搜索（匹配 name/spec/sku_code）
 * @param {number} [filters.lock_status] - 按锁定状态筛选（0/1/2）
 * @param {number} [filters.page=1] - 页码
 * @param {number} [filters.page_size=20] - 每页数量
 * @returns {Promise<Object>} - 分页结果（含 items、total、page 等）
 */
async getSkuList(filters = {}) {
    const params = {};

    // 映射筛选参数，排除空值
    if (filters.category_id !== undefined && filters.category_id !== '') {
        params.category_id = filters.category_id;
    }
    if (filters.vendor) params.vendor = filters.vendor;
    if (filters.keyword) params.keyword = filters.keyword;
    if (filters.lock_status !== undefined && filters.lock_status !== '') {
        params.lock_status = filters.lock_status;
    }
    // 新增：仓库区域筛选参数
    if (filters.zone !== undefined && filters.zone !== '') {
        params.zone = filters.zone;
    }
    // 设置默认分页参数，用户传递时覆盖默认值
    params.page = filters.page || 1;
    params.page_size = filters.page_size || 20;

    return this.get('/api/sku-catalog', params);
}

/**
 * 按 ID 获取单个 SKU 详情
 * @param {number} id - SKU ID
 * @returns {Promise<Object>} - SKU 完整信息（含 lock_status 字段）
 */
async getSkuById(id) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的 SKU ID');
    }
    return this.get(`/api/sku-catalog/${id}`);
}

/**
 * 检查SKU是否被采购单或入库记录使用
 * @param {number} skuId - SKU ID
 * @returns {Promise<Object>} - 使用情况
 */
async checkSkuUsage(skuId) {
    return this.get(`/api/sku-catalog/${skuId}/usage-check`);
}

/**
 * 按 SKU 编号获取单个 SKU 详情
 * @param {string} skuCode - SKU 编号（如 "SKU-20251016-000001"）
 * @returns {Promise<Object>} - SKU 完整信息（含 lock_status 字段）
 */
async getSkuByCode(skuCode) {
    if (!skuCode || typeof skuCode !== 'string') {
        throw new Error('请传入有效的 SKU 编号');
    }
    return this.get(`/api/sku-catalog/code/${skuCode}`);
}

/**
 * 更新 SKU（部分更新）
 * @param {number} id - 要更新的 SKU ID
 * @param {Object} updateData - 待更新的字段（仅传递需要修改的字段）
 * @returns {Promise<Object>} - 更新结果（含 id 和 message）
 */
async updateSku(id, updateData) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的 SKU ID');
    }

    // 处理单价字段：若传递则转换为数字并校验
    const data = { ...updateData };
    if (data.unit_price !== undefined) {
        const unitPrice = Number(data.unit_price);
        if (isNaN(unitPrice) || unitPrice <= 0) {
            throw new Error('单价必须为大于0的数字');
        }
        data.unit_price = unitPrice;
    }

    // 处理分类ID：若传递则转换为数字（适配3级分类）
    if (data.category_id !== undefined && data.category_id !== '') {
        data.category_id = parseInt(data.category_id);
    }

    // 锁定状态不允许通过此接口更新，需使用专门的锁定接口
    delete data.lock_status;

    return this.put(`/api/sku-catalog/${id}`, data);
}

/**
 * 更新SKU锁定状态
 * @param {number} id - SKU ID
 * @param {Object} lockData - 锁定状态数据
 * @param {number} lockData.lock_status - 锁定状态（0=未锁定，1=锁定1级，2=锁定2级）
 * @param {string} [lockData.reason] - 修改原因（可选）
 * @returns {Promise<Object>} - 更新后的完整SKU数据
 */
async updateSkuLock(id, lockData) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的 SKU ID');
    }

    // 验证锁定状态值有效性
    const validLockStatus = [0, 1, 2];
    if (!validLockStatus.includes(lockData.lock_status)) {
        throw new Error(`无效的锁定状态，仅支持${validLockStatus.join('/')}`);
    }

    // 构造请求数据
    const data = {
        lock_status: lockData.lock_status
    };
    // 可选字段：修改原因
    if (lockData.reason) data.reason = lockData.reason.trim();

    console.log('[API] 更新锁定状态:', { id, data });

    // 调用锁定状态更新接口
    const response = await this.put(`/api/sku-catalog/${id}/lock-status`, data);
    console.log('[API] 锁定状态更新响应:', response);

    // ✅ 关键修改：API可能只返回 {id, message}，我们需要重新获取完整SKU数据
    if (response && response.id && response.lock_status === undefined) {
        console.log('[API] 锁定状态更新响应不完整，重新获取完整SKU数据');
        try {
            // 重新获取完整的SKU数据
            const fullSkuData = await this.getSkuById(id);
            console.log('[API] 重新获取的完整SKU数据:', fullSkuData);
            return fullSkuData;
        } catch (error) {
            console.error('[API] 重新获取SKU数据失败:', error);
            // 如果重新获取失败，至少返回更新成功的信息
            return { ...response, success: true, message: response.message || '更新成功' };
        }
    }

    return response;
}

/**
 * 删除 SKU
 * @param {number} id - 要删除的 SKU ID
 * @returns {Promise<Object>} - 删除结果（含 deleted 详情和 message）
 * @throws {Error} - 若 SKU 被锁定（lock_status >=1）或被其他模块引用，会抛出后端返回的阻止错误
 */
async deleteSku(id) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的 SKU ID');
    }
    return this.delete(`/api/sku-catalog/${id}`);
}

/**
 * 批量获取SKU信息
 * @param {Array<number>} ids - SKU ID数组
 * @returns {Promise<Array>} - SKU信息数组
 */
async batchGetSkus(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
        throw new Error('请传入有效的SKU ID数组');
    }
    return this.post('/api/sku-catalog/batch', { ids });
}

/**
 * 导出SKU列表（CSV格式）
 * @param {Object} [filters] - 与getSkuList相同的筛选参数
 * @returns {Promise<Blob>} - CSV文件的Blob对象
 */
async exportSkus(filters = {}) {
    const params = new URLSearchParams();
    if (filters.category_id) params.append('category_id', filters.category_id);
    if (filters.vendor) params.append('vendor', filters.vendor);
    if (filters.keyword) params.append('keyword', filters.keyword);
    if (filters.lock_status !== undefined) params.append('lock_status', filters.lock_status);
    // 新增：仓库区域筛选参数
    if (filters.zone !== undefined) params.append('zone', filters.zone);

    const url = `${this.baseURL}/api/sku-catalog/export?${params.toString()}`;
    
    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                'Accept': 'text/csv',
            }
        });

        if (!response.ok) {
            throw new Error(`导出失败: ${response.statusText}`);
        }

        return await response.blob();
    } catch (error) {
        console.error('SKU导出失败:', error);
        throw new Error(`导出SKU失败: ${error.message}`);
    }
}
// ==================== 仓库区域相关 API ====================

/**
 * 更新SKU仓库区域
 * @param {number} id - SKU ID
 * @param {Object} zoneData - 仓库区域数据
 * @param {number} zoneData.warehouse_zone - 仓库区域（0=正常仓，1=隔离仓，2=呆滞仓）
 * @param {string} [zoneData.quarantine_reason] - 隔离原因（可选，仅在隔离仓时需要）
 * @returns {Promise<Object>} - 更新后的完整SKU数据
 */
async updateSkuZone(id, zoneData) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的 SKU ID');
    }

    // 验证仓库区域值有效性
    const validZones = [0, 1, 2];
    if (!validZones.includes(zoneData.warehouse_zone)) {
        throw new Error(`无效的仓库区域，只允许 ${validZones.join('/')}`);
    }

    // 构造请求数据
    const data = {
        warehouse_zone: zoneData.warehouse_zone
    };
    
    // 隔离仓时需要隔离原因
    if (zoneData.warehouse_zone === 1) {
        if (!zoneData.quarantine_reason || zoneData.quarantine_reason.trim() === '') {
            throw new Error('隔离仓必须填写隔离原因');
        }
        data.quarantine_reason = zoneData.quarantine_reason.trim();
    } else {
        // 正常仓或呆滞仓时清空隔离原因
        data.quarantine_reason = null;
    }

    console.log('[API] 更新仓库区域:', { id, data });

    // 调用通用的更新接口
    const response = await this.updateSku(id, data);
    console.log('[API] 更新仓库区域响应:', response);

    // ✅ 确保返回完整数据
    if (response && response.id && response.warehouse_zone !== undefined) {
        return response;
    } else {
        // 如果响应不完整，重新获取完整数据
        console.log('[API] 仓库区域更新响应不完整，重新获取SKU数据');
        return await this.getSkuById(id);
    }
}
// ==================== 采购相关 API ====================

/**
 * 采购服务健康检查
 * @returns {Promise<string>} - 健康状态
 */
async purchaseHealthCheck() {
    const response = await fetch(`${this.baseURL}/api/purchase-order/health`);
    if (!response.ok) {
        throw new Error(`健康检查失败: ${response.statusText}`);
    }
    return response.text();
}

/**
 * 创建采购申请
 * @param {Object} purchaseData - 采购申请数据
 * @param {string} purchaseData.sku_code - SKU编号（必填）
 * @param {number} purchaseData.quantity - 采购数量（必填，>0）
 * @param {number} [purchaseData.unit_price] - 单价（可选）
 * @param {string} purchaseData.requested_by - 采购申请人（必填）
 * @param {string} [purchaseData.executed_by] - 采购执行人（可选）
 * @param {string} [purchaseData.remarks] - 备注（可选）
 * @param {string} [purchaseData.purchase_at] - 采购执行时间（可选，格式：YYYY-MM-DD HH:MM:SS）
 * @returns {Promise<Object>} - 创建结果
 */
async createPurchaseOrder(purchaseData) {
    // 数据校验
    if (!purchaseData.sku_code) {
        throw new Error('SKU编号为必填项');
    }
    if (!purchaseData.quantity || purchaseData.quantity <= 0) {
        throw new Error('采购数量必须大于0');
    }
    if (!purchaseData.requested_by) {
        throw new Error('采购申请人为必填项');
    }

    // 构造请求数据
    const data = {
        sku_code: purchaseData.sku_code,
        quantity: parseInt(purchaseData.quantity),
        requested_by: purchaseData.requested_by,
        purchase_type: purchaseData.purchase_type !== undefined ? parseInt(purchaseData.purchase_type) : 0
    };

    // 可选字段
    if (purchaseData.unit_price !== undefined && purchaseData.unit_price !== null) {
        data.unit_price = parseFloat(purchaseData.unit_price);
    }
    if (purchaseData.executed_by) {
        data.executed_by = purchaseData.executed_by;
    }
    if (purchaseData.remarks) {
        data.remarks = purchaseData.remarks;
    }
    
    // ✅ 关键修复：添加 purchase_at 字段
    if (purchaseData.purchase_at) {
        data.purchase_at = purchaseData.purchase_at;
    }

    return this.post('/api/purchase-orders', data);
}

/**
 * 批量创建采购申请（同一采购单号下多个物料）
 * @param {Array} items - 物料列表
 * @param {string} items[].sku_code - SKU编号（必填）
 * @param {number} items[].quantity - 采购数量（必填）
 * @param {number} items[].purchase_type - 采购类型（必填，0普通/1淘宝/21688）
 * @param {number} [items[].unit_price] - 单价（可选）
 * @param {string} items[].requested_by - 采购申请人（必填）
 * @param {string} [items[].executed_by] - 采购执行人（可选）
 * @param {string} [items[].remarks] - 备注（可选）
 * @param {string} purchase_at - 采购执行时间（必填，格式：YYYY-MM-DD HH:MM:SS，用于生成采购单号）
 * @returns {Promise<Object>} - 创建结果
 */
async createBatchPurchaseOrders(items, purchase_at) {
    if (!items || items.length === 0) {
        throw new Error('物料列表不能为空');
    }
    
    for (const item of items) {
        if (!item.sku_code) {
            throw new Error('SKU编号为必填项');
        }
        if (!item.quantity || item.quantity <= 0) {
            throw new Error('采购数量必须大于0');
        }
        if (!item.requested_by) {
            throw new Error('采购申请人为必填项');
        }
    }
    
    if (!purchase_at) {
        throw new Error('采购执行时间不能为空');
    }

    const data = {
        items: items,
        purchase_at: purchase_at
    };

    return this.post('/api/purchase-orders/batch', data);
}

/**
 * 导入采购订单（Excel解析后的数据）
 * @param {Array} items - 物料列表
 * @param {string} purchase_at - 采购执行时间
 * @returns {Promise<Object>} - 导入结果
 */
async importPurchaseOrders(items, purchase_at) {
    return this.createBatchPurchaseOrders(items, purchase_at);
}

/**
 * 获取采购申请列表（分页）
 * @param {Object} [filters] - 筛选参数
 * @param {string} [filters.status] - 采购状态筛选
 * @param {string} [filters.sku_code] - SKU编号筛选
 * @param {string} [filters.requested_by] - 申请人筛选
 * @param {string} [filters.executed_by] - 执行人筛选
 * @param {string} [filters.start_date] - 开始日期 (YYYY-MM-DD)
 * @param {string} [filters.end_date] - 结束日期 (YYYY-MM-DD)
 * @param {string} [filters.keyword] - 关键词搜索（搜索采购单号或备注）
 * @param {number} [filters.lock_status] - 按锁定状态筛选(0/1/2)
 * @param {number} [filters.page=1] - 页码
 * @param {number} [filters.page_size=20] - 每页数量
 * @returns {Promise<Object>} - 分页结果（含 items、total、page 等）
 */
async getPurchaseOrders(filters = {}) {
    const params = {};
    
    if (filters.status && filters.status !== '') params.status = filters.status;
    if (filters.purchase_type !== undefined && filters.purchase_type !== null && filters.purchase_type !== '') {
        params.purchase_type = filters.purchase_type;
    }
    if (filters.sku_code && filters.sku_code !== '') params.sku_code = filters.sku_code;
    if (filters.requested_by && filters.requested_by !== '') params.requested_by = filters.requested_by;
    if (filters.executed_by && filters.executed_by !== '') params.executed_by = filters.executed_by;
    if (filters.start_date && filters.start_date !== '') params.start_date = filters.start_date;
    if (filters.end_date && filters.end_date !== '') params.end_date = filters.end_date;
    if (filters.keyword && filters.keyword !== '') params.keyword = filters.keyword;
    if (filters.lock_status !== undefined && filters.lock_status !== null && filters.lock_status !== '') {
        params.lock_status = filters.lock_status;
    }
    
    params.page = filters.page || 1;
    params.page_size = filters.page_size || 20;

    console.log('[API] getPurchaseOrders params:', params);
    return this.get('/api/purchase-orders', params);
}

/**
 * 根据ID获取采购申请详情
 * @param {number} id - 采购申请ID
 * @returns {Promise<Object>} - 采购申请完整信息
 */
async getPurchaseOrderById(id) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的采购申请ID');
    }
    return this.get(`/api/purchase-orders/${id}`);
}

/**
 * 根据采购单号获取采购申请详情
 * @param {string} poCode - 采购单号（格式：POXXXXXXXXXX）
 * @returns {Promise<Object>} - 采购申请完整信息
 */
async getPurchaseOrderByNumber(poCode) {
    const poRegex = /^PO\d{10}$/; // 严格匹配PO前缀+10位数字
    if (!poCode || typeof poCode !== 'string' || !poRegex.test(poCode)) {
        throw new Error('请传入有效的采购单号（格式：POXXXXXXXXXX，PO前缀+10位数字）');
    }
    return this.get(`/api/purchase-orders/code/${poCode}`);
}


/**
 * 更新采购申请
 * @param {number} id - 采购申请ID
 * @param {Object} updateData - 待更新的字段
 * @param {string} [updateData.status] - 采购状态（待审批/正在采购/已采购/运输中/已入库）
 * @param {number} [updateData.quantity] - 采购数量
 * @param {number} [updateData.unit_price] - 单价
 * @param {string} [updateData.executed_by] - 执行人
 * @param {string} [updateData.purchase_at] - 采购执行时间（格式：YYYY-MM-DD HH:MM:SS）
 * @param {string} [updateData.remarks] - 备注
 * @returns {Promise<Object>} - 更新结果
 */
async updatePurchaseOrder(id, updateData) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的采购申请ID');
    }

    const data = { ...updateData };

    // 处理数量字段
    if (data.quantity !== undefined) {
        data.quantity = parseInt(data.quantity);
        if (isNaN(data.quantity) || data.quantity <= 0) {
            throw new Error('采购数量必须为大于0的数字');
        }
    }

    // 处理单价字段
    if (data.unit_price !== undefined && data.unit_price !== null) {
        data.unit_price = parseFloat(data.unit_price);
        if (isNaN(data.unit_price) || data.unit_price < 0) {
            throw new Error('单价必须为有效的数字');
        }
    }

    // 验证状态字段
    const validStatus = ['待审批', '正在采购', '已采购', '运输中', '已入库'];
    if (data.status && !validStatus.includes(data.status)) {
        throw new Error(`无效的采购状态，必须是以下之一: ${validStatus.join(', ')}`);
    }

    return this.put(`/api/purchase-orders/${id}`, data);
}

/**
 * 删除采购申请
 * @param {number} id - 采购申请ID
 * @returns {Promise<Object>} - 删除结果
 */
async deletePurchaseOrder(id) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的采购申请ID');
    }
    return this.delete(`/api/purchase-orders/${id}`);
}

/**
 * 批量更新采购状态
 * @param {Array<number>} ids - 采购申请ID数组
 * @param {string} status - 新的采购状态（待审批/正在采购/已采购/运输中/已入库）
 * @returns {Promise<Object>} - 批量更新结果
 */
async batchUpdatePurchaseStatus(ids, status) {
    if (!Array.isArray(ids) || ids.length === 0 || ids.some(id => isNaN(Number(id)))) {
        throw new Error('请传入有效的采购申请ID数组');
    }
    
    const validStatus = ['待审批', '正在采购', '已采购', '运输中', '已入库'];
    if (!status || !validStatus.includes(status)) {
        throw new Error(`无效的采购状态，必须是以下之一: ${validStatus.join(', ')}`);
    }

    // 新增：校验每个采购单的锁定状态（lock_status=2禁止批量更新）
    for (const id of ids) {
        try {
            const order = await this.getPurchaseOrderById(id);
            if (order.lock_status === 2) {
                throw new Error(`采购单ID ${id} 已锁定2级（禁止更改删除），无法批量更新状态`);
            }
        } catch (error) {
            if (error.message.includes('采购申请不存在')) {
                throw new Error(`采购单ID ${id} 不存在，批量更新终止`);
            }
            throw error; // 其他错误直接抛出，终止批量操作
        }
    }

    return this.put('/api/purchase-orders/batch/status', {
        ids: ids.map(Number),
        status: status
    });
}


/**
 * 获取采购统计信息
 * @returns {Promise<Object>} - 采购统计信息（各状态数量和总金额）
 */
async getPurchaseStats() {
    return this.get('/api/purchase-orders/stats');
}

/**
 * 根据SKU编号获取相关采购记录
 * @param {string} skuCode - SKU编号
 * @returns {Promise<Object>} - 相关采购记录
 */
async getPurchaseOrdersBySku(skuCode) {
    if (!skuCode || typeof skuCode !== 'string') {
        throw new Error('请传入有效的SKU编号');
    }
    return this.get(`/api/purchase-orders/by-sku/${skuCode}`);
}

/**
 * 更新采购单锁定状态
 * @param {number} id - 采购单ID
 * @param {number} lockStatus - 锁定状态（0/1/2）
 * @param {string} [reason] - 修改原因（可选）
 * @returns {Promise<Object>} - 更新结果
 */
async updatePurchaseLockStatus(id, lockStatus, reason) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的采购单ID');
    }
    
    const validLockStatus = [0, 1, 2];
    if (!validLockStatus.includes(lockStatus)) {
        throw new Error(`无效的锁定状态，只允许 0(未锁定)/1(锁定1级)/2(锁定2级)`);
    }

    return this.put(`/api/purchase-orders/${id}/lock-status`, {
        lock_status: lockStatus,
        reason: reason || ''
    });
}



// ==================== 库存相关 API（优化后） ====================

/**
 * 库存服务健康检查
 * @returns {Promise<string>} - 健康状态
 */
async inventoryHealthCheck() {
    const response = await fetch(`${this.baseURL}/api/inventory/health`);
    if (!response.ok) {
        throw new Error(`库存服务健康检查失败: ${response.statusText}`);
    }
    return response.text();
}

/**
 * 获取库存记录列表（支持完整筛选条件）
 * @param {Object} [filters] - 筛选参数
 * @param {string} [filters.sku_code] - SKU编号筛选
 * @param {number} [filters.category_id] - 分类筛选（适配3级分类：21/22/30）
 * @param {number} [filters.region_id] - 地域ID筛选（必选场景下强制校验）
 * @param {string} [filters.location] - 库位筛选（模糊匹配）
 * @param {string} [filters.po_code] - 采购单号筛选
 * @param {string} [filters.start_date] - 入库开始日期 (YYYY-MM-DD)
 * @param {string} [filters.end_date] - 入库结束日期 (YYYY-MM-DD)
 * @param {boolean} [filters.has_stock] - 是否有库存（true=只显示current_qty>0的记录）
 * @param {string} [filters.keyword] - 关键词搜索（搜索inventory_code或notes）
 * @param {number} [filters.lock_status] - 锁定状态筛选（0=未锁定，1=锁定1级，2=锁定2级）
 * @param {number} [filters.page=1] - 页码
 * @param {number} [filters.page_size=20] - 每页数量
 * @returns {Promise<Object>} - 分页结果（含 items、total、page 等）
 */
async getInventoryItems(filters = {}) {
    const params = {};
    
    // 核心筛选参数：严格处理必填/可选逻辑
    if (filters.sku_code) params.sku_code = filters.sku_code;
    if (filters.category_id !== undefined && filters.category_id !== '' && filters.category_id !== null) {
        params.category_id = parseInt(filters.category_id);
    }
    if (filters.region_id !== undefined && filters.region_id !== '' && filters.region_id !== null) {
        params.region_id = parseInt(filters.region_id);
    }
    if (filters.location) params.location = filters.location;
    if (filters.po_code) params.po_code = filters.po_code;
    if (filters.start_date) params.start_date = filters.start_date;
    if (filters.end_date) params.end_date = filters.end_date;
    if (filters.has_stock !== undefined) params.has_stock = filters.has_stock;
    if (filters.keyword) params.keyword = filters.keyword;
    if (filters.lock_status !== undefined && filters.lock_status !== null) {
        params.lock_status = parseInt(filters.lock_status);
    }
    if (filters.qc_type !== undefined && filters.qc_type !== null && filters.qc_type !== '') {
        const qcType = parseInt(filters.qc_type);
        if (![0, 1, 2].includes(qcType)) {
            throw new Error('无效的质检类型筛选参数');
        }
        params.qc_type = qcType;
    }
    
    // 分页参数：确保数字类型
    params.page = filters.page ? parseInt(filters.page) : 1;
    params.page_size = filters.page_size ? parseInt(filters.page_size) : 20;

    return this.get('/api/inventory', params);
}
/**
 * 获取质检类型文本描述
 * @param {number} type - 质检类型代码
 * @returns {string} - 类型描述
 */
getQualityCheckTypeText(type) {
    const typeMap = {
        0: '仓库质检',
        1: '免检',
        2: '预检'
    };
    return typeMap[type] || '未知类型';
}

/**
 * 获取质检类型样式类（用于前端展示）
 * @param {number} type - 质检类型代码
 * @returns {string} - CSS类名
 */
getQualityCheckTypeClass(type) {
    const classMap = {
        0: 'badge badge-info',      // 蓝色 - 需质检
        1: 'badge badge-success',   // 绿色 - 免检
        2: 'badge badge-warning'    // 橙色 - 已预检
    };
    return classMap[type] || 'badge';
}

/**
 * 验证质检类型值是否有效
 * @param {number} type - 待验证的值
 * @returns {boolean} - 是否有效
 */
isValidQualityCheckType(type) {
    return [0, 1, 2].includes(parseInt(type));
}
/**
 * 根据ID获取单个库存记录
 * @param {number} id - 库存记录ID
 * @returns {Promise<Object>} - 库存记录详情（含lock_status、region_id等核心字段）
 */
async getInventoryItem(id) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的库存记录ID（必须为数字）');
    }
    return this.get(`/api/inventory/${id}`);
}

/**
 * 根据库存编号获取详情
 * @param {string} inventoryCode - 库存编号（支持多种格式：S-AB-A-A-001 或 INV-XXXXXXXXXX）
 * @returns {Promise<Object>} - 库存记录详情
 */
async getInventoryByCode(inventoryCode) {
    if (!inventoryCode || typeof inventoryCode !== 'string' || inventoryCode.trim() === '') {
        throw new Error('请传入有效的库存编号');
    }
    return this.get(`/api/inventory/code/${inventoryCode}`);
}

/**
 * 创建库存记录（入库）
 * @param {Object} inventoryData - 库存数据
 * @param {string} inventoryData.sku_code - SKU编号（必填）
 * @param {number} inventoryData.region_id - 地域ID（必填，需在地域列表中存在）
 * @param {number} [inventoryData.category_id] - 分类ID（适配3级分类，可选，优先从SKU继承）
 * @param {string} [inventoryData.location] - 库位（可选，如"A1-01-03"）
 * @param {number} inventoryData.received_qty - 入库数量（必填，>0）
 * @param {string} [inventoryData.po_code] - 采购单号（可选，关联采购单）
 * @param {string} [inventoryData.notes] - 备注（可选）
 * @returns {Promise<Object>} - 创建结果（含id、inventory_code）
 */
async createInventoryItem(inventoryData) {
    // 1. 基础必填项校验（SKU编号现在为可选项）
    if (!inventoryData.region_id || isNaN(Number(inventoryData.region_id))) {
        throw new Error('地域ID（region_id）为必填项（数字类型）');
    }
    if (!inventoryData.received_qty || inventoryData.received_qty <= 0 || isNaN(Number(inventoryData.received_qty))) {
        throw new Error('入库数量必须为大于0的数字');
    }

    // 2. 地域合法性前置校验（调用地域API确认存在）
    const regionId = parseInt(inventoryData.region_id);
    const regions = await this.getRegions(); // 复用地域API
    const regionExists = regions.some(region => region.id === regionId);
    if (!regionExists) {
        throw new Error(`地域ID ${regionId} 不存在，请先在地域模块创建`);
    }

    // 3. 构造请求数据（SKU编号可选）
    const data = {
        region_id: regionId,
        received_qty: parseInt(inventoryData.received_qty),
        lock_status: 0 // 默认为未锁定状态
    };
    
    // 只有当SKU编号存在且不为空时才添加
    if (inventoryData.sku_code && typeof inventoryData.sku_code === 'string' && inventoryData.sku_code.trim()) {
        data.sku_code = inventoryData.sku_code.trim();
    }

    // 4. 可选字段处理
    if (inventoryData.qc_type !== undefined && inventoryData.qc_type !== null) {
        const qcType = parseInt(inventoryData.qc_type);
        if (![0, 1, 2].includes(qcType)) {
            throw new Error('无效的质检类型，只允许 0(仓库质检)/1(免检)/2(预检)');
        }
        data.qc_type = qcType;
    } else {
        data.qc_type = 0; // 默认为仓库质检
    }
    if (inventoryData.category_id !== undefined && inventoryData.category_id !== '' && inventoryData.category_id !== null) {
        data.category_id = parseInt(inventoryData.category_id);
    }
    if (inventoryData.location) data.location = inventoryData.location.trim();
    if (inventoryData.po_code) data.po_code = inventoryData.po_code.trim();
    if (inventoryData.notes) data.notes = inventoryData.notes.trim();
if (inventoryData.received_by) data.received_by = inventoryData.received_by.trim();
if (inventoryData.item_name) data.item_name = inventoryData.item_name.trim();

return this.post('/api/inventory', data);
}

/**
 * 更新库存记录（仅允许更新库位、地域和备注）
 * @param {number} id - 库存记录ID
 * @param {Object} updateData - 待更新的字段
 * @param {string} [updateData.location] - 库位信息（如"A1-01-03"）
 * @param {number} [updateData.region_id] - 地域ID（需重新校验合法性）
 * @param {string} [updateData.notes] - 备注
 * @returns {Promise<Object>} - 更新结果
 */
async updateInventoryItem(id, updateData) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的库存记录ID');
    }

    // 1. 锁定状态校验（锁定2级禁止更新）
    const inventoryItem = await this.getInventoryItem(id);
    if (inventoryItem.lock_status === 2) {
        throw new Error('该库存记录已锁定2级（禁止更改删除），无法更新');
    }

    // 2. 地域变更时重新校验合法性
    const data = {};
    if (updateData.region_id !== undefined && updateData.region_id !== '' && updateData.region_id !== null) {
        const newRegionId = parseInt(updateData.region_id);
        const regions = await this.getRegions();
        const regionExists = regions.some(region => region.id === newRegionId);
        if (!regionExists) {
            throw new Error(`新地域ID ${newRegionId} 不存在，更新失败`);
        }
        data.region_id = newRegionId;
    }

    // 3. 其他允许更新的字段
    if (updateData.location !== undefined) data.location = updateData.location.trim() || null;
    if (updateData.notes !== undefined) data.notes = updateData.notes.trim() || null;

    // 4. 无更新内容时直接返回成功
    if (Object.keys(data).length === 0) {
        return { success: true, message: '无更新内容' };
    }

    return this.put(`/api/inventory/${id}`, data);
}

/**
 * 删除库存记录
 * @param {number} id - 库存记录ID
 * @returns {Promise<Object>} - 删除结果
 */
async deleteInventoryItem(id) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的库存记录ID');
    }

    // 1. 前置校验：锁定状态和库存数量
    const inventoryItem = await this.getInventoryItem(id);
    
    // 锁定状态校验（锁定1级及以上禁止删除）
    if (inventoryItem.lock_status >= 1) {
        throw new Error(`${this.getLockStatusText(inventoryItem.lock_status)}，禁止删除`);
    }
    
    // 库存数量校验（非空库存禁止删除）
    if (inventoryItem.current_qty > 0) {
        throw new Error(`当前库存数量为 ${inventoryItem.current_qty}，不为空，禁止删除`);
    }

    return this.delete(`/api/inventory/${id}`);
}

/**
 * 获取库存统计信息（含锁定状态统计）
 * @param {Object} [params] - 统计参数
 * @param {string} [params.sku_code] - 按SKU统计
 * @param {number} [params.category_id] - 按分类统计（适配3级分类）
 * @param {number} [params.region_id] - 按地域统计
 * @returns {Promise<Object>} - 库存统计数据（total_batches, total_current_qty等）
 */
async getInventoryStats(params = {}) {
    const queryParams = {};
    if (params.sku_code) queryParams.sku_code = params.sku_code;
    if (params.category_id) queryParams.category_id = parseInt(params.category_id);
    if (params.region_id) queryParams.region_id = parseInt(params.region_id);
    if (params.qc_type !== undefined && params.qc_type !== null) {
        queryParams.qc_type = parseInt(params.qc_type);
    }
    return this.get('/api/inventory/stats', queryParams);
}

/**
 * 按SKU汇总库存
 * @param {Object} [params] - 筛选参数
 * @param {number} [params.category_id] - 分类筛选（适配3级分类）
 * @param {boolean} [params.has_stock] - 是否只显示有库存的SKU
 * @param {number} [params.lock_status] - 按锁定状态筛选
 * @returns {Promise<Object>} - 按SKU汇总的库存数据
 */
async getInventorySummaryBySku(params = {}) {
    const queryParams = {};
    if (params.category_id) queryParams.category_id = parseInt(params.category_id);
    if (params.has_stock !== undefined) queryParams.has_stock = params.has_stock;
    if (params.lock_status !== undefined) queryParams.lock_status = parseInt(params.lock_status);
    
    return this.get('/api/inventory/summary/sku', queryParams);
}

/**
 * 获取低库存预警列表
 * @param {Object} [params] - 筛选参数
 * @param {number} [params.threshold=10] - 库存阈值
 * @param {number} [params.category_id] - 分类筛选（适配3级分类）
 * @param {number} [params.region_id] - 地域筛选
 * @returns {Promise<Object>} - 低库存预警数据
 */
async getLowStockItems(params = {}) {
    const queryParams = {
        threshold: params.threshold !== undefined ? parseInt(params.threshold) : 10
    };
    if (params.category_id) queryParams.category_id = parseInt(params.category_id);
    if (params.region_id) queryParams.region_id = parseInt(params.region_id);
    
    return this.get('/api/inventory/low-stock', queryParams);
}

/**
 * 根据采购单获取库存记录
 * @param {string} poCode - 采购单编号（格式：POXXXXXXXXXX）
 * @returns {Promise<Object>} - 采购单关联的库存记录
 */
async getInventoryByPo(poCode) {
    if (!poCode || typeof poCode !== 'string' || !/^PO\d{10}$/.test(poCode)) {
        throw new Error('请传入有效的采购单号（格式：POXXXXXXXXXX）');
    }
    return this.get(`/api/inventory/by-po/${poCode}`);
}

/**
 * 库存出库（调整数量）
 * @param {number} id - 库存记录ID
 * @param {Object} data - 出库数据
 * @param {number} data.outbound_qty - 出库数量（必须>0且<=当前库存）
 * @param {string} data.applicant - 申请人（必填）
 * @param {string} [data.executor] - 使用者（可选）
 * @param {string} [data.notes] - 出库备注（可选）
 * @returns {Promise<Object>} - 出库结果（含剩余库存、出库单号）
 */
async updateInventoryQty(id, data) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的库存记录ID');
    }
    
    // 1. 出库参数校验
    if (!data.outbound_qty || data.outbound_qty <= 0 || isNaN(Number(data.outbound_qty))) {
        throw new Error('出库数量必须为大于0的数字');
    }
    if (!data.applicant || typeof data.applicant !== 'string' || data.applicant.trim() === '') {
        throw new Error('申请人为必填项（非空字符串）');
    }

    // 2. 库存状态校验
    const inventoryItem = await this.getInventoryItem(id);
    
    // 锁定状态校验（锁定2级禁止出库）
    if (inventoryItem.lock_status === 2) {
        throw new Error('该库存记录已锁定2级（禁止更改删除），无法出库');
    }
    
    // 库存数量校验（出库数量不能超过当前库存）
    const outboundQty = parseInt(data.outbound_qty);
    if (outboundQty > inventoryItem.current_qty) {
        throw new Error(`出库数量(${outboundQty})超过当前库存(${inventoryItem.current_qty})，操作失败`);
    }

    // 3. 构造请求数据
    const requestData = {
        outbound_qty: outboundQty,
        applicant: data.applicant.trim(),
        notes: data.notes ? data.notes.trim() : null
    };
    if (data.executor) requestData.executor = data.executor.trim();

    // 4. 首次出库自动锁定1级（当前库存 = 入库数量时视为首次出库）
    if (inventoryItem.current_qty === inventoryItem.received_qty) {
        requestData.auto_lock = 1; // 标记为首次出库
        // 同步更新锁定状态（附带原因）
        await this.updateInventoryLockStatus(id, 1, '首次出库自动锁定');
    }

    return this.patch(`/api/inventory/${id}/qty`, requestData);
}

/**
 * 更新库存记录锁定状态
 * @param {number} id - 库存记录ID
 * @param {number} lockStatus - 锁定状态（0=未锁定，1=锁定1级，2=锁定2级）
 * @param {string} [reason] - 修改原因（可选，锁定时建议必填）
 * @returns {Promise<Object>} - 更新结果
 */
async updateInventoryLockStatus(id, lockStatus, reason) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的库存记录ID');
    }
    
    // 锁定状态合法性校验
    const validLockStatus = [0, 1, 2];
    if (!validLockStatus.includes(lockStatus)) {
        throw new Error(`无效的锁定状态，只允许 0(未锁定)/1(锁定1级)/2(锁定2级)`);
    }

    // 锁定原因校验（锁定时建议提供原因）
    if (lockStatus > 0 && (!reason || reason.trim() === '')) {
        console.warn('警告：锁定库存时未提供原因，建议补充以追溯操作');
    }

    return this.put(`/api/inventory/${id}/lock-status`, {
        lock_status: lockStatus,
        reason: reason ? reason.trim() : ''
    });
}

/**
 * 批量更新库存锁定状态
 * @param {Array<number>} ids - 库存记录ID数组
 * @param {number} lockStatus - 锁定状态（0=未锁定，1=锁定1级，2=锁定2级）
 * @param {string} [reason] - 修改原因（批量操作建议必填）
 * @returns {Promise<Object>} - 批量更新结果（含成功/失败ID列表）
 */
async batchUpdateInventoryLockStatus(ids, lockStatus, reason) {
    // 参数合法性校验
    if (!Array.isArray(ids) || ids.length === 0 || ids.some(id => isNaN(Number(id)))) {
        throw new Error('请传入有效的库存记录ID数组（元素必须为数字）');
    }
    const validLockStatus = [0, 1, 2];
    if (!validLockStatus.includes(lockStatus)) {
        throw new Error(`无效的锁定状态，只允许 0(未锁定)/1(锁定1级)/2(锁定2级)`);
    }
    if (lockStatus > 0 && (!reason || reason.trim() === '')) {
        throw new Error('批量锁定库存时，修改原因为必填项');
    }

    // 去重处理
    const uniqueIds = [...new Set(ids.map(Number))];

    return this.put('/api/inventory/batch/lock-status', {
        ids: uniqueIds,
        lock_status: lockStatus,
        reason: reason ? reason.trim() : ''
    });
}

/**
 * 辅助方法：获取锁定状态文本描述
 * @param {number} status - 锁定状态值
 * @returns {string} - 状态描述文本
 */
getLockStatusText(status) {
    const statusMap = {
        0: '未锁定',
        1: '锁定1级(禁止删除)',
        2: '锁定2级(禁止更改删除)'
    };
    return statusMap[status] || '未知状态';
}



// ==================== 出库相关 API（完整适配最新接口文档） ====================

/**
 * 出库服务健康检查
 * @returns {Promise<string>} - 健康状态（返回 "outbound service ok"）
 */
async outboundHealthCheck() {
    const response = await fetch(`${this.baseURL}/api/outbound/health`);
    if (!response.ok) {
        throw new Error(`出库服务健康检查失败: ${response.statusText}`);
    }
    return response.text();
}

/**
 * 获取出库列表（分页+多条件筛选）
 * @param {Object} [filters] - 筛选参数
 * @param {string} [filters.inventory_code] - 库存批次编号筛选
 * @param {string} [filters.applicant] - 申请人筛选
 * @param {string} [filters.executor] - 使用者筛选
 * @param {string} [filters.keyword] - 关键词搜索（匹配 out_code 或 notes）
 * @param {string} [filters.start_date] - 出库开始日期 (YYYY-MM-DD)
 * @param {string} [filters.end_date] - 出库结束日期 (YYYY-MM-DD)
 * @param {number} [filters.page=1] - 页码（默认1）
 * @param {number} [filters.page_size=20] - 每页数量（默认20）
 * @returns {Promise<Object>} - 分页结果（含 items、total、page、total_pages 等）
 */
async getOutboundList(filters = {}) {
    const params = {};
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

    // 参数格式校验
    if (filters.start_date && !dateRegex.test(filters.start_date)) {
        throw new Error('开始日期格式错误，需为 YYYY-MM-DD');
    }
    if (filters.end_date && !dateRegex.test(filters.end_date)) {
        throw new Error('结束日期格式错误，需为 YYYY-MM-DD');
    }

    // 组装筛选参数（仅传递有效参数）
    if (filters.inventory_code) params.inventory_code = filters.inventory_code.trim();
    if (filters.applicant) params.applicant = filters.applicant.trim();
    if (filters.executor) params.executor = filters.executor.trim();
    if (filters.keyword) params.keyword = filters.keyword.trim();
    if (filters.start_date) params.start_date = filters.start_date;
    if (filters.end_date) params.end_date = filters.end_date;

    // 分页参数（限制合法范围）
    params.page = filters.page ? Math.max(1, parseInt(filters.page)) : 1;
    params.page_size = filters.page_size ? Math.max(10, Math.min(100, parseInt(filters.page_size))) : 20;

    return this.get('/api/outbound', params);
}

/**
 * 根据ID获取出库详情
 * @param {number} id - 出库记录ID
 * @returns {Promise<Object>} - 出库详情（含 out_code、inventory_code 等完整字段）
 * @throws {Error} - 记录不存在时抛出 404 相关错误
 */
async getOutboundDetail(id) {
    if (!id || typeof id !== 'string' || id.trim() === '') {
        throw new Error('请传入有效的出库记录ID（必须为字符串）');
    }
    return this.get(`/api/outbound/${id}`);
}

/**
 * 根据出库单号获取详情
 * @param {string} out_code - 出库单编号（格式：OUTYYYYMMDDNNNNNN）
 * @returns {Promise<Object>} - 出库详情
 */
async getOutboundByCode(out_code) {
    if (!out_code || typeof out_code !== 'string' || !/^OUT\d{14}$/.test(out_code)) {
        throw new Error('请传入有效的出库单号（格式：OUT+8位年月日+6位序号，共14位字符）');
    }
    return this.get(`/api/outbound/code/${out_code}`);
}

/**
 * 根据库存批次编号获取所有出库记录
 * @param {string} inventory_code - 库存批次编号
 * @returns {Promise<Object>} - 出库记录集合（含 total_records、total_quantity 统计信息）
 */
async getOutboundsByInventoryCode(inventory_code) {
    if (!inventory_code || typeof inventory_code !== 'string') {
        throw new Error('请传入有效的库存批次编号');
    }
    return this.get(`/api/outbound/by-inventory/${inventory_code}`);
}

/**
 * 创建出库记录（支持按SKU自动分配批次）
 * @param {Object} outboundData - 出库数据
 * @param {string} outboundData.sku_code - SKU编码（必填，不传inventory_code时用于自动分配批次）
 * @param {string} [outboundData.inventory_code] - 库存批次编号（可选，精确控制时使用）
 * @param {number} outboundData.quantity - 出库数量（必填，>0，且不超过当前库存）
 * @param {string} outboundData.applicant - 申请人（必填）
 * @param {string} [outboundData.executor] - 使用者（可选，默认同申请人）
 * @param {string} [outboundData.notes] - 备注（可选）
 * @returns {Promise<Object>} - 创建结果（含 id、out_code、remaining_qty、auto_selected 等）
 * @description 支持两种模式：
 *   1. 自动分配模式：只传 sku_code，后端按FIFO自动选择库存批次
 *   2. 精确控制模式：同时传 sku_code 和 inventory_code，验证指定批次后出库
 */
async createOutbound(outboundData) {
    // 核心参数校验：必须提供 SKU 编码
    if (!outboundData.sku_code || typeof outboundData.sku_code !== 'string') {
        throw new Error('SKU编码（sku_code）为必填项');
    }
    
    // 校验出库数量
    const quantity = Number(outboundData.quantity);
    if (isNaN(quantity) || quantity <= 0 || !Number.isInteger(quantity)) {
        throw new Error('出库数量必须为大于0的整数');
    }
    
    // 校验申请人
    if (!outboundData.applicant || outboundData.applicant.trim() === '') {
        throw new Error('申请人为必填项');
    }

    // 构造请求体
    const data = {
        sku_code: outboundData.sku_code.trim(),
        quantity: quantity,
        applicant: outboundData.applicant.trim()
    };

    // 可选字段：库存批次（精确控制时传入）
    if (outboundData.inventory_code && typeof outboundData.inventory_code === 'string') {
        data.inventory_code = outboundData.inventory_code.trim();
    }
    
    // 其他可选字段
    if (outboundData.executor) data.executor = outboundData.executor.trim();
    if (outboundData.notes) data.notes = outboundData.notes.trim();

    console.log('[API] 创建出库请求数据:', data);

    return this.post('/api/outbound', data);
}
/**
 * 更新出库记录
 * @param {number} id - 出库记录ID
 * @param {Object} updateData - 待更新的字段
 * @param {number} [updateData.quantity] - 出库数量（>0的整数）
 * @param {string} [updateData.applicant] - 申请人
 * @param {string} [updateData.executor] - 使用者
 * @param {string} [updateData.notes] - 备注
 * @returns {Promise<Object>} - 更新结果
 * @warning 不允许修改库存批次编号（inventory_code），修改数量会同步调整库存
 */
async updateOutbound(id, updateData) {
    if (!id || isNaN(Number(id))) {
        throw new Error('请传入有效的出库记录ID');
    }

    const data = {};
    // 仅允许更新非核心字段，避免影响库存关联
    if (updateData.quantity !== undefined) {
        const quantity = Number(updateData.quantity);
        if (isNaN(quantity) || quantity <= 0 || !Number.isInteger(quantity)) {
            throw new Error('出库数量必须为大于0的整数');
        }
        data.quantity = quantity;
    }
    if (updateData.applicant) data.applicant = updateData.applicant.trim();
    if (updateData.executor) data.executor = updateData.executor.trim();
    if (updateData.notes !== undefined) data.notes = updateData.notes.trim() || '';

    // 禁止修改库存批次编号（核心关联字段）
    if (updateData.inventory_code) {
        console.warn('警告：出库记录创建后不允许修改库存批次编号，该字段将被忽略');
    }

    return this.put(`/api/outbound/${id}`, data);
}

/**
 * 删除出库记录（谨慎操作）
 * @param {number} id - 出库记录ID
 * @returns {Promise<Object>} - 删除结果（含 deleted 详情）
 * @warning 删除后不会恢复库存，仅建议删除错误创建的记录
 */
async deleteOutbound(id) {
    if (!id || typeof id !== 'string' || id.trim() === '') {
        throw new Error('请传入有效的出库记录ID');
    }
    // 风险提示（与接口文档"谨慎操作"规则一致）
    console.warn('⚠️  警告：删除出库记录不会恢复库存，仅删除错误创建的记录！');
    return this.delete(`/api/outbound/${id}`);
}

/**
 * 获取出库统计信息
 * @param {Object} [params] - 统计参数
 * @param {string} [params.start_date] - 统计开始日期 (YYYY-MM-DD)
 * @param {string} [params.end_date] - 统计结束日期 (YYYY-MM-DD)
 * @param {string} [params.applicant] - 按申请人统计（可选）
 * @returns {Promise<Object>} - 统计数据（含 total_records、total_quantity、unique_applicants 等）
 */
async getOutboundStats(params = {}) {
    const queryParams = {};
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

    // 日期格式校验
    if (params.start_date && !dateRegex.test(params.start_date)) {
        throw new Error('开始日期格式错误，需为 YYYY-MM-DD');
    }
    if (params.end_date && !dateRegex.test(params.end_date)) {
        throw new Error('结束日期格式错误，需为 YYYY-MM-DD');
    }

    // 组装统计参数
    if (params.start_date) queryParams.start_date = params.start_date;
    if (params.end_date) queryParams.end_date = params.end_date;
    if (params.applicant) queryParams.applicant = params.applicant.trim();

    return this.get('/api/outbound/stats', queryParams);
}

    
    // ==================== 辅助方法 ====================

    /**
     * 获取所有分类（用于下拉选择）
     * @returns {Promise<Array>} - 分类选项列表
     */
    async getCategoriesForSelect() {
        try {
            const categories = await this.getCategories();
            return categories.map(cat => ({
                value: cat.id,
                label: `${cat.name} (${cat.full_symbol})`,
                level_code: cat.level_code,
                parent_id: cat.parent_id
            }));
        } catch (error) {
            console.error('获取分类选项失败:', error);
            return [];
        }
    }

    /**
     * 根据层级获取可选的父分类
     * @param {number} levelCode - 当前层级代码
     * @returns {Promise<Array>} - 可选的父分类列表
     */
    async getParentCategoriesForLevel(levelCode) {
        try {
            let parentLevelCode;
            switch (parseInt(levelCode)) {
                case 21:
                    parentLevelCode = null;
                    break;
                case 22:
                    parentLevelCode = 21;
                    break;
                case 30:
                    parentLevelCode = 22;
                    break;
                default:
                    return []; // 一级分类没有父分类
            }
            
            const categories = await this.getCategories({ level_code: parentLevelCode });
            return categories.map(cat => ({
                value: cat.id,
                label: `${cat.name} (${cat.full_symbol})`,
                level_code: cat.level_code
            }));
        } catch (error) {
            console.error('获取父分类选项失败:', error);
            return [];
        }
    }

    /**
     * 验证层级关系
     * @param {number} levelCode - 层级代码
     * @param {number} parentId - 父分类ID
     * @returns {Promise<boolean>} - 是否有效
     */
    async validateLevelRelation(levelCode, parentId) {
        if (!parentId) {
            return parseInt(levelCode) === 10; // 只有一级分类可以没有父分类
        }
        
        try {
            const parent = await this.getCategory(parentId);
            const validRelations = {
                10: [21],
                21: [22],
                22: [30]
            };
            
            return validRelations[parent.level_code]?.includes(parseInt(levelCode)) || false;
        } catch (error) {
            console.error('验证层级关系失败:', error);
            return false;
        }
    }

    // ==================== 图片管理 API ====================

    /**
     * 上传图片
     * @param {File} file - 图片文件
     * @param {string} entityType - 实体类型 (sku, purchase_order, inventory, outbound, region, category)
     * @param {number} entityId - 实体ID（数据库主键ID）
     * @param {number} isPrimary - 是否主图 (0=否, 1=是)
     * @param {string} description - 图片描述（可选）
     * @returns {Promise<Object>} - 上传结果 {id, image_code, url, thumbnail_url}
     */
    async uploadImage(file, entityType, entityId, isPrimary = 0, description = '') {
        if (!file || !(file instanceof File)) {
            throw new Error('请选择有效的图片文件');
        }
        if (!entityType || !['sku', 'purchase_order', 'inventory', 'outbound', 'region', 'category'].includes(entityType)) {
            throw new Error('实体类型无效');
        }
        if (!entityId || isNaN(Number(entityId))) {
            throw new Error('实体ID无效');
        }

        const formData = new FormData();
        formData.append('file', file);
        formData.append('entity_type', entityType);
        formData.append('entity_id', entityId.toString());
        formData.append('is_primary', isPrimary.toString());
        if (description) {
            formData.append('description', description);
        }

        const url = `${this.baseURL}/api/images/upload`;
        
        try {
            if (this.enableLogging) {
                console.log(`[API] POST ${url}`, {
                    file: file.name,
                    entityType,
                    entityId,
                    isPrimary,
                    description
                });
            }

            const response = await fetch(url, {
                method: 'POST',
                body: formData
                // 注意：不设置Content-Type，让浏览器自动设置multipart/form-data边界
            });

            if (!response.ok) {
                let errorMessage = `HTTP ${response.status}: ${response.statusText}`;
                try {
                    const errorData = await response.json();
                    if (errorData.error) {
                        errorMessage = errorData.error;
                    }
                } catch (e) {
                    // 无法解析错误响应
                }
                throw new Error(errorMessage);
            }

            const data = await response.json();
            if (this.enableLogging) {
                console.log(`[API] Response:`, data);
            }
            return data;
        } catch (error) {
            console.error(`[API] Error:`, error);
            throw error;
        }
    }

    /**
     * 批量上传图片
     * @param {FileList|Array<File>} files - 图片文件列表
     * @param {string} entityType - 实体类型
     * @param {number} entityId - 实体ID
     * @param {string} description - 图片描述（可选）
     * @returns {Promise<Object>} - 上传结果 {success_count, fail_count, results}
     */
    async batchUploadImages(files, entityType, entityId, description = '') {
        if (!files || files.length === 0) {
            throw new Error('请选择至少一张图片');
        }
        if (!entityType || !['sku', 'purchase_order', 'inventory', 'outbound', 'region', 'category'].includes(entityType)) {
            throw new Error('实体类型无效');
        }
        if (!entityId || isNaN(Number(entityId))) {
            throw new Error('实体ID无效');
        }

        const formData = new FormData();
        
        // 添加多个文件
        Array.from(files).forEach(file => {
            formData.append('files', file);
        });
        
        formData.append('entity_type', entityType);
        formData.append('entity_id', entityId.toString());
        if (description) {
            formData.append('description', description);
        }

        const url = `${this.baseURL}/api/images/batch-upload`;
        
        try {
            if (this.enableLogging) {
                console.log(`[API] POST ${url}`, {
                    fileCount: files.length,
                    entityType,
                    entityId,
                    description
                });
            }

            const response = await fetch(url, {
                method: 'POST',
                body: formData
            });

            if (!response.ok) {
                let errorMessage = `HTTP ${response.status}: ${response.statusText}`;
                try {
                    const errorData = await response.json();
                    if (errorData.error) {
                        errorMessage = errorData.error;
                    }
                } catch (e) {
                    // 无法解析错误响应
                }
                throw new Error(errorMessage);
            }

            const data = await response.json();
            if (this.enableLogging) {
                console.log(`[API] Response:`, data);
            }
            return data;
        } catch (error) {
            console.error(`[API] Error:`, error);
            throw error;
        }
    }

    /**
     * 查询实体图片列表
     * @param {string} entityType - 实体类型
     * @param {number} entityId - 实体ID
     * @param {boolean} primaryOnly - 是否只返回主图（默认false）
     * @returns {Promise<Object>} - 图片列表 {items, total}
     */
    async getEntityImages(entityType, entityId, primaryOnly = false) {
        if (!entityType || !entityId) {
            throw new Error('实体类型和ID不能为空');
        }

        const params = {};
        if (primaryOnly) {
            params.primary_only = 'true';
        }

        return this.get(`/api/images/entity/${entityType}/${entityId}`, params);
    }

    /**
     * 删除图片（软删除）
     * @param {number} imageId - 图片ID
     * @returns {Promise<Object>} - 删除结果 {message, id}
     */
    async deleteImage(imageId) {
        if (!imageId || isNaN(Number(imageId))) {
            throw new Error('图片ID无效');
        }
        return this.delete(`/api/images/${imageId}`);
    }

    /**
     * 设置主图
     * @param {number} imageId - 图片ID
     * @param {string} entityType - 实体类型
     * @param {number} entityId - 实体ID
     * @returns {Promise<Object>} - 设置结果 {message, id}
     */
    async setPrimaryImage(imageId, entityType, entityId) {
        if (!imageId || isNaN(Number(imageId))) {
            throw new Error('图片ID无效');
        }
        if (!entityType || !entityId) {
            throw new Error('实体类型和ID不能为空');
        }

        return this.put(`/api/images/${imageId}/set-primary`, {
            entity_type: entityType,
            entity_id: entityId
        });
    }

    /**
     * 图片排序
     * @param {string} entityType - 实体类型
     * @param {number} entityId - 实体ID
     * @param {Array<{id: number, sort_order: number}>} orders - 排序数组
     * @returns {Promise<Object>} - 排序结果 {message, count}
     */
    async reorderImages(entityType, entityId, orders) {
        if (!entityType || !entityId) {
            throw new Error('实体类型和ID不能为空');
        }
        if (!Array.isArray(orders) || orders.length === 0) {
            throw new Error('排序数组不能为空');
        }

        return this.put('/api/images/reorder', {
            entity_type: entityType,
            entity_id: entityId,
            orders: orders
        });
    }
}

// 创建全局 API 客户端实例
window.apiClient = new ApiClient();

// 导出供其他模块使用
if (typeof module !== 'undefined' && module.exports) {
    module.exports = ApiClient;
}