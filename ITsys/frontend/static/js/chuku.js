class OutboundManager {
  constructor() {
    this.outbounds = [];
    this.currentPage = 1;
    this.pageSize = 20;
    this.categories = [];
    this.skuCatalog = [];
    this.currentEditId = null;
    this.allOutbounds = []; 
    this.currentDeleteId = null;
    this.imageUploadComponent = null; // 图片上传组件实例
    this.initTableEventDelegation();
    this.init();
  }

  async init() {
    this.bindEvents();
    await this.loadCategories();
    await this.loadSkuCatalog();
    this.initAutocomplete();
    this.applyFilters();
    await this.fillApplicantFromFeishu();
  }

  /**
   * 从飞书获取当前用户信息并填充申请人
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
          console.log('获取到的用户信息:', JSON.stringify(userInfo));
          userName = userInfo?.name || userInfo?.userName || userInfo?.data?.name || userInfo?.data?.user_name || '';
          console.log('解析后的用户名:', userName);
        } else {
          console.warn('getFeishuUserInfo 函数不存在');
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
    
    console.log('最终获取到的用户名:', userName);
    
    const applicantInput = document.getElementById('outboundApplicant');
    const userInput = document.getElementById('outboundUser');
    
    console.log('申请人输入框:', applicantInput ? '存在' : '不存在');
    console.log('使用者输入框:', userInput ? '存在' : '不存在');
    
    if (userName) {
      // 填充申请人
      if (applicantInput) {
        applicantInput.value = userName;
        console.log('已自动填充申请人:', userName);
        // 手机端自动填充后设为只读
        if (window.innerWidth <= 768) {
          applicantInput.setAttribute('readonly', 'readonly');
          applicantInput.style.backgroundColor = '#f5f5f5';
        }
      }
      
      // 自动填充使用者
      if (userInput) {
        userInput.value = userName;
        console.log('已自动填充使用者:', userName);
      }
    } else {
      console.warn('未能获取到飞书用户名');
    }
  }

  bindEvents() {
    // 头部按钮
    document.getElementById('createOutboundBtn').addEventListener('click', () => this.showAddModal());
    document.getElementById('refreshOutboundBtn').addEventListener('click', () => this.resetFiltersAndRefresh());
    // document.getElementById('showStatsBtn').addEventListener('click', () => this.openStatsModal());
    document.getElementById('previewTableBtn')
        .addEventListener('click', async () => await this.openPreviewModal());
    
    // 扫码按钮 - 出库扫SKU码
    document.getElementById('scanSkuCodeBtn')?.addEventListener('click', () => this.scanSkuCode());
    // 筛选 - 简化为综合搜索框
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.addEventListener('input', () => this.applyFilters());
    
    const startDateFilter = document.getElementById('startDateFilter');
    if (startDateFilter) startDateFilter.addEventListener('change', () => this.applyFilters());
    
    const endDateFilter = document.getElementById('endDateFilter');
    if (endDateFilter) endDateFilter.addEventListener('change', () => this.applyFilters());
    // 分页
    document.getElementById('prevPageBtn').addEventListener('click', () => this.prevPage());
    document.getElementById('nextPageBtn').addEventListener('click', () => this.nextPage());
    document.getElementById('pageSizeSelect').addEventListener('change', (e) => {
      this.pageSize = parseInt(e.target.value);
      this.currentPage = 1;
      this.applyFilters();
    });
    // 模态框
    document.getElementById('outboundForm').addEventListener('submit', (e) => this.handleSubmit(e));
    document.getElementById('confirmDeleteBtn').addEventListener('click', () => this.confirmDelete());
    document.getElementById('refreshStatsBtn').addEventListener('click', () => this.loadStats());
    
    // 申请人变化时自动填充使用者
    const applicantInput = document.getElementById('outboundApplicant');
    if (applicantInput) {
        applicantInput.addEventListener('change', () => {
            const userInput = document.getElementById('outboundUser');
            if (userInput && !userInput.dataset.manualEdited) {
                userInput.value = applicantInput.value;
            }
        });
    }
    // 标记使用者是否被手动修改
    const userInput = document.getElementById('outboundUser');
    if (userInput) {
        userInput.addEventListener('input', () => {
            userInput.dataset.manualEdited = 'true';
        });
    }
    // 键盘
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeModal();
        this.closeDetailModal();
        this.closeDeleteModal();
        this.closeStatsModal();
      }
    });
  }

  async loadCategories() {
    try {
      this.categories = await apiClient.getCategories();
    } catch (e) {
      console.error('加载分类失败:', e);
      this.categories = [];
    }
  }

  async loadSkuCatalog() {
    try {
      const res = await apiClient.getSkuList({ page: 1, page_size: 1000 });
      this.skuCatalog = res.items || [];
      console.log('出库模块 SKU 目录加载完成:', this.skuCatalog.length);
    } catch (e) {
      console.error('出库模块加载 SKU 目录失败:', e);
      this.skuCatalog = [];
    }
  }

  getSkuInfo(skuId) {
    if (!skuId) return null;
    return this.skuCatalog.find(sku => sku.id === skuId);
  }

  async loadOutbounds(params = {}) {
    try {
        this.showLoading(true);
        const query = { page: 1, page_size: 9999, ...params };
        const res = await apiClient.getOutboundList(query);
        
        // 关键检查：确保每个记录都有 id
        this.allOutbounds = (res.items || []).map(item => ({
            ...item,
            id: item.id // 现在是字符串
        })).filter(item => item.id); // 过滤掉没有id的
        
        // console.log('加载的出库记录:', this.allOutbounds.map(r => ({id: r.id, code: r.out_code})));
        
        await Promise.all(this.allOutbounds.map(r => this.fillSkuInfo(r)));
        this.doFrontFilter();
        this.showLoading(false);
    } catch (e) {
        this.showLoading(false);
        this.showToast(`加载出库列表失败: ${e.message}`, 'error');
    }
}
async renderTable() {
    const tbody = document.getElementById('outboundTableBody');
    if (!tbody) return;

    if (!this.outbounds.length) {
        tbody.innerHTML = `<tr><td colspan="12" class="text-center text-muted">暂无数据</td></tr>`;
        return;
    }

    await this.loadPrimaryImagesForOutbounds();

    // ✅ 直接使用 fillSkuInfo 填充好的数据，不再查询库存
    const rows = this.outbounds.map((r) => {
        if (!r.id) {
            console.error('记录缺少ID:', r);
            return '';
        }
        
        const skuCode = r.sku_code || '-';
        const skuName = r.sku_name ? this.escapeHtml(r.sku_name) : '-';

        return `
            <tr data-id="${r.id}">
                <td>${r.id}</td>
                <td><span class="code">${this.escapeHtml(r.out_code)}</span></td>
                <td class="image-cell">${this.renderPrimaryImageCell(r)}</td>
                <td><span class="code">${this.escapeHtml(r.inventory_code)}</span></td>
                <td><span class="code">${skuCode}</span></td>
                <td>${skuName}</td>
                <td>${r.quantity}</td>
                <td>${this.escapeHtml(r.applicant)}</td>
                <td>${this.escapeHtml(r.executor || r.user || '-')}</td>
                <td>${this.formatDateTime(r.out_at)}</td>
                <td>${this.escapeHtml(r.notes || '-')}</td>
                <td>
                    <div class="action-buttons">
                        <button class="action-btn btn-view" data-action="view" data-id="${r.id}" title="查看">
                            <i class="fas fa-eye"></i>
                        </button>
                        <button class="action-btn btn-delete" data-action="delete" data-id="${r.id}" title="删除">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    });

    tbody.innerHTML = rows.join('');
}
  applyFilters() {
    const params = {};
    const validKeys = ['keyword', 'start_date', 'end_date', 'inventory_code', 'applicant', 'user'];
    const add = (k, v) => {
      if (v && validKeys.includes(k)) params[k] = v;
    };



    this.currentPage = 1;
    this.loadOutbounds(params);
    this.doFrontFilter();
  }
async doFrontFilter() {
  const kw   = document.getElementById('searchInput')?.value.trim().toLowerCase();
  const start= document.getElementById('startDateFilter')?.value;
  const end  = document.getElementById('endDateFilter')?.value;

  let data = this.allOutbounds;

  // 综合搜索 - 搜索多个字段
  if (kw) {
    data = data.filter(r => 
      (r.out_code && r.out_code.toLowerCase().includes(kw)) || 
      (r.notes && r.notes.toLowerCase().includes(kw)) ||
      (r.inventory_code && r.inventory_code.toLowerCase().includes(kw)) ||
      (r.sku_code && r.sku_code.toLowerCase().includes(kw)) ||
      (r.sku_name && r.sku_name.toLowerCase().includes(kw)) ||
      (r.applicant && r.applicant.toLowerCase().includes(kw)) ||
      (r.user && r.user.toLowerCase().includes(kw)) ||
      (r.executor && r.executor.toLowerCase().includes(kw))
    );
  }
  
  // 日期筛选
  if (start) data = data.filter(r => r.out_at >= start+' 00:00:00');
  if (end)   data = data.filter(r => r.out_at <= end  +' 23:59:59');

  // 关键修复：确保所有记录都有 SKU 信息
  await Promise.all(data.map(r => this.fillSkuInfo(r)));

  // 分页并渲染
  this.outbounds = data.slice((this.currentPage-1)*this.pageSize, this.currentPage*this.pageSize);
  this.renderTable();
  this.updatePagination(data.length, Math.ceil(data.length/this.pageSize));
  this.updateStats();
}
  updateStats() {
    const totalCountEl = document.getElementById('totalCount');
    const displayCountEl = document.getElementById('displayCount');
    if (totalCountEl) totalCountEl.textContent = this.outbounds.length;
    if (displayCountEl) displayCountEl.textContent = this.outbounds.length;
  }

  updatePagination(total, totalPages) {
    document.getElementById('currentPage').textContent = this.currentPage;
    document.getElementById('totalPages').textContent = totalPages || 1;
    document.getElementById('totalItems').textContent = total || 0;
    document.getElementById('prevPageBtn').disabled = this.currentPage === 1;
    document.getElementById('nextPageBtn').disabled = this.currentPage === (totalPages || 1);
    
    const displayCountEl = document.getElementById('displayCount');
    if (displayCountEl) displayCountEl.textContent = this.outbounds.length;
  }

  prevPage() {
    if (this.currentPage > 1) {
      this.currentPage--;
      this.applyFilters();
    }
  }

  nextPage() {
    const totalPages = parseInt(document.getElementById('totalPages').textContent);
    if (this.currentPage < totalPages) {
      this.currentPage++;
      this.applyFilters();
    }
  }

  async getInventoryByCode(inventoryCode) {
    try {
      // 使用专门的 API 根据库存编号获取详情
      return await apiClient.getInventoryByCode(inventoryCode);
    } catch (e) {
      // console.error('通过 inventory_code 获取库存失败:', e);
      return null;
    }
  }
  async showAddModal() {
    this.currentEditId = null;
    document.getElementById('modalTitle').innerHTML = '<i class="fas fa-plus"></i> 创建出库记录';
    document.getElementById('submitBtn').innerHTML = '<i class="fas fa-save"></i> 保存';
    document.getElementById('outboundForm').reset();
    
    // 强制清空申请人输入框并重新填充
    const applicantInput = document.getElementById('outboundApplicant');
    if (applicantInput) {
        applicantInput.value = '';
    }
    
    // 清空使用者并重置手动修改标记
    const userInput = document.getElementById('outboundUser');
    if (userInput) {
        userInput.value = '';
        delete userInput.dataset.manualEdited;
    }
    
    // 先清理旧的组件实例（关键！）
    if (this.imageUploadComponent) {
        try {
            this.imageUploadComponent.destroy(); // 如果有destroy方法就用
        } catch(e) {
            // ignore
        }
        this.imageUploadComponent = null;
    }
    
    this.clearAutocomplete();
    document.getElementById('outboundQty').value = '1';
    
    // 延迟初始化图片组件，确保 Modal DOM 已完全渲染
    setTimeout(() => {
        this.initImageUploadComponent(null);
    }, 100);
    
    // 打开弹窗后自动填充申请人和使用者
    console.log('打开新增弹窗，尝试填充申请人');
    await this.fillApplicantFromFeishu();
    
    this.showModal();
}

initTableEventDelegation() {
    const tbody = document.getElementById('outboundTableBody');
    if (!tbody) return;

    tbody.addEventListener('click', (e) => {
        const btn = e.target.closest('.action-btn');
        if (!btn) return;

        // 优先从按钮的 data-id 获取
        let id = btn.dataset.id;
        
        // 如果没找到，从行获取
        if (!id) {
            const row = btn.closest('tr');
            id = row?.dataset?.id;
        }
        
        // 确保ID有效
        if (!id || typeof id !== 'string' || id.trim() === '') {
            console.error('无效的ID:', { 
                rawId: btn.dataset.id, 
                rowId: btn.closest('tr')?.dataset?.id 
            });
            this.showToast('操作失败：记录ID无效', 'error');
            return;
        }

        e.preventDefault();
        e.stopPropagation();

        console.log('出库按钮点击, id:', id, 'type:', typeof id);

        if (btn.classList.contains('btn-view')) {
            this.showDetail(id);
        } else if (btn.classList.contains('btn-delete')) {
            this.showDeleteModal(id);
        }
        // 编辑按钮已删除，无需处理
    });
}
  // async showEditModal(id) {
  //   try {
  //     this.currentEditId = id;
  //     document.getElementById('modalTitle').innerHTML = '<i class="fas fa-edit"></i> 编辑出库记录';
  //     document.getElementById('submitBtn').innerHTML = '<i class="fas fa-save"></i> 更新';

  //     const r = await apiClient.getOutboundDetail(id);
  //     const inventory = await this.getInventoryByCode(r.inventory_code);
  //     const skuCode = inventory ? inventory.sku_code : '-';
  //     const currentQty = inventory ? inventory.current_qty : '-';
  //     const skuInfo = this.skuCatalog.find(sku => String(sku.sku_code) === String(skuCode));
  //     const skuName = skuInfo ? this.escapeHtml(skuInfo.name) : '-';

  //     // 1. 可见框只展示
  //     const showInput = document.getElementById('outboundInventoryCodeInput');
  //     showInput.value = this.escapeHtml(r.inventory_code);
  //     showInput.setAttribute('readonly', 'readonly');   // 禁止手打

  //     // 2. 真正提交用的隐藏域
  //     document.getElementById('selectedInventoryCode').value = r.inventory_code;

  //     // 3. 其余字段照常回填
  //     document.getElementById('outboundSkuCodeInput').value = skuCode;
  //     document.getElementById('outboundSkuName').textContent = skuName;
  //     document.getElementById('outboundCurrentQty').textContent = currentQty;
  //     document.getElementById('outboundQty').value = r.quantity;
  //     document.getElementById('outboundApplicant').value = this.escapeHtml(r.applicant);
  //     document.getElementById('outboundExecutor').value = this.escapeHtml(r.executor || '');
  //     document.getElementById('outboundNotes').value = this.escapeHtml(r.notes || '');
  //     document.getElementById('outboundInventoryId').value = r.inventory_id || '';

  //     // 初始化图片上传组件（编辑模式，传入出库单ID）
  //     this.initImageUploadComponent(r.id);

  //     this.showModal();
  //   } catch (e) {
  //     console.error('编辑出库记录失败:', e);
      
  //     // 关键修复：安全检查输入框是否存在再移除属性
  //     const showInput = document.getElementById('outboundInventoryCodeInput');
  //     if (showInput && showInput.hasAttribute('readonly')) {
  //       showInput.removeAttribute('readonly');
  //     }
      
  //     // 根据错误类型显示不同的提示
  //     if (e.message.includes('404') || e.message.includes('出库记录不存在')) {
  //       this.showToast('出库记录不存在或已被删除，已自动刷新列表', 'error');
  //     } else {
  //       this.showToast(`获取详情失败: ${e.message}`, 'error');
  //     }
      
  //     // 刷新列表以确保数据是最新的
  //     this.applyFilters();
  //   }
  // }
initTableEventDelegation() {
    const tbody = document.getElementById('outboundTableBody');
    if (!tbody) return;

    tbody.addEventListener('click', (e) => {
        const btn = e.target.closest('.action-btn');
        if (!btn) return;

        // 优先从按钮的 data-id 获取
        let id = btn.dataset.id;
        
        // 如果没找到，从行获取
        if (!id) {
            const row = btn.closest('tr');
            id = row?.dataset?.id;
        }
        
        // 确保ID有效
        if (!id || typeof id !== 'string' || id.trim() === '') {
            console.error('无效的ID:', { 
                rawId: btn.dataset.id, 
                rowId: btn.closest('tr')?.dataset?.id 
            });
            this.showToast('操作失败：记录ID无效', 'error');
            return;
        }

        // console.log(`点击按钮: ${btn.className}, ID: ${id}, 类型: ${typeof id}`);

        e.preventDefault();
        e.stopPropagation();

        console.log('出库按钮点击, id:', id, 'type:', typeof id);

        if (btn.classList.contains('btn-view')) {
            this.showDetail(id);
        // } else if (btn.classList.contains('btn-edit')) {
        //     this.showEditModal(id);
        } else if (btn.classList.contains('btn-delete')) {
            this.showDeleteModal(id);
        }
    });
}
  async showDetail(id) {
    console.log('showDetail called with id:', id, 'type:', typeof id);
    try {
      const r = await apiClient.getOutboundDetail(id);
      const inventory = await this.getInventoryByCode(r.inventory_code);
      const skuCode = inventory ? inventory.sku_code : '-';
      const skuInfo = this.skuCatalog.find(sku => String(sku.sku_code) === String(skuCode));
      const skuName = skuInfo ? this.escapeHtml(skuInfo.name) : '-';

      // 先加载图片
      let imagesHtml = '<div class="loading-images"><i class="fas fa-spinner fa-spin"></i> 加载图片中...</div>';
      try {
        const imageResult = await apiClient.getEntityImages('outbound', id);
        const images = imageResult.items || [];

        if (images.length === 0) {
          imagesHtml = '<div class="outbound-detail-no-images">📷 暂无图片</div>';
        } else {
          // 保存图片数据供切换使用
          this.currentDetailImages = images;
          this.currentDetailImageIndex = 0;

          const hasMultiple = images.length > 1;
          imagesHtml = `
            <div class="outbound-detail-images">
              <div class="outbound-detail-image-main" id="outbound-detail-main-image">
                <img src="${images[0].url}" alt="出库记录图片" />
                ${hasMultiple ? `
                  <button class="outbound-detail-nav prev" onclick="outboundManager.prevDetailImage()" id="outbound-detail-prev-btn">
                    <i class="fas fa-chevron-left"></i>
                  </button>
                  <button class="outbound-detail-nav next" onclick="outboundManager.nextDetailImage()" id="outbound-detail-next-btn">
                    <i class="fas fa-chevron-right"></i>
                  </button>
                ` : ''}
              </div>
              ${hasMultiple ? `
                <div class="outbound-detail-indicators">
                  ${images.map((img, index) => `
                    <button class="outbound-detail-indicator ${index === 0 ? 'active' : ''}" 
                            onclick="outboundManager.switchDetailImage(${id}, ${index})"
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
        imagesHtml = '<div class="outbound-detail-no-images">📷 暂无图片</div>';
      }

      const detailContent = document.getElementById('detailContent');
      if (detailContent) {
        detailContent.innerHTML = `
          <!-- 图片展示区域 - 放在最前面 -->
          <div class="detail-item full-width">
            <strong>出库图片</strong>
            ${imagesHtml}
          </div>

          <div class="detail-grid">
            <div class="detail-item"><strong>出库单号</strong>: <span class="code">${this.escapeHtml(r.out_code)}</span></div>
            <div class="detail-item"><strong>库存批次</strong>: <span class="code">${this.escapeHtml(r.inventory_code)}</span></div>
            <div class="detail-item"><strong>SKU</strong>: <span class="code">${skuCode}</span></div>
            <div class="detail-item"><strong>物品名称</strong>: ${skuName}</div>
            <div class="detail-item"><strong>出库数量</strong>: ${r.quantity}</div>
            <div class="detail-item"><strong>申请人</strong>: ${this.escapeHtml(r.applicant)}</div>
            <div class="detail-item"><strong>使用者</strong>: ${this.escapeHtml(r.executor || r.user || '-')}</div>
            <div class="detail-item"><strong>出库时间</strong>: ${this.formatDateTime(r.out_at)}</div>
            <div class="detail-item full-width"><strong>备注</strong>: ${this.escapeHtml(r.notes || '-')}</div>
          </div>
        `;
      }
      
      document.getElementById('detailModal').classList.add('show');
    } catch (e) {
      console.error('查看出库详情失败:', e);
      
      if (e.message.includes('404') || e.message.includes('出库记录不存在')) {
        this.showToast('出库记录不存在或已被删除，已自动刷新列表', 'error');
      } else {
        this.showToast(`获取详情失败: ${e.message}`, 'error');
      }
      
      // 刷新列表
      this.applyFilters();
    }
  }

  openStatsModal() {
    document.getElementById('statsModal').classList.add('show');
    this.loadStats();
  }

  closeStatsModal() {
    document.getElementById('statsModal').classList.remove('show');
  }

  async loadStats() {
    try {
      const params = {};
      const add = (k, v) => { if (v) params[k] = v; };
      add('start_date', document.getElementById('statsStartDate')?.value);
      add('end_date', document.getElementById('statsEndDate')?.value);
      add('applicant', document.getElementById('statsApplicant')?.value.trim());

      const s = await apiClient.getOutboundStats(params);
      document.getElementById('statsTotalRecords').textContent = s.total_records || 0;
      document.getElementById('statsTotalQty').textContent = s.total_quantity || 0;
      document.getElementById('statsApplicants').textContent = s.unique_applicants || 0;
      document.getElementById('statsExecutors').textContent = s.unique_executors || 0;
    } catch (e) {
      this.showToast(`加载统计失败: ${e.message}`, 'error');
    }
  }

  showDeleteModal(id) {
    const r = this.outbounds.find(x => x.id === id);
    this.currentDeleteId = id;
    document.getElementById('deleteItemName').textContent = r ? r.out_code : `记录 ${id}`;
    document.getElementById('deleteWarning').textContent = '警告：删除后不会恢复库存，仅删除错误创建的记录！';
    document.getElementById('deleteModal').classList.add('show');
  }

  closeDeleteModal() {
    document.getElementById('deleteModal').classList.remove('show');
    this.currentDeleteId = null;
  }

   async confirmDelete() {
    if (!this.currentDeleteId) return;
    try {
      await apiClient.deleteOutbound(this.currentDeleteId);
      this.showToast('出库记录已删除', 'success');
      this.closeDeleteModal();
      this.applyFilters();
    } catch (e) {
      console.error('删除出库记录失败:', e);
      
      // 处理记录不存在的情况
      if (e.message.includes('404') || e.message.includes('出库记录不存在')) {
        this.showToast('出库记录不存在或已被删除，已自动刷新列表', 'warning');
        this.closeDeleteModal();
        this.applyFilters();
      } else {
        this.showToast(`删除失败: ${e.message}`, 'error');
      }
    }
  }

  async handleSubmit(e) {
    e.preventDefault();
    
    // 获取三字段
    const skuCode = document.getElementById('selectedSkuCode').value.trim();
    const qty = parseInt(document.getElementById('outboundQty').value);
    const applicant = document.getElementById('outboundApplicant').value.trim();
    
    // 校验
    if (!skuCode) {
        this.showToast('请选择SKU编码', 'warning');
        this.showErrorModal('请先选择要出库的SKU编码');
        return;
    }
    if (!qty || qty <= 0) {
        this.showToast('出库数量必须大于0', 'warning');
        this.showErrorModal('出库数量必须大于0，请输入正确的数量');
        return;
    }
    if (!applicant) {
        this.showToast('申请人不能为空', 'warning');
        this.showErrorModal('申请人为必填项，请填写申请人');
        return;
    }
    
    // 可选：校验库存是否充足（前端预检）
    const availableText = document.getElementById('outboundAvailableQty').textContent;
    const availableMatch = availableText.match(/(\d+)\s*件/);
    if (availableMatch) {
        const available = parseInt(availableMatch[1]);
        if (qty > available) {
            this.showToast(`库存不足，当前可用: ${available}`, 'warning');
            this.showErrorModal(`库存不足！当前可用库存: ${available}件，本次出库: ${qty}件`);
            return;
        }
    }

    try {
        // 构造请求数据（只传三个核心字段，不选inventory_code）
        const user = document.getElementById('outboundUser').value.trim();
        const requestData = {
            sku_code: skuCode,
            quantity: qty,
            applicant: applicant,
            executor: user || applicant, // 使用者默认同申请人
            // inventory_code 不传，让后端自动分配
        };
        
        if (this.currentEditId) {
            // 编辑模式（如果保留编辑功能）
            await apiClient.updateOutbound(this.currentEditId, requestData);
            this.showToast('出库记录已更新', 'success');
        } else {
            // 新增模式
            const res = await apiClient.createOutbound(requestData);
            
            const msg = res.auto_selected 
                ? `出库成功！系统分配批次: ${res.inventory_code}，该批次剩余: ${res.remaining_qty}件`
                : `出库成功！批次 ${res.inventory_code} 剩余: ${res.remaining_qty}件`;
            
            this.showToast(msg, 'success');
            
            // 显示继续出库确认弹窗
            document.getElementById('continueOutboundModal').classList.add('show');
        }
        
        // this.closeModal();
        // this.applyFilters();
    } catch (e) {
        this.showToast(`提交失败: ${e.message}`, 'error');
        this.showErrorModal(`出库操作失败：${e.message}`);
    }
}
  initAutocomplete() {
    // this.initInventoryCodeSearch();
    this.initSkuCodeSearch();
  }

  initInventoryCodeSearch() {
    const input = document.getElementById('outboundInventoryCodeInput');
    const list = document.getElementById('outboundInventoryCodeList');
    if (!input || !list) return;

    let timer;
    input.addEventListener('input', async () => {
        clearTimeout(timer);
        const kw = input.value.trim();
        if (!kw) {
            list.style.display = 'none';
            return;
        }
        timer = setTimeout(async () => {
            try {
                // 关键：传递 kw 作为模糊搜索关键词，让后端接口做模糊匹配
                const res = await apiClient.getInventoryItems({ 
                    keyword: kw,  // 假设接口用 keyword 接收搜索词，实现模糊查询
                    has_stock: true, 
                    page_size: 20 
                });
                this.renderAutocompleteList(list, res.items || [], 'inventory');
            } catch (e) {
                list.style.display = 'none';
                console.error('库存编号搜索失败:', e);
            }
        }, 300);
    });

    document.addEventListener('click', e => {
        if (!input.contains(e.target) && !list.contains(e.target)) {
            list.style.display = 'none';
        }
    });
}
async fillSkuInfo(record) {
    if (record._skuFilled) return record;

    let skuCode = record.sku_code || '-';
    let skuName = record.sku_name || '-';

    // 如果没有SKU信息，尝试通过库存编号获取
    if (skuCode === '-' && record.inventory_code) {
        try {
            const inventory = await this.getInventoryByCode(record.inventory_code);
            if (inventory && inventory.sku_code) {
                skuCode = inventory.sku_code;
                console.log(`✅ 通过库存获取SKU: ${record.inventory_code} -> ${skuCode}`);
            }
        } catch (e) {
            // 库存查询失败，尝试解析库存编号
            console.warn(`⚠️ 库存查询失败: ${record.inventory_code}`);
            
            // 方法2：通过库存编号解析（假设格式：地域-SKU-批次-序号）
            const parts = record.inventory_code.split('-');
            if (parts.length >= 2) {
                const possibleSku = parts[1]; // 第二部分
                const matchedSku = this.skuCatalog.find(s => 
                    s.sku_code === possibleSku || 
                    s.sku_code.includes(possibleSku) ||
                    possibleSku.includes(s.sku_code)
                );
                if (matchedSku) {
                    skuCode = matchedSku.sku_code;
                    console.log(`✅ 通过编号解析SKU: ${record.inventory_code} -> ${skuCode}`);
                }
            }
        }
    }

    // 查找SKU名称
    if (skuCode !== '-' && skuName === '-') {
        const skuInfo = this.skuCatalog.find(s => String(s.sku_code) === String(skuCode));
        skuName = skuInfo ? skuInfo.name : '-';
    }

    record.sku_code = skuCode;
    record.sku_name = skuName;
    record._skuFilled = true;

    return record;
}
async openPreviewModal() {
  if (!this.allOutbounds.length) {
    this.showToast('暂无数据可预览', 'warning');
    return;
  }
  const head = ['出库单号', '出库时间', '库存批次', 'SKU码', '物品名称', '出库数量', '申请人', '执行人', '备注'];

  /* 关键：批量补全 SKU 信息（和 renderTable 逻辑保持一致） */
  await Promise.all(
    this.allOutbounds.map(r => this.fillSkuInfo(r))
  );

  const rows = this.allOutbounds.map((r, i) => [
    r.out_code,
    this.formatDateTime(r.out_at),
    r.inventory_code,
    r.sku_code || '-',
    this.escapeHtml(r.sku_name || '-'),
    r.quantity,
    r.applicant,
    r.executor || r.user || '',
    r.notes || ''
  ]);

  const table = `
    <table class="preview-table">
      <thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((tr, i) => `<tr class="${i % 2 ? 'even' : 'odd'}">${tr.map(td => `<td>${td}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>`;

  document.getElementById('previewTableWrapper').innerHTML = table;
  document.getElementById('previewTableModal').classList.add('show');
  document.body.style.overflow = 'hidden';
}

/* 关闭预览弹窗 */
closePreviewModal() {
  document.getElementById('previewTableModal').classList.remove('show');
  document.body.style.overflow = '';
}
  initSkuCodeSearch() {
    const input = document.getElementById('outboundSkuCodeInput');
    const list = document.getElementById('outboundSkuCodeList');
    if (!input || !list) return;

    let timer;
    let lastInputTime = 0;
    let isScanning = false; // 标记是否正在扫码输入

    // 输入事件（模糊搜索）
    input.addEventListener('input', async () => {
        clearTimeout(timer);
        const kw = input.value.trim();
        
        // 清空隐藏域和展示信息
        document.getElementById('selectedSkuCode').value = '';
        document.getElementById('outboundSkuName').textContent = '-';
        document.getElementById('outboundAvailableQty').textContent = '搜索SKU后显示';
        
        if (!kw) {
            list.style.display = 'none';
            return;
        }
        
        // 判断是否可能是扫码枪输入（连续快速输入，间隔小于50ms）
        const now = Date.now();
        const inputInterval = now - lastInputTime;
        lastInputTime = now;
        
        // 如果输入间隔很短，可能是扫码枪，延迟搜索等待回车
        if (inputInterval < 50 && kw.length > 5) {
            isScanning = true;
            return; // 等待回车事件处理
        }
        
        isScanning = false;
        
        // 手动输入，延迟搜索
        // 在 initSkuCodeSearch 中
timer = setTimeout(async () => {
    await this.searchSkuAndRender(kw, list);
}, 300);
    });

    // 关键：监听回车键（扫码枪触发）
    input.addEventListener('keypress', async (e) => {
        if (e.key === 'Enter') {
            e.preventDefault(); // 阻止表单提交
            const kw = input.value.trim();
            if (!kw) return;
            
            // 停止模糊搜索计时器
            clearTimeout(timer);
            
            // 尝试精确匹配SKU编码
            await this.handleScanOrEnter(kw, input, list);
        }
    });

    // 监听键盘输入时间，用于判断是否为扫码枪
    input.addEventListener('keydown', () => {
        lastInputTime = Date.now();
    });

    // 失焦处理
    input.addEventListener('blur', () => {
        setTimeout(() => {
            if (!document.getElementById('selectedSkuCode').value && input.value) {
                // 失焦时如果未选中但有内容，尝试自动匹配一次
                this.tryAutoMatch(input.value.trim(), input, list);
            }
        }, 200);
    });

    document.addEventListener('click', e => {
        if (!input.contains(e.target) && !list.contains(e.target)) {
            list.style.display = 'none';
        }
    });
}

// 提取搜索逻辑为独立方法
// 修改 searchSkuAndRender 方法
async searchSkuAndRender(kw, listEl) {
    try {
        const res = await apiClient.getSkuList({
            keyword: kw,
            page_size: 20
        });
        // 添加 await，因为 renderSkuAutocompleteList 现在是 async
        await this.renderSkuAutocompleteList(listEl, res.items || [], kw);
    } catch (e) {
        listEl.style.display = 'none';
        console.error('SKU搜索失败:', e);
    }
}

// 处理扫码枪回车或手动回车
async handleScanOrEnter(kw, input, list) {
    try {
        // 1. 先尝试精确匹配（假设扫码枪扫的是完整的SKU编码）
        let res = await apiClient.getSkuList({
            keyword: kw,
            page_size: 1
        });
        
        // 如果只有一个结果且完全匹配，直接选中
        if (res.items && res.items.length === 1) {
            const sku = res.items[0];
            // 精确匹配：输入的编码与返回的sku_code完全一致（不区分大小写）
            if (sku.sku_code.toLowerCase() === kw.toLowerCase()) {
                this.selectSku(sku);
                list.style.display = 'none';
                this.focusNextField(); // 自动跳到下一个输入框
                return;
            }
        }
        
        // 2. 如果没有精确匹配，显示模糊搜索结果供手动选择
        await this.searchSkuAndRender(kw, list);
        
        // 如果只有一个模糊匹配结果，自动选中（可选功能）
        if (res.items && res.items.length === 1) {
            this.selectSku(res.items[0]);
            list.style.display = 'none';
            this.focusNextField();
        } else if (res.items && res.items.length > 1) {
            // 多个结果，保持下拉列表打开，让用户选择
            list.style.display = 'block';
        } else {
            this.showToast(`未找到匹配的SKU: ${kw}`, 'warning');
            this.showErrorModal(`未找到匹配的SKU: ${kw}，请检查SKU编码是否正确`);
        }
        
    } catch (e) {
        console.error('扫码匹配失败:', e);
        this.showToast('搜索失败，请手动选择', 'error');
        this.showErrorModal(`搜索失败: ${e.message}，请重试或手动输入SKU`);
    }
}

// 失焦时的自动匹配尝试
async tryAutoMatch(kw, input, list) {
    if (!kw || kw.length < 3) return; // 太短不自动匹配
    
    try {
        const res = await apiClient.getSkuList({
            keyword: kw,
            page_size: 5
        });
        
        // 如果只有一个结果且编码包含输入内容，自动选中
        if (res.items && res.items.length === 1) {
            const sku = res.items[0];
            if (sku.sku_code.toLowerCase().includes(kw.toLowerCase())) {
                this.selectSku(sku);
                list.style.display = 'none';
            }
        }
    } catch (e) {
        console.error('自动匹配失败:', e);
    }
}

// 自动聚焦到下一个字段
focusNextField() {
    // 如果数量是默认值1，直接跳到申请人字段；否则跳到数量字段
    const qtyInput = document.getElementById('outboundQty');
    if (qtyInput && qtyInput.value === '1') {
        // 数量已经是1，直接跳到申请人
        const applicantInput = document.getElementById('outboundApplicant');
        if (applicantInput) applicantInput.focus();
    } else {
        // 跳到数量字段
        if (qtyInput) qtyInput.focus();
    }
}
// 修改 renderSkuAutocompleteList 方法
async renderSkuAutocompleteList(listEl, items, keyword) {
    if (!items.length) {
        listEl.innerHTML = '<div class="autocomplete-item" style="color: #999;">无匹配结果</div>';
        listEl.style.display = 'block';
        return;
    }

    listEl.innerHTML = '<div class="autocomplete-item" style="color: #666;"><i class="fas fa-spinner fa-spin"></i> 加载库存中...</div>';
    listEl.style.display = 'block';

    try {
        // 批量查询所有SKU的库存（使用现有的库存查询API）
        const inventoryRes = await apiClient.getInventoryItems({ 
            page_size: 1000,
            has_stock: false  // 获取所有，包括库存为0的
        });
        
        // 建立SKU编码到库存数量的映射
        const stockMap = {};
        (inventoryRes.items || []).forEach(inv => {
            if (inv.sku_code) {
                // 如果有多个批次，累加库存
                if (!stockMap[inv.sku_code]) {
                    stockMap[inv.sku_code] = 0;
                }
                stockMap[inv.sku_code] += inv.current_qty || 0;
            }
        });

        listEl.innerHTML = '';
        items.forEach(sku => {
            const div = document.createElement('div');
            div.className = 'autocomplete-item';
            
            // 高亮匹配文本
            const highlight = (text) => {
                if (!text) return '';
                const regex = new RegExp(`(${keyword})`, 'gi');
                return text.replace(regex, '<mark style="background: yellow; color: black;">$1</mark>');
            };
            
            // 从库存映射中获取真实库存
            const realStock = stockMap[sku.sku_code] || 0;
            
            div.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <strong>${highlight(sku.sku_code)}</strong>
                    <span style="color: ${realStock > 0 ? '#28a745' : '#dc3545'}; font-size: 12px; font-weight: 500;">
                        库存: ${realStock}
                    </span>
                </div>
                <small style="color: #666;">${highlight(sku.name)} | 厂商: ${sku.vendor || '-'}</small>
            `;
            
            div.addEventListener('click', () => {
                this.selectSku(sku);
                listEl.style.display = 'none';
            });
            listEl.appendChild(div);
        });
        listEl.style.display = 'block';
        
    } catch (e) {
        console.error('加载库存失败:', e);
        // 失败时仍然显示列表，但库存显示为 "-"
        listEl.innerHTML = '';
        items.forEach(sku => {
            const div = document.createElement('div');
            div.className = 'autocomplete-item';
            
            const highlight = (text) => {
                if (!text) return '';
                const regex = new RegExp(`(${keyword})`, 'gi');
                return text.replace(regex, '<mark style="background: yellow; color: black;">$1</mark>');
            };
            
            div.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <strong>${highlight(sku.sku_code)}</strong>
                    <span style="color: #999; font-size: 12px;">库存: -</span>
                </div>
                <small style="color: #666;">${highlight(sku.name)} | 厂商: ${sku.vendor || '-'}</small>
            `;
            
            div.addEventListener('click', () => {
                this.selectSku(sku);
                listEl.style.display = 'none';
            });
            listEl.appendChild(div);
        });
    }
}
async selectSku(sku) {
    // 填充SKU编码到显示框和隐藏域
    document.getElementById('outboundSkuCodeInput').value = sku.sku_code;
    document.getElementById('selectedSkuCode').value = sku.sku_code;
    document.getElementById('outboundSkuName').textContent = sku.name || '-';
    
    // 查询该SKU的可用库存总数（用于前端提示，实际分配由后端处理）
    try {
        const res = await apiClient.getInventoryItems({
            sku_code: sku.sku_code,
            has_stock: true,
            page_size: 999
        });
        console.log('库存查询结果:', res);
        if (!res) {
            console.warn('API返回为空');
            document.getElementById('outboundAvailableQty').textContent = '无法获取库存';
            return;
        }
        const items = res.items || [];
        const totalStock = items.reduce((sum, item) => sum + (item.current_qty || 0), 0);
        document.getElementById('outboundAvailableQty').textContent = `${totalStock} 件`;
        
        // 设置数量上限（可选）
        const qtyInput = document.getElementById('outboundQty');
        qtyInput.max = totalStock;
        if (totalStock > 0 && qtyInput.value > totalStock) {
            qtyInput.value = 1;
        }
    } catch (e) {
        console.error('获取库存失败:', e);
        document.getElementById('outboundAvailableQty').textContent = '无法获取库存';
    }
}
  
  // 扫码功能 - 出库扫SKU码
  scanSkuCode() {
    var _this = this;
    console.log('===== 出库扫码按钮被点击 =====');
    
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
                document.getElementById('outboundSkuCodeInput').value = code;
                _this.handleScanOrEnter(code, document.getElementById('outboundSkuCodeInput'), document.getElementById('outboundSkuCodeList'));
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
  
  renderAutocompleteList(listEl, items, type) {
    if (!items.length) {
      listEl.style.display = 'none';
      return;
    }
    listEl.innerHTML = '';
    items.forEach(it => {
      const div = document.createElement('div');
      div.className = 'autocomplete-item';
      div.innerHTML = `
        <strong>${type === 'inventory' ? it.inventory_code : it.sku_code}</strong>
        <small>库存编号：${it.inventory_code} | SKU：${it.sku_code} | 当前库存：${it.current_qty}</small>
      `;
      div.addEventListener('click', () => {
        this.selectOutboundItem(it);
        listEl.style.display = 'none';
      });
      listEl.appendChild(div);
    });
    listEl.style.display = 'block';
  }
resetFiltersAndRefresh() {
    // 1. 清空筛选框
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.value = '';
    
    const startDateFilter = document.getElementById('startDateFilter');
    if (startDateFilter) startDateFilter.value = '';
    
    const endDateFilter = document.getElementById('endDateFilter');
    if (endDateFilter) endDateFilter.value = '';

    // 2. 恢复分页默认值
    this.currentPage = 1;
    this.pageSize = 20;
    document.getElementById('pageSizeSelect').value = 20;

    // 3. 重新加载数据（无筛选）
    this.applyFilters();

    // 4. 提示一下
    this.showToast('已刷新并清除筛选', 'success');
}
  selectOutboundItem(item) {
  // 1. 可见框仅展示
  const showInput = document.getElementById('outboundInventoryCodeInput');
  showInput.value = item.inventory_code;
  showInput.setAttribute('readonly', 'readonly');   // 禁止再手打

  // 2. 关键：把值放进隐藏域，后台只认这里
  document.getElementById('selectedInventoryCode').value = item.inventory_code;

  // 3. 其余照旧
  const skuCode   = item.sku_code;
  const currentQty = item.current_qty;
  const skuInfo    = this.skuCatalog.find(s => String(s.sku_code) === String(skuCode));
  const itemName   = skuInfo ? skuInfo.name : '-';

  document.getElementById('outboundSkuCodeInput').value = skuCode;
  document.getElementById('outboundSkuName').textContent  = itemName;
  document.getElementById('outboundCurrentQty').textContent = currentQty;
  document.getElementById('outboundInventoryId').value    = item.id;

  const qtyInput = document.getElementById('outboundQty');
  qtyInput.max = currentQty;
  qtyInput.value = '';
}


clearAutocomplete() {
    document.getElementById('outboundSkuCodeInput').value = '';
    document.getElementById('selectedSkuCode').value = '';
    document.getElementById('outboundSkuName').textContent = '-';
    document.getElementById('outboundAvailableQty').textContent = '搜索SKU后显示';
    document.getElementById('outboundQty').value = '1';
    document.getElementById('outboundApplicant').value = '';
    document.getElementById('outboundUser').value = '';
    
    // 安全地清理图片组件 - 增加 try-catch 和 null 检查
    if (this.imageUploadComponent) {
        try {
            this.imageUploadComponent.clear();
        } catch (e) {
            console.warn('清理图片组件失败（可能是DOM已不存在）:', e);
        }
        // 清理引用，下次会重新创建
        this.imageUploadComponent = null;
    }
}

  showModal() {
    document.getElementById('outboundModal').classList.add('show');
    document.body.style.overflow = 'hidden';
  }

  closeModal() {
    document.getElementById('outboundModal').classList.remove('show');
    document.body.style.overflow = '';
    this.currentEditId = null;
  }

  /**
   * 处理继续出库弹窗
   * @param {boolean} continueFlag - true=继续出库，false=退出
   */
  handleContinueOutbound(continueFlag) {
    document.getElementById('continueOutboundModal').classList.remove('show');
    
    if (continueFlag) {
      // 继续出库：关闭出库弹窗，重新打开
      this.closeModal();
      this.showAddModal();
      this.showToast('请继续填写出库信息', 'info');
    } else {
      // 退出：关闭弹窗并刷新列表
      this.closeModal();
      this.applyFilters();
    }
  }

  /**
   * 关闭继续出库弹窗（等同于退出）
   */
  closeContinueOutboundModal() {
    document.getElementById('continueOutboundModal').classList.remove('show');
    this.closeModal();
    this.applyFilters();
  }

  closeDetailModal() {
    document.getElementById('detailModal').classList.remove('show');
  }

  showLoading(show) {
    const spinner = document.getElementById('loadingSpinner');
    const table = document.getElementById('outboundTable');
    if (spinner) spinner.style.display = show ? 'flex' : 'none';
    if (table) table.style.opacity = show ? '0.5' : '1';
  }

  showToast(msg, type = 'info') {
    const toast = document.getElementById('toast');
    if (!toast) return;

    const icon = toast.querySelector('.toast-icon');
    const msgEl = toast.querySelector('.toast-message');
    const icons = {
      success: 'fas fa-check-circle',
      error: 'fas fa-exclamation-circle',
      warning: 'fas fa-exclamation-triangle',
      info: 'fas fa-info-circle'
    };

    icon.className = `toast-icon ${icons[type] || icons.info}`;
    msgEl.textContent = msg;
    toast.className = `toast ${type} show`;
    setTimeout(() => toast.classList.remove('show'), 4000);
  }

  showErrorModal(message) {
    const modal = document.getElementById('errorModal');
    const messageEl = document.getElementById('errorModalMessage');
    if (modal && messageEl) {
      messageEl.textContent = message;
      modal.classList.add('show');
      document.body.style.overflow = 'hidden';
    }
  }

  closeErrorModal() {
    const modal = document.getElementById('errorModal');
    if (modal) {
      modal.classList.remove('show');
      document.body.style.overflow = '';
    }
  }

  formatDateTime(dt) {
    if (!dt) return '-';
    const date = new Date(dt);
    // 严格按照接口返回的UTC时间解析，确保时分对齐
    return date.toLocaleString('zh-CN', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  getSkuName(skuCode) {
    if (!skuCode) return '-';
    const sku = this.skuCatalog.find(s => s.sku_code === skuCode);
    return sku ? this.escapeHtml(sku.name) : '-';
  }

  refreshAll() {
    this.applyFilters();
    this.loadStats();
    this.showToast('已刷新', 'success');
  }
/* 直接弹窗渲染成 HTML 表格，用户看完关闭即可 */
previewTable() {
  if (!this.allOutbounds.length) {
    this.showToast('暂无数据可导出', 'warning');
    return;
  }
  // 1. 拼表头
  const head = ['出库单号','出库时间','库存批次','SKU码','物品名称','出库数量','申请人','执行人','备注'];
  // 2. 拼行
  const rows = this.allOutbounds.map(r => {
    const inv = this.skuCatalog.find(s => String(s.sku_code)===String(r.sku_code||''));
    return [
      r.out_code,
      this.formatDateTime(r.out_at),
      r.inventory_code,
      r.sku_code||'-',
      inv?inv.name:'-',
      r.quantity,
      r.applicant,
      r.user||r.executor||'',
      r.notes||''
    ];
  });
  // 3. 拼 HTML
  let html = `<style>
                table{border-collapse:collapse;width:100%;font-size:14px;}
                th,td{border:1px solid #ddd;padding:6px;text-align:left;}
                th{background:#f2f2f2;}
              </style>
              <table>
                <thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead>
                <tbody>${rows.map(tr=>`<tr>${tr.map(td=>`<td>${td}</td>`).join('')}</tr>`).join('')}</tbody>
              </table>`;
  // 4. 新窗口展示
  const newTab = window.open('', '_blank');
  newTab.document.write(html);
  newTab.document.title = '出库记录预览';
  newTab.document.close();
}
  /**
   * 切换详情页图片
   */
  switchDetailImage(outboundId, index) {
    if (!this.currentDetailImages || !this.currentDetailImages[index]) return;

    this.currentDetailImageIndex = index;

    const mainImage = document.querySelector('#outbound-detail-main-image img');
    if (mainImage) {
      mainImage.src = this.currentDetailImages[index].url;
    }

    // 更新小点指示器active状态
    const indicators = document.querySelectorAll('.outbound-detail-indicator');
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
    const prevBtn = document.getElementById('outbound-detail-prev-btn');
    const nextBtn = document.getElementById('outbound-detail-next-btn');

    if (prevBtn) {
      prevBtn.disabled = this.currentDetailImageIndex === 0;
    }
    if (nextBtn) {
      nextBtn.disabled = this.currentDetailImageIndex === this.currentDetailImages.length - 1;
    }
  }

  /**
   * 批量加载出库单的主图
   */
  async loadPrimaryImagesForOutbounds() {
    const promises = this.outbounds.map(async (outbound) => {
      try {
        const result = await apiClient.getEntityImages('outbound', outbound.id, true);
        outbound.primaryImage = result.items && result.items.length > 0 ? result.items[0] : null;
        outbound.imageCount = result.total || 0;
      } catch (error) {
        console.error(`加载出库单 ${outbound.id} 的主图失败:`, error);
        outbound.primaryImage = null;
        outbound.imageCount = 0;
      }
    });
    await Promise.all(promises);
  }

  /**
   * 渲染主图单元格
   */
  renderPrimaryImageCell(outbound) {
    if (!outbound.primaryImage) {
      return '<div class="table-image-wrapper"><i class="fas fa-image no-image"></i></div>';
    }
    
    const thumbnailUrl = outbound.primaryImage.thumbnail_url || outbound.primaryImage.url;
    const imageCount = outbound.imageCount || 0;
    
    return `
      <div class="table-image-wrapper clickable" onclick="outboundManager.viewOutboundImages(${outbound.id})" title="点击查看图片">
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
   * 查看出库单图片（从列表主图点击）
   */
  async viewOutboundImages(outboundId) {
    try {
      const result = await apiClient.getEntityImages('outbound', outboundId);
      const images = result.items || [];
      
      if (images.length === 0) {
        this.showToast('该出库单暂无图片', 'info');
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
    let viewer = document.getElementById('outbound-image-viewer-modal');
    
    if (!viewer) {
      viewer = document.createElement('div');
      viewer.id = 'outbound-image-viewer-modal';
      viewer.className = 'image-viewer-modal';
      viewer.innerHTML = `
        <button class="image-viewer-close">&times;</button>
        <button class="image-viewer-nav prev"><i class="fas fa-chevron-left"></i></button>
        <div class="image-viewer-content">
          <img id="outbound-image-viewer-img" class="image-viewer-img" src="" alt="" />
        </div>
        <button class="image-viewer-nav next"><i class="fas fa-chevron-right"></i></button>
        <div class="image-viewer-counter" id="outbound-image-viewer-counter"></div>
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
    document.getElementById('outbound-image-viewer-img').src = img.url;
    document.getElementById('outbound-image-viewer-counter').textContent = `${index + 1} / ${images.length}`;
    viewer.dataset.currentIndex = index;
  }

initImageUploadComponent(entityId) {
    // 检查容器 DOM 是否存在
    const container = document.getElementById('outbound-image-upload');
    if (!container) {
        console.warn('图片上传容器 outbound-image-upload 不存在，可能 Modal 还未打开');
        return;
    }

    // 检查组件类是否已加载
    if (typeof ImageUploadComponent === 'undefined') {
        console.error('ImageUploadComponent 未定义，请检查 image-upload.js 是否正确加载');
        return;
    }

    // 如果已有旧实例，先销毁（避免重复绑定）
    if (this.imageUploadComponent) {
        try {
            this.imageUploadComponent.destroy();
        } catch(e) {
            // ignore
        }
    }

    // 清空容器内容（避免重复渲染）
    container.innerHTML = '';

    // 创建新实例
    this.imageUploadComponent = new ImageUploadComponent('outbound-image-upload', {
        entityType: 'outbound',
        entityId: entityId,
        maxFiles: 10,
        maxFileSize: 10 * 1024 * 1024,
        allowedTypes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
        enableDragSort: true
    });

    // 编辑模式加载已有图片
    if (entityId) {
        this.imageUploadComponent.loadImages('outbound', entityId);
    }
}

}

document.addEventListener('DOMContentLoaded', () => {
  window.outboundManager = new OutboundManager();
});

