/**
 * 环境配置文件
 * 根据不同环境自动选择合适的API地址
 * 
 * 注意：后端地址由 start.py 启动时自动配置
 * 手动修改：直接修改下面的 apiBaseURL
 */

// 环境配置
const ENV_CONFIG = {
    // 局域网开发环境（默认）
    // 此地址由 start.py 自动更新，请勿手动修改
    lan: {
        apiBaseURL: 'http://192.168.30.21:8090',
        description: '局域网开发环境'
    },
    
    // 生产环境
    production: {
        apiBaseURL: 'https://api.itsys.com',
        description: '生产环境'
    }
};

/**
 * 自动检测环境并返回对应配置
 */
function detectEnvironment() {
    const hostname = window.location.hostname;
    
    // 开发环境：localhost、127.0.0.1 或局域网IP都使用局域网配置
    if (hostname === 'localhost' || 
        hostname === '127.0.0.1' || 
        hostname.startsWith('192.168.') || 
        hostname.startsWith('10.') || 
        hostname.startsWith('172.')) {
        return ENV_CONFIG.lan;
    } else {
        // 其他情况使用生产环境
        return ENV_CONFIG.production;
    }
}

/**
 * 手动设置环境
 * 在浏览器控制台中调用: setEnvironment('lan')
 */
function setEnvironment(envName) {
    if (ENV_CONFIG[envName]) {
        localStorage.setItem('itsys_env', envName);
        
        // 立即更新 APP_CONFIG
        if (window.APP_CONFIG) {
            window.APP_CONFIG.api.baseURL = ENV_CONFIG[envName].apiBaseURL;
        }
        
        // 更新 ApiClient 实例（如果存在）
        if (window.apiClient) {
            window.apiClient.baseURL = ENV_CONFIG[envName].apiBaseURL;
        }
        
        console.log(`✅ 环境已切换到: ${ENV_CONFIG[envName].description}`);
        console.log(`🔗 API地址: ${ENV_CONFIG[envName].apiBaseURL}`);
        console.log(`💡 提示: 刷新页面以确保所有组件使用新的API地址`);
        
        return true;
    } else {
        console.error(`❌ 未知环境: ${envName}`);
        console.log(`📋 可用环境: lan (局域网开发), production (生产环境)`);
        return false;
    }
}

/**
 * 获取当前环境配置
 */
function getCurrentEnvironment() {
    const savedEnv = localStorage.getItem('itsys_env');
    if (savedEnv && ENV_CONFIG[savedEnv]) {
        return ENV_CONFIG[savedEnv];
    }
    return detectEnvironment();
}

/**
 * 应用环境配置
 */
function applyEnvironmentConfig() {
    const currentEnv = getCurrentEnvironment();
    if (window.APP_CONFIG) {
        window.APP_CONFIG.api.baseURL = currentEnv.apiBaseURL;
        console.log(`当前环境: ${currentEnv.description}`);
        console.log(`API地址: ${currentEnv.apiBaseURL}`);
        return true;
    } else {
        console.warn('APP_CONFIG 尚未加载，稍后重试...');
        return false;
    }
}

// 立即尝试应用配置
if (!applyEnvironmentConfig()) {
    // 如果 APP_CONFIG 还没加载，等待一下再试
    setTimeout(() => {
        applyEnvironmentConfig();
    }, 100);
}

/**
 * 调试函数：显示当前环境信息
 */
function debugEnvironment() {
    console.log('=== 环境调试信息 ===');
    console.log('当前URL hostname:', window.location.hostname);
    console.log('localStorage中保存的环境:', localStorage.getItem('itsys_env'));
    console.log('自动检测的环境:', detectEnvironment());
    console.log('当前使用的环境:', getCurrentEnvironment());
    console.log('当前API地址:', window.APP_CONFIG?.api?.baseURL);
    console.log('所有可用环境:', ENV_CONFIG);
    console.log('==================');
}

/**
 * 强制切换环境（清除缓存后切换）
 */
function forceSetEnvironment(envName) {
    localStorage.removeItem('itsys_env');
    return setEnvironment(envName);
}

