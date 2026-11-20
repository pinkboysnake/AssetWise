<script setup>
import { ExternalLink, LayoutGrid } from "lucide-vue-next";

const FINVIZ_MAP_URL = "https://finviz.com/map?t=sec&st=d1";
</script>

<template>
  <main class="finviz-map">
    <section>
      <LayoutGrid :size="36" class="icon" />
      <h1>标普500 板块热力图</h1>
      <p>
        Finviz 按板块和行业分组展示标普500成份股：方块大小代表市值，颜色代表当日涨跌幅。
      </p>
      <a
        class="open-button"
        :href="FINVIZ_MAP_URL"
        target="_blank"
        rel="noopener noreferrer"
      >
        在新窗口打开 Finviz 地图 <ExternalLink :size="15" />
      </a>
      <small>
        Finviz 不允许在其他网站中嵌入此页面，因此会在新的浏览器窗口中打开。地址：{{ FINVIZ_MAP_URL }}
      </small>
    </section>
  </main>
</template>

<style scoped>
.finviz-map { flex: 1; min-height: 0; overflow: auto; display: flex; align-items: center; justify-content: center; padding: 24px; }
section { max-width: 520px; padding: 32px; text-align: center; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); }
.icon { color: var(--accent); }
h1 { margin: 12px 0 8px; font-size: 20px; }
p { margin: 0 0 20px; color: var(--muted); line-height: 1.7; }
.open-button { display: inline-flex; align-items: center; gap: 8px; padding: 9px 18px; border-radius: 4px; background: var(--accent); color: #fff; text-decoration: none; font-weight: 500; }
.open-button:hover { filter: brightness(1.08); }
small { display: block; margin-top: 16px; color: var(--muted); line-height: 1.6; overflow-wrap: anywhere; }
</style>
