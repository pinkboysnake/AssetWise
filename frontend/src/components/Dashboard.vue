<template>
  <div class="dashboard">
    <header class="dashboard-header">
      <div class="header-content">
        <h1>📈 纳斯达克100数据监控系统</h1>
        <p class="subtitle">实时获取和分析NAS100指数及成份股数据</p>
      </div>
      <div class="header-actions">
        <button
          @click="refreshData"
          class="btn btn-primary"
          :disabled="loading"
        >
          {{ loading ? "刷新中..." : "🔄 刷新数据" }}
        </button>
        <span
          class="status-indicator"
          :class="systemStatus === 'running' ? 'active' : 'inactive'"
        >
          {{ systemStatus === "running" ? "● 正常运行" : "● 离线" }}
        </span>
      </div>
    </header>

    <div class="dashboard-content">
      <!-- 纳斯达克100指数卡片 -->
      <div class="card nas100-card">
        <div class="card-header">
          <h2>纳斯达克100指数 (^NDX)</h2>
          <span class="last-update" v-if="lastUpdateTime">
            更新于: {{ lastUpdateTime }}
          </span>
        </div>
        <div class="card-body">
          <div v-if="nas100Data" class="index-display">
            <div class="index-value">
              <span class="label">当前价格</span>
              <span class="value"
                >${{ nas100Data.price?.toFixed(2) || "N/A" }}</span
              >
            </div>
            <div class="index-stats">
              <div class="stat">
                <span class="stat-label">最高</span>
                <span class="stat-value"
                  >${{ nas100Data.high?.toFixed(2) || "N/A" }}</span
                >
              </div>
              <div class="stat">
                <span class="stat-label">最低</span>
                <span class="stat-value"
                  >${{ nas100Data.low?.toFixed(2) || "N/A" }}</span
                >
              </div>
              <div class="stat">
                <span class="stat-label">开盘</span>
                <span class="stat-value"
                  >${{ nas100Data.open?.toFixed(2) || "N/A" }}</span
                >
              </div>
              <div class="stat">
                <span class="stat-label">成交量</span>
                <span class="stat-value">{{
                  formatVolume(nas100Data.volume)
                }}</span>
              </div>
            </div>
          </div>
          <div v-else class="loading">
            <p :role="indexError ? 'alert' : 'status'">
              {{ indexError || (loading ? "加载中..." : "暂无行情数据") }}
            </p>
          </div>
        </div>
      </div>

      <!-- 成份股列表卡片 -->
      <div class="card stocks-card">
        <div class="card-header">
          <h2>NAS100 成份股 (前30支)</h2>
          <div class="stocks-controls">
            <input
              v-model="searchSymbol"
              type="text"
              placeholder="搜索股票代码..."
              class="search-input"
            />
            <select v-model="selectedPeriod" class="period-select">
              <option value="1d">1天</option>
              <option value="5d">5天</option>
              <option value="1mo">1个月</option>
              <option value="3mo">3个月</option>
              <option value="1y">1年</option>
            </select>
          </div>
        </div>
        <div class="card-body">
          <div v-if="stocks.length" class="stocks-list">
            <div
              v-for="stock in filteredStocks.slice(0, 10)"
              :key="stock"
              class="stock-item"
              @click="selectStock(stock)"
              :class="{ active: selectedStock === stock }"
            >
              <span class="stock-symbol">{{ stock }}</span>
              <span class="stock-badge">►</span>
            </div>
          </div>
          <div v-else class="loading">
            <p :role="listError ? 'alert' : 'status'">
              {{ listError || (loading ? "加载股票列表中..." : "暂无股票") }}
            </p>
          </div>
        </div>
      </div>

      <!-- 股票详情卡片 -->
      <div v-if="selectedStock" class="card stock-detail-card">
        <div class="card-header">
          <h2>{{ selectedStock }} 详细数据</h2>
          <button @click="selectedStock = null" class="btn-close">✕</button>
        </div>
        <div class="card-body">
          <div v-if="stockDetail" class="stock-detail">
            <div class="detail-header">
              <h3>{{ selectedStock }}</h3>
              <span class="detail-period">时间周期: {{ selectedPeriod }}</span>
            </div>
            <div
              v-if="stockDetail.data && stockDetail.data.data"
              class="detail-data"
            >
              <p v-if="stockDetail.data.data.length === 0" class="no-data">
                暂无数据
              </p>
              <div v-else class="data-table">
                <div class="table-header">
                  <div class="col">日期</div>
                  <div class="col">开盘</div>
                  <div class="col">最高</div>
                  <div class="col">最低</div>
                  <div class="col">收盘</div>
                  <div class="col">成交量</div>
                </div>
                <div
                  v-for="(item, index) in stockDetail.data.data.slice(0, 5)"
                  :key="index"
                  class="table-row"
                >
                  <div class="col">{{ item.date }}</div>
                  <div class="col">${{ item.open.toFixed(2) }}</div>
                  <div class="col">${{ item.high.toFixed(2) }}</div>
                  <div class="col">${{ item.low.toFixed(2) }}</div>
                  <div class="col">${{ item.close.toFixed(2) }}</div>
                  <div class="col">{{ formatVolume(item.volume) }}</div>
                </div>
              </div>
            </div>
            <div v-else class="loading">
              <p>加载中...</p>
            </div>
          </div>
          <div v-else class="loading">
            <p :role="stockError ? 'alert' : 'status'">
              {{
                stockError || (stockLoading ? "加载股票数据中..." : "暂无数据")
              }}
            </p>
          </div>
        </div>
      </div>
    </div>

    <!-- 底部信息 -->
    <footer class="dashboard-footer">
      <p>定时任务: 每天美国东部时间 9:30 AM 自动获取最新数据</p>
      <p>数据来源: Yahoo Finance | 更新时间: {{ currentTime }}</p>
    </footer>
  </div>
