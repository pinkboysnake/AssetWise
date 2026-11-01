/**
 * 认证 API 服务：验证码、登录、JWT 存储与退出
 */

const API_BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";
const TOKEN_KEY = "assetwise_token";
const USER_KEY = "assetwise_user";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser() {
  return localStorage.getItem(USER_KEY);
}

export function saveSession(token, username) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, username);
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function logout() {
  clearSession();
  window.dispatchEvent(new CustomEvent("aw:auth-change"));
}

async function request(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
      signal: controller.signal,
    });
    let result = {};
    try {
      result = await response.json();
    } catch {
      result = {};
    }
    if (response.status === 401) {
      clearSession();
      window.dispatchEvent(new CustomEvent("aw:auth-change"));
    }
    if (!response.ok || result.status === "error") {
      throw new Error(
        result.detail || result.message || `请求失败 (${response.status})`,
      );
    }
    return result;
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("请求超时，请稍后重试");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

// 获取登录验证码
export async function fetchCaptcha() {
  return request("/api/auth/captcha");
}

// 是否开放注册
export async function fetchAuthOptions() {
  return request("/api/auth/options");
}

// 登录：校验验证码与用户名密码，返回 JWT
export async function login(username, password, captchaId, captchaCode) {
  return request("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username,
      password,
      captcha_id: captchaId,
      captcha_code: captchaCode,
    }),
  });
}

// 注册：创建用户并直接返回 JWT
export async function register(username, password, captchaId, captchaCode) {
  return request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username,
      password,
      captcha_id: captchaId,
      captcha_code: captchaCode,
    }),
  });
}

// 获取当前登录用户（校验令牌有效性）
export async function fetchCurrentUser() {
  return request("/api/auth/me");
}
