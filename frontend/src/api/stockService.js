/**
 * 股票数据API服务
 */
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

// 获取最新的纳斯达克100数据
export async function fetchNAS100Data() {
  try {
    return await request("/api/data/nas100");
  } catch (error) {
    console.error("Error fetching NAS100 data:", error);
    throw error;
  }
}

// 获取系统状态
export async function fetchSystemStatus() {
  try {
    return await request("/api/data/status");
  } catch (error) {
    console.error("Error fetching system status:", error);
    throw error;
  }
}

// 获取贪婪恐慌指数（美股 CNN / 加密货币 Alternative.me）
export async function fetchFearGreed({ forceRefresh = false } = {}) {
  return request(`/api/data/fear-greed${forceRefresh ? "?refresh=true" : ""}`);
}

// 获取纳斯达克100成份股列表
export async function fetchStocksList() {
  try {
    return await request("/api/stocks/list");
  } catch (error) {
    console.error("Error fetching stocks list:", error);
    throw error;
  }
}

export const fetchBondHistory = (symbol) =>
  request(`/api/stocks/${encodeURIComponent(symbol)}/bond-history`, { timeout: 45000 });

export const fetchAnnualEarnings = (symbol) =>
  request(`/api/stocks/${encodeURIComponent(symbol)}/earnings`);

export const fetchValuation = (symbol) =>
  request(`/api/stocks/${encodeURIComponent(symbol)}/valuation`);

export const fetchIndexPe = (symbol) =>
  request(`/api/stocks/${encodeURIComponent(symbol)}/pe`);

export function fetchFundPerformance(symbol, range) {
  return request(`/api/stocks/${symbol}/performance?${new URLSearchParams(range)}`);
}

// 获取单只股票数据
export async function fetchStockData(
  symbol,
  period = "1mo",
  interval = "1d",
  { forceRefresh = false } = {},
) {
  try {
    return await request(
      `/api/stocks/${encodeURIComponent(symbol)}?period=${encodeURIComponent(period)}&interval=${encodeURIComponent(interval)}${forceRefresh ? "&refresh=true" : ""}`,
    );
  } catch (error) {
    console.error(`Error fetching data for ${symbol}:`, error);
    throw error;
  }
}

// 批量获取多只股票行情
export const fetchCorrelationHistory = () =>
  request("/api/stocks/correlations");

// 批量获取多只股票行情
export async function fetchStockQuotes(symbols, period = "5d") {
  try {
    return await request(
      `/api/stocks/quotes?symbols=${encodeURIComponent(symbols.join(","))}&period=${encodeURIComponent(period)}`,
    );
  } catch (error) {
    console.error("Error fetching stock quotes:", error);
    throw error;
  }
}

// 手动触发数据获取
export async function triggerDataFetch() {
  try {
    return await request("/api/stocks/fetch", {
      method: "POST",
    });
  } catch (error) {
    console.error("Error triggering data fetch:", error);
    throw error;
  }
}

// 保存交易策略到数据库
export async function saveStrategies(payload) {
  try {
    return await request("/api/strategies", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    console.error("Error saving strategies:", error);
    throw error;
  }
}

// 读取已保存的交易策略
export async function fetchStrategies(symbol, period) {
  try {
    const query = new URLSearchParams({ symbol, period });
    return await request(`/api/strategies?${query}`);
  } catch (error) {
    console.error("Error fetching strategies:", error);
    throw error;
  }
}

// 读取已保存的月度账单
export const fetchBills = () => request("/api/bills");

export const fetchBillDays = () => request("/api/bills/daily");

export const fetchTreasury = () => request("/api/treasury", { timeout: 40000 });

export const fetchFedRates = ({ forceRefresh = false } = {}) =>
  request(`/api/treasury/fed-rate${forceRefresh ? "?refresh=true" : ""}`, {
    timeout: 40000,
  });

// 上传账单截图，服务端 OCR 解析后入库（首次加载模型较慢）
export function uploadBill(file) {
  const form = new FormData();
  form.append("file", file);
  return request("/api/bills/upload", {
    method: "POST",
    body: form,
    timeout: 120000,
  });
}

export const deleteBill = (month) =>
  request(`/api/bills/${month}`, { method: "DELETE" });

// 导入 Excel（按月份覆盖）
export function importBillsExcel(file) {
  const form = new FormData();
  form.append("file", file);
  return request("/api/bills/import", {
    method: "POST",
    body: form,
    timeout: 60000,
  });
}

// 导出全部账单为 Excel Blob
export async function exportBillsExcel() {
  const token = getToken();
  const response = await fetch(`${API_BASE_URL}/api/bills/export`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    if (response.status === 401) {
      clearSession();
      window.dispatchEvent(new CustomEvent("aw:auth-change"));
    }
    throw new Error(`导出失败 (${response.status})`);
  }
  return response.blob();
}