// 创建 APP_CONFIG 对象（兼容旧代码）
window.APP_CONFIG = {
    api: {
        baseURL: getCurrentEnvironment().apiBaseURL,
        timeout: 10000,
        enableLogging: true
    },
    ui: {
        title: 'ITsys 管理系统',
        pageSize: 20,
        enableAnimations: true,
        toastDuration: 4000
    },
    development: {
        isDevelopment: true,
        showDebugInfo: true,
        enablePerformanceMonitoring: false
    },
    features: {
        enableSearch: true,
        enableFilters: true,
        enableBreadcrumb: true,
        enableBatchOperations: false
    }
};

// 根据环境自动调整配置
if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    window.APP_CONFIG.development.isDevelopment = false;
    window.APP_CONFIG.api.enableLogging = false;
    window.APP_CONFIG.development.showDebugInfo = false;
}

// 飞书JSAPI鉴权
window.feishuJsapiReady = false;

function feishuJsapiAuth() {
    // 检查h5sdk是否存在
    if (!window.h5sdk) {
        console.log('h5sdk不存在，跳过鉴权');
        return Promise.resolve();
    }
    
    // 如果已经鉴权成功，直接返回
    if (window.feishuJsapiReady) {
        console.log('已经鉴权过');
        return Promise.resolve();
    }
    
    return new Promise(function(resolve, reject) {
        // 获取当前页面URL
        var currentUrl = location.href.split('#')[0];
        
        console.log('开始JSAPI鉴权，URL:', currentUrl);
        
        // 调用后端获取签名
        var apiBaseURL = window.APP_CONFIG?.api?.baseURL || 'http://192.168.30.48:8090';
        fetch(apiBaseURL + '/api/feishu/jsapi-config?url=' + encodeURIComponent(currentUrl))
            .then(function(response) { return response.json(); })
            .then(function(data) {
                console.log('获取签名返回:', data);
                
                if (data.message) {
                    reject('获取签名失败: ' + data.message);
                    return;
                }
                
                // 调用config进行鉴权
                window.h5sdk.config({
                    appId: data.app_id,
                    timestamp: data.timestamp,
                    nonceStr: data.nonce_str,
                    signature: data.signature,
                    jsApiList: ['scanCode'],
                    onSuccess: function(res) {
                        console.log('JSAPI鉴权成功:', res);
                        window.feishuJsapiReady = true;
                        
                        // 获取飞书用户信息 - 使用 tt.getUserInfo
                        if (window.tt && window.tt.getUserInfo) {
                            window.tt.getUserInfo({
                                withCredentials: true,
                                success: function(userRes) {
                                    console.log('获取到飞书用户信息:', userRes);
                                    // 飞书返回的数据在 userInfo 属性中
                                    const userData = userRes?.userInfo || userRes?.data || {};
                                    window.feishuUserInfo = {
                                        openId: userData.open_id,
                                        unionId: userData.union_id,
                                        userId: userData.user_id,
                                        name: userData.nickName || userData.displayName || userData.name || '',
                                        email: userData.email,
                                        employeeNo: userData.employee_no
                                    };
                                    console.log('飞书用户信息:', window.feishuUserInfo);
                                },
                                fail: function(err) {
                                    console.warn('获取飞书用户信息失败:', err);
                                }
                            });
                        }
                        
                        resolve();
                    },
                    onFail: function(err) {
                        console.error('JSAPI鉴权失败:', err);
                        reject(err);
                    }
                });
            })
            .catch(function(e) {
                console.error('获取签名请求失败:', e);
                reject(e);
            });
    });
}

// 页面加载时自动鉴权
(function() {
    // 判断是否为飞书环境
    var isFeishu = /Feishu|Lark/i.test(navigator.userAgent);
    console.log('是否为飞书环境:', isFeishu);
    
    if (isFeishu && window.h5sdk) {
        window.h5sdk.ready(function() {
            console.log('h5sdk ready');
            feishuJsapiAuth();
        });
    }
})();

