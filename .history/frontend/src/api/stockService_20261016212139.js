/**
 * 股票数据API服务
 */

const API_BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";

// 获取最新的纳斯达克100数据
export async function fetchNAS100Data() {
  try {
    const response = await fetch(`${API_BASE_URL}/api/data/nas100`);
    if (!response.ok) throw new Error("Failed to fetch NAS100 data");
    return await response.json();
  } catch (error) {
    console.error("Error fetching NAS100 data:", error);
    throw error;
  }
}

// 获取系统状态
export async function fetchSystemStatus() {
  try {
    const response = await fetch(`${API_BASE_URL}/api/data/status`);
    if (!response.ok) throw new Error("Failed to fetch system status");
    return await response.json();
  } catch (error) {
    console.error("Error fetching system status:", error);
    throw error;
  }
}

// 获取纳斯达克100成份股列表
export async function fetchStocksList() {
  try {
    const response = await fetch(`${API_BASE_URL}/api/stocks/list`);
    if (!response.ok) throw new Error("Failed to fetch stocks list");
    return await response.json();
  } catch (error) {
    console.error("Error fetching stocks list:", error);
    throw error;
  }
}

// 获取单只股票数据
export async function fetchStockData(symbol, period = "1mo") {
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/stocks/${symbol}?period=${period}`,
    );
    if (!response.ok) throw new Error(`Failed to fetch data for ${symbol}`);
    return await response.json();
  } catch (error) {
    console.error(`Error fetching data for ${symbol}:`, error);
    throw error;
  }
}

// 手动触发数据获取
export async function triggerDataFetch() {
  try {
    const response = await fetch(`${API_BASE_URL}/api/stocks/fetch`, {
      method: "POST",
    });
    if (!response.ok) throw new Error("Failed to trigger data fetch");
    return await response.json();
  } catch (error) {
    console.error("Error triggering data fetch:", error);
    throw error;
  }
}