</template>

<script>
import { ref, computed, onMounted, onUnmounted, watch } from "vue";
import {
  fetchNAS100Data,
  fetchSystemStatus,
  fetchStocksList,
  fetchStockData,
} from "../api/stockService";

export default {
  name: "Dashboard",
  setup() {
    const nas100Data = ref(null);
    const stocks = ref([]);
    const selectedStock = ref(null);
    const stockDetail = ref(null);
    const loading = ref(false);
    const systemStatus = ref("offline");
    const searchSymbol = ref("");
    const selectedPeriod = ref("1mo");
    const lastUpdateTime = ref("");
    const currentTime = ref("");
    const indexError = ref("");
    const listError = ref("");
    const stockError = ref("");
    const stockLoading = ref(false);
    let clockTimer;
    let stockRequestId = 0;

    const filteredStocks = computed(() => {
      if (!searchSymbol.value) return stocks.value;
      return stocks.value.filter((stock) =>
        stock.toLowerCase().includes(searchSymbol.value.toLowerCase()),
      );
    });

    const formatVolume = (volume) => {
      if (!volume) return "N/A";
      if (volume >= 1000000) return (volume / 1000000).toFixed(1) + "M";
      if (volume >= 1000) return (volume / 1000).toFixed(1) + "K";
      return volume.toString();
    };

    const refreshData = async () => {
      loading.value = true;
      indexError.value = "";
      listError.value = "";
      nas100Data.value = null;
      lastUpdateTime.value = "";
      try {
        await Promise.all([
          fetchNAS100Data()
            .then((response) => {
              nas100Data.value = response.data;
              lastUpdateTime.value = new Date(
                response.timestamp,
              ).toLocaleString("zh-CN");
            })
            .catch((error) => {
              indexError.value = error.message;
            }),
          fetchSystemStatus()
            .then((response) => {
              systemStatus.value = response.status;
            })
            .catch(() => {
              systemStatus.value = "offline";
            }),
          fetchStocksList()
            .then((response) => {
              stocks.value = response.stocks;
            })
            .catch((error) => {
              listError.value = error.message;
            }),
        ]);
      } finally {
        loading.value = false;
      }
    };

    const selectStock = async (symbol) => {
      const requestId = ++stockRequestId;
      selectedStock.value = symbol;
      stockDetail.value = null;
      stockError.value = "";
      stockLoading.value = true;
      try {
        const response = await fetchStockData(symbol, selectedPeriod.value);
        if (requestId === stockRequestId) stockDetail.value = response;
      } catch (error) {
        if (requestId === stockRequestId) stockError.value = error.message;
      } finally {
        if (requestId === stockRequestId) stockLoading.value = false;
      }
    };

    watch(selectedPeriod, () => {
      if (selectedStock.value) selectStock(selectedStock.value);
    });

    const updateTime = () => {
      currentTime.value = new Date().toLocaleString("zh-CN");
    };

    onMounted(() => {
      refreshData();
      updateTime();
      clockTimer = setInterval(updateTime, 1000);
    });

    onUnmounted(() => clearInterval(clockTimer));

    return {
      nas100Data,
      stocks,
      selectedStock,
      stockDetail,
      loading,
      systemStatus,
      searchSymbol,
      selectedPeriod,
      lastUpdateTime,
      currentTime,
      indexError,
      listError,
      stockError,
      stockLoading,
      filteredStocks,
      formatVolume,
      refreshData,
      selectStock,
    };
  },
};
</script>

<style scoped>
* {
  box-sizing: border-box;
}

.dashboard {
  min-height: 100vh;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: #333;
  font-family:
    -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue",
    Arial, sans-serif;
}

.dashboard-header {
  background: rgba(0, 0, 0, 0.4);
  color: white;
  padding: 2rem 1rem;
  display: flex;
  justify-content: space-between;
  align-items: center;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
}

.header-content h1 {
  margin: 0;
  font-size: 2rem;
  font-weight: 700;
}

.subtitle {
  margin: 0.5rem 0 0 0;
  opacity: 0.9;
  font-size: 0.9rem;
}

.header-actions {
  display: flex;
  gap: 1rem;
  align-items: center;
}

.btn {
  padding: 0.75rem 1.5rem;
  border: none;
  border-radius: 0.5rem;
  font-size: 0.95rem;
  cursor: pointer;
  transition: all 0.3s ease;
  font-weight: 600;
}

.btn-primary {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: white;
}

