// 登录相关功能

function checkLoginStatus() {
    const apiClient = window.apiClient;
    if (!apiClient.isLoggedIn()) {
        document.getElementById('loginSection').style.display = 'block';
        document.getElementById('userInfo').style.display = 'none';
        return false;
    }
    const user = apiClient.getCurrentUserInfo();
    if (user) {
        document.getElementById('loginSection').style.display = 'none';
        document.getElementById('userInfo').style.display = 'flex';
        document.getElementById('userName').textContent = user.real_name || user.username;
        if (user.roles && user.roles.length > 0) {
            document.getElementById('userRoles').textContent = user.roles.join(', ');
        }
    }
    return true;
}

window.showLoginModal = function() {
    document.getElementById('loginModal').classList.add('show');
    document.getElementById('loginError').style.display = 'none';
};

window.closeLoginModal = function() {
    document.getElementById('loginModal').classList.remove('show');
};

window.togglePassword = function(inputId, toggleBtn) {
    const input = document.getElementById(inputId);
    if (input.type === 'password') {
        input.type = 'text';
        toggleBtn.classList.remove('fa-eye');
        toggleBtn.classList.add('fa-eye-slash');
    } else {
        input.type = 'password';
        toggleBtn.classList.remove('fa-eye-slash');
        toggleBtn.classList.add('fa-eye');
    }
};

window.doLogin = async function() {
    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value;
    const errorDiv = document.getElementById('loginError');
    const apiClient = window.apiClient;

    if (!username || !password) {
        errorDiv.textContent = '请输入用户名和密码';
        errorDiv.style.display = 'block';
        return;
    }

    try {
        const result = await apiClient.login(username, password);
        apiClient.setToken(result.token);
        apiClient.setCurrentUser(result.user);
        closeLoginModal();
        checkLoginStatus();
        location.reload();
    } catch (error) {
        errorDiv.textContent = error.message || '登录失败';
        errorDiv.style.display = 'block';
    }
};

window.loginWithFeishu = async function() {
    const apiClient = window.apiClient;
    try {
        const result = await apiClient.getFeishuLoginUrl();
        if (result.url) {
            // 跳转当前页面而不是弹窗
            window.location.href = result.url;
        }
    } catch (error) {
        const errorDiv = document.getElementById('loginError');
        errorDiv.textContent = '飞书登录暂不可用';
        errorDiv.style.display = 'block';
    }
};

window.logout = function() {
    const apiClient = window.apiClient;
    apiClient.logout();
    document.getElementById('loginSection').style.display = 'block';
    document.getElementById('userInfo').style.display = 'none';
};

// 初始化登录状态
if (window.apiClient) {
    checkLoginStatus();
}
