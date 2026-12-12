import { clearSession, getToken } from "./authService";

const API_BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";

async function request(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeout ?? 20000,
  );
  const { timeout: _timeout, ...fetchOptions } = options;
  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...fetchOptions,
      cache: "no-store",
      headers,
      signal: controller.signal,
    });
    const result = await response.json();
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

export function fetchPaperAccount() {
  return request("/api/paper/account");
}

export function placePaperOrder(payload) {
  return request("/api/paper/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function resetPaperAccount(payload) {
  return request("/api/paper/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function adjustPaperCash(amount) {
  return request("/api/paper/cash", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ amount }),
  });
}
