/**
 * 图片上传组件
 * 支持拖拽上传、预览、排序、设置主图
 */

class ImageUploadComponent {
    constructor(containerId, options = {}) {
        this.containerId = containerId;
        this.container = document.getElementById(containerId);
        
        if (!this.container) {
            console.error(`容器 #${containerId} 不存在`);
            return;
        }

        // 配置选项
        this.options = {
            maxFiles: options.maxFiles || 10,
            maxFileSize: options.maxFileSize || 10 * 1024 * 1024, // 10MB
            allowedTypes: options.allowedTypes || ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
            entityType: options.entityType || 'sku',
            entityId: options.entityId || null,
            onUploadSuccess: options.onUploadSuccess || null,
            onUploadError: options.onUploadError || null,
            onDeleteSuccess: options.onDeleteSuccess || null,
            enableDragSort: options.enableDragSort !== false, // 默认启用拖拽排序
            ...options
        };

        // 状态
        this.images = []; // 已上传的图片列表
        this.uploadQueue = []; // 待上传的文件队列
        this.draggedItem = null; // 当前拖拽的图片项

        this.init();
    }

    /**
     * 初始化组件
     */
    init() {
        this.render();
        this.bindEvents();
    }

    /**
     * 渲染组件HTML
     */
    render() {
        this.container.innerHTML = `
            <div class="image-upload-container">
                <label class="image-upload-label">
                    商品图片
                    <span style="color: #9ca3af; font-weight: normal; font-size: 0.875rem;">
                        (最多${this.options.maxFiles}张，第一张为主图)
                    </span>
                </label>
                
                <!-- 上传区域 -->
                <div class="image-upload-zone" id="${this.containerId}-upload-zone">
                    <i class="fas fa-cloud-upload-alt upload-icon"></i>
                    <p class="upload-text">
                        <strong>点击上传</strong> 或拖拽图片到此处
                    </p>
                    <p class="upload-hint">
                        支持 JPG、PNG、GIF、WebP 格式，单个文件不超过 ${this.formatFileSize(this.options.maxFileSize)}
                    </p>
                    <input 
                        type="file" 
                        id="${this.containerId}-file-input" 
                        class="image-upload-input"
                        accept="${this.options.allowedTypes.join(',')}"
                        multiple
                    />
                </div>

                <!-- 图片预览列表 -->
                <div class="image-preview-list" id="${this.containerId}-preview-list">
                    <!-- 动态渲染图片 -->
                </div>
            </div>
        `;
    }

    /**
     * 绑定事件
     */
    bindEvents() {
        const uploadZone = document.getElementById(`${this.containerId}-upload-zone`);
        const fileInput = document.getElementById(`${this.containerId}-file-input`);

        // 点击上传区域触发文件选择
        uploadZone.addEventListener('click', () => {
            fileInput.click();
        });

        // 文件选择事件
        fileInput.addEventListener('change', (e) => {
            this.handleFileSelect(e.target.files);
            fileInput.value = ''; // 清空input，允许重复选择同一文件
        });

        // 拖拽事件
        uploadZone.addEventListener('dragover', (e) => {
            e.preventDefault();
            uploadZone.classList.add('drag-over');
        });

        uploadZone.addEventListener('dragleave', () => {
            uploadZone.classList.remove('drag-over');
        });

        uploadZone.addEventListener('drop', (e) => {
            e.preventDefault();
            uploadZone.classList.remove('drag-over');
            this.handleFileSelect(e.dataTransfer.files);
        });
    }

    /**
     * 处理文件选择
     */
    async handleFileSelect(files) {
        const fileArray = Array.from(files);

        // 验证文件数量
        if (this.images.length + fileArray.length > this.options.maxFiles) {
            this.showToast(`最多只能上传 ${this.options.maxFiles} 张图片`, 'warning');
            return;
        }

        // 验证文件类型和大小
        const validFiles = fileArray.filter(file => {
            if (!this.options.allowedTypes.includes(file.type)) {
                this.showToast(`文件 ${file.name} 格式不支持`, 'error');
                return false;
            }
            if (file.size > this.options.maxFileSize) {
                this.showToast(`文件 ${file.name} 超过大小限制`, 'error');
                return false;
            }
            return true;
        });

        if (validFiles.length === 0) return;

        // 如果entityId存在，立即上传；否则只预览
        if (this.options.entityId) {
            await this.uploadFiles(validFiles);
        } else {
            // 只预览，不上传（用于新增SKU场景）
            this.previewFiles(validFiles);
        }
    }

