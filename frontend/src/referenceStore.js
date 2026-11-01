import { markRaw, reactive } from "vue";
import { fetchStockData } from "./api/stockService";
import { cleanRows } from "./strategies";

// 策略回测用的参考指数/汇率 10 年日线，整个页面会话内共享
export const referenceRows = reactive({});
const pending = new Set();

export function loadReferenceRows(codes) {
  for (const code of codes) {
    if (referenceRows[code]?.length || pending.has(code)) continue;
    pending.add(code);
    fetchStockData(code, "10y")
      .then((response) => {
        referenceRows[code] = markRaw(cleanRows(response.data?.data));
      })
      .catch(() => {})
      .finally(() => pending.delete(code));
  }
}