// 手机端调试工具 eruda
(function() {
    // 判断是否为手机端（屏幕宽度 <= 768 或 是飞书环境）
    var isMobile = window.innerWidth <= 768 || /Feishu|Lark/i.test(navigator.userAgent);
    
    // 打印环境信息
    console.log('===== 页面环境信息 =====');
    console.log('屏幕宽度:', window.innerWidth);
    console.log('是否为手机端:', isMobile);
    console.log('UserAgent:', navigator.userAgent);
    console.log('tt对象是否存在:', typeof tt);
    console.log('h5sdk对象是否存在:', typeof h5sdk);
    console.log('========================');
    
    // 在手机端自动加载 eruda 调试工具
    if (isMobile && !window.eruda) {
        // 创建 eruda 脚本元素
        var script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/eruda@3.0.1/eruda.min.js';
        script.onload = function() {
            eruda.init();
            console.log('✅ 手机端调试工具已启动');
        };
        script.onerror = function() {
            console.warn('⚠️ 无法加载eruda调试工具');
        };
        document.head.appendChild(script);
        
        // 添加 eruda 样式
        var style = document.createElement('link');
        style.rel = 'stylesheet';
        style.href = 'https://cdn.jsdelivr.net/npm/eruda@3.0.1/eruda.min.css';
        document.head.appendChild(style);
    }
    
    // 强制显示扫码按钮（调试用）
    window.showScanButtons = function() {
        var btns = document.querySelectorAll('.btn-scan');
        var wrappers = document.querySelectorAll('.input-with-scan-btn');
        btns.forEach(function(btn) {
            btn.style.display = 'inline-flex';
            console.log('显示扫码按钮:', btn.id);
        });
        wrappers.forEach(function(w) {
            w.style.display = 'flex';
        });
        console.log('已强制显示所有扫码按钮');
    };
    
    // 监听 tt 对象加载
    var checkTt = setInterval(function() {
        if (window.tt) {
            clearInterval(checkTt);
            console.log('✅ tt 对象已加载:', window.tt);
        }
    }, 500);
    // 5秒后停止检查
    setTimeout(function() { clearInterval(checkTt); }, 5000);
})();

// 导出鉴权函数供全局使用
window.feishuJsapiAuth = feishuJsapiAuth;

// 获取飞书用户信息
function getFeishuUserInfo() {
    return new Promise(function(resolve, reject) {
        // 如果正在获取用户信息，等待一下再试
        if (window.feishuUserInfoLoading) {
            setTimeout(function() {
                getFeishuUserInfo().then(resolve).catch(reject);
            }, 500);
            return;
        }
        
        // 如果已经有用户信息，直接返回
        if (window.feishuUserInfo && window.feishuUserInfo.name) {
            resolve(window.feishuUserInfo);
            return;
        }
        
        // 如果还未鉴权，先鉴权
        if (!window.feishuJsapiReady) {
            window.feishuUserInfoLoading = true;
            feishuJsapiAuth().then(function() {
                window.feishuUserInfoLoading = false;
                // 鉴权成功后等待一下确保用户信息获取完成
                setTimeout(function() {
                    resolve(window.feishuUserInfo || {});
                }, 1000);
            }).catch(function(err) {
                window.feishuUserInfoLoading = false;
                reject(err);
            });
            return;
        }
        
        // 已鉴权但没有用户信息，尝试重新获取
        window.feishuUserInfoLoading = true;
        if (window.tt && window.tt.getUserInfo) {
            window.tt.getUserInfo({
                withCredentials: true,
                success: function(userRes) {
                    window.feishuUserInfoLoading = false;
                    // 飞书返回的数据在 userInfo 属性中
                    const userData = userRes?.userInfo || userRes?.data || {};
                    window.feishuUserInfo = {
                        openId: userData.open_id,
                        unionId: userData.union_id,
                        userId: userData.user_id,
                        name: userData.nickName || userData.displayName || userData.name || '',
                        email: userData.email,
                        employeeNo: userData.employee_no
                    };
                    resolve(window.feishuUserInfo);
                },
                fail: function(err) {
                    window.feishuUserInfoLoading = false;
                    console.warn('获取飞书用户信息失败:', err);
                    resolve({});
                }
            });
        } else {
            window.feishuUserInfoLoading = false;
            resolve({});
        }
    });
}

window.getFeishuUserInfo = getFeishuUserInfo;

// 导出函数供全局使用
window.setEnvironment = setEnvironment;
window.forceSetEnvironment = forceSetEnvironment;
window.getCurrentEnvironment = getCurrentEnvironment;
window.debugEnvironment = debugEnvironment;
window.ENV_CONFIG = ENV_CONFIG;