    /**
     * 预览文件（不上传）
     */
    previewFiles(files) {
        files.forEach((file, index) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const imageData = {
                    id: `temp-${Date.now()}-${index}`,
                    file: file,
                    url: e.target.result,
                    thumbnail_url: e.target.result,
                    original_filename: file.name,
                    is_primary: this.images.length === 0 && index === 0 ? 1 : 0,
                    isTemp: true // 标记为临时图片
                };
                this.images.push(imageData);
                this.renderPreviewList();
            };
            reader.readAsDataURL(file);
        });

        this.uploadQueue = [...this.uploadQueue, ...files];
    }

    /**
     * 上传文件到服务器
     */
    async uploadFiles(files) {
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const isPrimary = this.images.length === 0 && i === 0 ? 1 : 0;

            try {
                // 显示上传中状态
                const tempId = `uploading-${Date.now()}-${i}`;
                this.images.push({
                    id: tempId,
                    url: URL.createObjectURL(file),
                    original_filename: file.name,
                    is_primary: isPrimary,
                    uploading: true
                });
                this.renderPreviewList();

                // 调用API上传
                const result = await apiClient.uploadImage(
                    file,
                    this.options.entityType,
                    this.options.entityId,
                    isPrimary,
                    ''
                );

                // 移除临时项，添加真实数据
                this.images = this.images.filter(img => img.id !== tempId);
                this.images.push(result);
                this.renderPreviewList();

                if (this.options.onUploadSuccess) {
                    this.options.onUploadSuccess(result);
                }

            } catch (error) {
                console.error('上传失败:', error);
                this.showToast(`上传 ${file.name} 失败: ${error.message}`, 'error');
                
                if (this.options.onUploadError) {
                    this.options.onUploadError(error);
                }
            }
        }
    }

    /**
     * 批量上传待上传队列中的文件（简化版进度条）
     */
    async uploadQueuedFiles(entityId) {
        if (this.uploadQueue.length === 0) return { success_count: 0, fail_count: 0 };
        if (!entityId) {
            console.error('entityId 为空，无法上传');
            throw new Error('entityId 为空，无法上传');
        }

        this.options.entityId = entityId;
        const files = [...this.uploadQueue];
        const total = files.length;

        // 显示进度条
        this.showProgressModal(total);

        let successCount = 0;
        let failCount = 0;
        const results = [];

        // 逐个上传文件
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const isPrimary = i === 0 ? 1 : 0;

            // 更新进度信息
            this.updateProgress(i + 1, total, file.name);

            try {
                const result = await apiClient.uploadImage(
                    file,
                    this.options.entityType,
                    entityId,
                    isPrimary,
                    ''
                );

                successCount++;
                results.push(result);

            } catch (error) {
                failCount++;
                console.error(`上传 ${file.name} 失败:`, error);
            }
        }

        // 清空临时图片和队列
        this.images = [];
        this.uploadQueue = [];

        // 重新加载图片列表
        await this.loadImages(this.options.entityType, entityId);

        // 显示完成状态
        this.showProgressComplete(successCount, failCount, total);

        if (this.options.onUploadSuccess) {
            this.options.onUploadSuccess({ success_count: successCount, fail_count: failCount, results });
        }

        return { success_count: successCount, fail_count: failCount, results };
    }

    /**
     * 显示进度条模态框（简化版）
     */
    showProgressModal(total) {
        let modal = document.getElementById('upload-progress-modal');
        
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'upload-progress-modal';
            modal.className = 'upload-progress-modal';
            modal.innerHTML = `
                <div class="upload-progress-content">
                    <div class="upload-progress-header">
                        <i class="fas fa-cloud-upload-alt"></i>
                        <span>正在上传图片</span>
                    </div>
                    <div class="upload-progress-info" id="upload-progress-info">
                        准备上传 ${total} 张图片...
                    </div>
                    <div class="upload-progress-bar-container">
                        <div class="upload-progress-bar" id="upload-progress-bar" style="width: 0%"></div>
                    </div>
                    <div class="upload-progress-text" id="upload-progress-text">0%</div>
                    <button class="upload-progress-close" id="upload-progress-close" disabled>关闭</button>
                </div>
            `;
            document.body.appendChild(modal);

            // 绑定关闭按钮
            modal.querySelector('.upload-progress-close').addEventListener('click', () => {
                modal.classList.remove('show');
            });
        } else {
            // 重置进度条
            document.getElementById('upload-progress-info').textContent = `准备上传 ${total} 张图片...`;
            document.getElementById('upload-progress-bar').style.width = '0%';
            document.getElementById('upload-progress-bar').className = 'upload-progress-bar';
            document.getElementById('upload-progress-text').textContent = '0%';
            document.getElementById('upload-progress-close').disabled = true;
        }

        modal.classList.add('show');
    }

    /**
     * 更新上传进度
     */
    updateProgress(current, total, filename) {
        const percentage = Math.round((current / total) * 100);
        
        const infoEl = document.getElementById('upload-progress-info');
        const barEl = document.getElementById('upload-progress-bar');
        const textEl = document.getElementById('upload-progress-text');

        if (infoEl) infoEl.textContent = `正在上传: ${filename} (${current}/${total})`;
        if (barEl) barEl.style.width = `${percentage}%`;
        if (textEl) textEl.textContent = `${percentage}%`;
    }

    /**
     * 显示上传完成状态
     */
    showProgressComplete(successCount, failCount, total) {
        const infoEl = document.getElementById('upload-progress-info');
        const barEl = document.getElementById('upload-progress-bar');
        const textEl = document.getElementById('upload-progress-text');
        const closeBtn = document.getElementById('upload-progress-close');

        if (failCount === 0) {
            if (infoEl) infoEl.innerHTML = `<span style="color: #10b981;">✓ 全部上传成功！</span>`;
            if (barEl) {
                barEl.style.width = '100%';
                barEl.className = 'upload-progress-bar success';
            }
            if (textEl) textEl.textContent = `${total}/${total}`;
        } else {
            if (infoEl) infoEl.innerHTML = `<span style="color: #ef4444;">成功 ${successCount} 张，失败 ${failCount} 张</span>`;
            if (barEl) barEl.className = 'upload-progress-bar error';
            if (textEl) textEl.textContent = `${successCount}/${total}`;
        }

        if (closeBtn) closeBtn.disabled = false;
    }

    /**
     * 加载已有图片
     */
    async loadImages(entityType, entityId) {
        if (!entityType || !entityId) return;

        try {
            const result = await apiClient.getEntityImages(entityType, entityId);
            this.images = result.items || [];
            this.renderPreviewList();
        } catch (error) {
            console.error('加载图片失败:', error);
            this.showToast(`加载图片失败: ${error.message}`, 'error');
        }
    }

    /**
     * 渲染预览列表
     */
    renderPreviewList() {
        const previewList = document.getElementById(`${this.containerId}-preview-list`);
        
        if (this.images.length === 0) {
            previewList.innerHTML = '';
            return;
        }

        // 按 is_primary DESC, sort_order ASC 排序
        const sortedImages = [...this.images].sort((a, b) => {
            if (a.is_primary !== b.is_primary) {
                return b.is_primary - a.is_primary;
            }
            return (a.sort_order || 0) - (b.sort_order || 0);
        });

        previewList.innerHTML = sortedImages.map((image, index) => `
            <div class="image-preview-item ${image.is_primary ? 'primary' : ''}" 
                 data-image-id="${image.id}"
                 draggable="${this.options.enableDragSort && !image.is_primary}">
                ${image.is_primary ? '<span class="primary-badge">主图</span>' : ''}
                
                <div class="image-preview-wrapper">
                    <img src="${image.thumbnail_url || image.url}" 
                         alt="${image.original_filename}" 
                         class="image-preview-img"
                         loading="lazy" />
                    
                    ${image.uploading ? `
                        <div class="image-loading">
                            <i class="fas fa-spinner fa-spin"></i>
                        </div>
                    ` : ''}
                </div>

                ${!image.uploading ? `
                    <div class="image-preview-overlay">
                        <button type="button" class="image-action-btn btn-view" 
                                data-action="view"
                                data-index="${index}"
                                title="查看大图">
                            <i class="fas fa-eye"></i>
                        </button>
                        ${!image.is_primary && !image.isTemp ? `
                            <button type="button" class="image-action-btn btn-primary-set" 
                                    data-action="setPrimary"
                                    data-image-id="${image.id}"
                                    title="设为主图">
                                <i class="fas fa-star"></i>
                            </button>
                        ` : ''}
                        <button type="button" class="image-action-btn btn-delete" 
                                data-action="delete"
                                data-image-id="${image.id}"
                                title="删除">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                ` : ''}
            </div>
        `).join('');

        // 绑定拖拽排序事件
        if (this.options.enableDragSort) {
            this.bindDragSortEvents();
        }

        // 绑定按钮点击事件（使用事件委托）
        this.bindActionButtons();
    }

    /**
     * 绑定操作按钮事件（事件委托）
     */
    bindActionButtons() {
        const previewList = document.getElementById(`${this.containerId}-preview-list`);
        if (!previewList) return;

        // 移除旧的事件监听器（如果存在）
        const oldHandler = previewList._actionHandler;
        if (oldHandler) {
            previewList.removeEventListener('click', oldHandler);
        }

        // 创建新的事件处理器
        const actionHandler = (e) => {
            const button = e.target.closest('.image-action-btn');
            if (!button) return;

            e.preventDefault();
            e.stopPropagation();

            const action = button.dataset.action;
            const imageId = button.dataset.imageId;
            const index = button.dataset.index;

            switch (action) {
                case 'view':
                    this.viewImage(parseInt(index));
                    break;
                case 'setPrimary':
                    this.setPrimary(imageId);
                    break;
                case 'delete':
                    this.deleteImage(imageId);
                    break;
            }
        };

        // 绑定新的事件监听器
        previewList.addEventListener('click', actionHandler);
        previewList._actionHandler = actionHandler;
    }

    /**
     * 绑定拖拽排序事件
     */
    bindDragSortEvents() {
        const items = document.querySelectorAll(`#${this.containerId}-preview-list .image-preview-item`);
        
        items.forEach(item => {
            item.addEventListener('dragstart', (e) => {
                if (item.classList.contains('primary')) return; // 主图不可拖拽
                this.draggedItem = item;
                item.classList.add('dragging');
            });

            item.addEventListener('dragend', () => {
                item.classList.remove('dragging');
                this.draggedItem = null;
            });

            item.addEventListener('dragover', (e) => {
                e.preventDefault();
                if (item.classList.contains('primary')) return; // 主图不可作为目标
                
                const afterElement = this.getDragAfterElement(item.parentElement, e.clientY);
                if (afterElement == null) {
                    item.parentElement.appendChild(this.draggedItem);
                } else {
                    item.parentElement.insertBefore(this.draggedItem, afterElement);
                }
            });

            item.addEventListener('drop', async (e) => {
                e.preventDefault();
                await this.handleDragSort();
            });
        });
    }

    /**
     * 获取拖拽后的位置
     */
    getDragAfterElement(container, y) {
        const draggableElements = [...container.querySelectorAll('.image-preview-item:not(.dragging):not(.primary)')];

        return draggableElements.reduce((closest, child) => {
            const box = child.getBoundingClientRect();
            const offset = y - box.top - box.height / 2;

            if (offset < 0 && offset > closest.offset) {
                return { offset: offset, element: child };
            } else {
                return closest;
            }
        }, { offset: Number.NEGATIVE_INFINITY }).element;
    }

    /**
     * 处理拖拽排序
     */
    async handleDragSort() {
        const items = document.querySelectorAll(`#${this.containerId}-preview-list .image-preview-item`);
        const orders = [];
        
        items.forEach((item, index) => {
            const imageId = item.dataset.imageId;
            const image = this.images.find(img => img.id.toString() === imageId);
            
            if (image && !image.is_primary && !image.isTemp) {
                orders.push({
                    id: parseInt(imageId),
                    sort_order: index
                });
            }
        });

        if (orders.length === 0) return;

        try {
            await apiClient.reorderImages(
                this.options.entityType,
                this.options.entityId,
                orders
            );
            
            // 重新加载图片
            await this.loadImages(this.options.entityType, this.options.entityId);
            this.showToast('排序已保存', 'success');
        } catch (error) {
            console.error('排序失败:', error);
            this.showToast(`排序失败: ${error.message}`, 'error');
        }
    }

    /**
     * 设置主图
     */
    async setPrimary(imageId) {
        if (!this.options.entityId) {
            this.showToast('请先保存SKU', 'warning');
            return;
        }

        try {
            await apiClient.setPrimaryImage(
                imageId,
                this.options.entityType,
                this.options.entityId
            );
            
            // 重新加载图片
            await this.loadImages(this.options.entityType, this.options.entityId);
            this.showToast('主图设置成功', 'success');
        } catch (error) {
            console.error('设置主图失败:', error);
            this.showToast(`设置主图失败: ${error.message}`, 'error');
        }
    }

    /**
     * 删除图片
     */
    async deleteImage(imageId) {
        if (!confirm('确定要删除这张图片吗？')) return;

        // 如果是临时图片，直接从列表中移除
        const image = this.images.find(img => img.id.toString() === imageId);
        if (image && image.isTemp) {
            this.images = this.images.filter(img => img.id.toString() !== imageId);
            this.uploadQueue = this.uploadQueue.filter((file, index) => 
                `temp-${Date.now()}-${index}` !== imageId
            );
            this.renderPreviewList();
            return;
        }

        // 删除已上传的图片
        try {
            await apiClient.deleteImage(imageId);
            
            // 重新加载图片
            await this.loadImages(this.options.entityType, this.options.entityId);
            this.showToast('图片删除成功', 'success');

            if (this.options.onDeleteSuccess) {
                this.options.onDeleteSuccess(imageId);
            }
        } catch (error) {
            console.error('删除图片失败:', error);
            this.showToast(`删除图片失败: ${error.message}`, 'error');
        }
    }

    /**
     * 查看大图
     */
    viewImage(index) {
        // 创建或获取图片查看器模态框
        let viewer = document.getElementById('image-viewer-modal');
        
        if (!viewer) {
            // 首次创建查看器
            viewer = document.createElement('div');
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

            // 只绑定一次事件（使用事件委托）
            const closeBtn = viewer.querySelector('.image-viewer-close');
            const prevBtn = viewer.querySelector('.image-viewer-nav.prev');
            const nextBtn = viewer.querySelector('.image-viewer-nav.next');

            closeBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                viewer.classList.remove('show');
            });

            prevBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const currentIndex = parseInt(viewer.dataset.currentIndex || 0);
                if (currentIndex > 0) {
                    this.viewImage(currentIndex - 1);
                }
            });

            nextBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const currentIndex = parseInt(viewer.dataset.currentIndex || 0);
                if (currentIndex < this.images.length - 1) {
                    this.viewImage(currentIndex + 1);
                }
            });

            // 点击背景关闭
            viewer.addEventListener('click', (e) => {
                if (e.target === viewer) {
                    e.preventDefault();
                    e.stopPropagation();
                    viewer.classList.remove('show');
                }
            });
        }

        // 更新图片内容
        const img = this.images[index];
        document.getElementById('image-viewer-img').src = img.url;
        document.getElementById('image-viewer-counter').textContent = `${index + 1} / ${this.images.length}`;
        viewer.dataset.currentIndex = index;

        // 显示查看器
        viewer.classList.add('show');
    }

    /**
     * 获取所有图片
     */
    getImages() {
        return this.images;
    }

    /**
     * 获取待上传队列
     */
    getUploadQueue() {
        return this.uploadQueue;
    }

    /**
     * 清空组件
     */
    clear() {
        this.images = [];
        this.uploadQueue = [];
        this.renderPreviewList();
    }

    /**
     * 格式化文件大小
     */
    formatFileSize(bytes) {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
    }

    /**
     * 显示提示消息
     */
    showToast(message, type = 'info') {
        // 复用现有的toast组件
        if (window.skuManager && typeof window.skuManager.showToast === 'function') {
            window.skuManager.showToast(message, type);
        } else if (window.categoryManager && typeof window.categoryManager.showToast === 'function') {
            window.categoryManager.showToast(message, type);
        } else {
            console.log(`[${type.toUpperCase()}] ${message}`);
        }
    }
}