.btn-primary:hover:not(:disabled) {
  transform: translateY(-2px);
  box-shadow: 0 6px 20px rgba(102, 126, 234, 0.4);
}

.btn-primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.status-indicator {
  padding: 0.5rem 1rem;
  border-radius: 2rem;
  background: rgba(255, 255, 255, 0.2);
  font-size: 0.9rem;
  font-weight: 600;
}

.status-indicator.active {
  color: #4ade80;
}

.status-indicator.inactive {
  color: #f87171;
}

.dashboard-content {
  max-width: 1400px;
  margin: 2rem auto;
  padding: 0 1rem;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(400px, 1fr));
  gap: 2rem;
}

@media (max-width: 768px) {
  .dashboard-content {
    grid-template-columns: 1fr;
  }
}

.card {
  background: white;
  border-radius: 1rem;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
  overflow: hidden;
  transition: all 0.3s ease;
}

.card:hover {
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.15);
  transform: translateY(-4px);
}

.card-header {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: white;
  padding: 1.5rem;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 1rem;
}

.card-header h2 {
  margin: 0;
  font-size: 1.3rem;
}

.last-update {
  font-size: 0.8rem;
  opacity: 0.9;
}

.stocks-controls {
  display: flex;
  gap: 0.5rem;
}

.search-input,
.period-select {
  padding: 0.5rem 0.75rem;
  border: none;
  border-radius: 0.4rem;
  font-size: 0.9rem;
}

.card-body {
  padding: 1.5rem;
}

.index-display {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.index-value {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 1rem;
  background: #f5f5f5;
  border-radius: 0.5rem;
}

.index-value .label {
  font-size: 0.9rem;
  color: #666;
  font-weight: 500;
}

.index-value .value {
  font-size: 2.5rem;
  font-weight: 700;
  color: #667eea;
  margin-top: 0.5rem;
}

.index-stats {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 1rem;
}

.stat {
  padding: 1rem;
  background: #f9f9f9;
  border-radius: 0.5rem;
  text-align: center;
  border-left: 3px solid #667eea;
}

.stat-label {
  display: block;
  font-size: 0.8rem;
  color: #666;
  font-weight: 500;
  margin-bottom: 0.3rem;
}

.stat-value {
  display: block;
  font-size: 1.2rem;
  font-weight: 700;
  color: #333;
}

.stocks-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 0.75rem;
}

.stock-item {
  padding: 1rem;
  background: #f5f5f5;
  border: 2px solid transparent;
  border-radius: 0.5rem;
  cursor: pointer;
  transition: all 0.3s ease;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.stock-item:hover {
  background: #efefef;
  border-color: #667eea;
}

.stock-item.active {
  background: #667eea;
  color: white;
  border-color: #667eea;
}

.stock-symbol {
  font-weight: 700;
  font-size: 0.95rem;
}

.stock-badge {
  opacity: 0.6;
}

.stock-item.active .stock-badge {
  opacity: 1;
}

.stock-detail-card {
  grid-column: 1 / -1;
}

.btn-close {
  background: rgba(255, 255, 255, 0.3);
  color: white;
  border: none;
  font-size: 1.5rem;
  cursor: pointer;
  padding: 0;
  width: 2rem;
  height: 2rem;
  border-radius: 0.3rem;
  transition: all 0.3s ease;
}

.btn-close:hover {
  background: rgba(255, 255, 255, 0.5);
}

.detail-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1rem;
  padding-bottom: 1rem;
  border-bottom: 1px solid #eee;
}

.detail-header h3 {
  margin: 0;
  font-size: 1.5rem;
}

.detail-period {
  font-size: 0.9rem;
  color: #666;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
}

.table-header,
.table-row {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 1rem;
  padding: 0.75rem;
  border-bottom: 1px solid #eee;
}

.table-header {
  background: #f5f5f5;
  font-weight: 700;
  font-size: 0.9rem;
  color: #666;
}

.table-row:last-child {
  border-bottom: none;
}

.col {
  text-align: right;
}

.col:first-child {
  text-align: left;
}

.loading {
  text-align: center;
  padding: 2rem 1rem;
  color: #999;
}

.no-data {
  text-align: center;
  padding: 1rem;
  color: #999;
}

.dashboard-footer {
  background: rgba(0, 0, 0, 0.4);
  color: white;
  text-align: center;
  padding: 1.5rem;
  margin-top: 2rem;
  font-size: 0.9rem;
}

.dashboard-footer p {
  margin: 0.5rem 0;
}

.nas100-card {
  grid-column: 1 / -1;
}

@media (max-width: 768px) {
  .dashboard-header {
    flex-direction: column;
    align-items: flex-start;
    gap: 1rem;
  }

  .header-actions {
    width: 100%;
    justify-content: space-between;
  }

  .header-content h1 {
    font-size: 1.5rem;
  }

  .stocks-list {
    grid-template-columns: repeat(auto-fit, minmax(80px, 1fr));
  }

  .table-header,
  .table-row {
    grid-template-columns: repeat(2, 1fr);
    font-size: 0.85rem;
  }

  .col {
    text-align: left;
  }
}
</style>
