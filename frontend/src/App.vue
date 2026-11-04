<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import Login from "./components/Login.vue";
import MarketWorkspace from "./components/MarketWorkspace.vue";
import { clearSession, fetchCurrentUser, getToken } from "./api/authService";
import { applyTheme, readTheme } from "./theme";

const loading = ref(false);
const authenticated = ref(false);
const theme = ref(readTheme());
watch(theme, (value) => applyTheme(value), { immediate: true });

async function checkAuth() {
  if (!getToken()) {
    authenticated.value = false;
    loading.value = false;
    return;
  }
  loading.value = true;
  try {
    await fetchCurrentUser();
    authenticated.value = true;
  } catch {
    clearSession();
    authenticated.value = false;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  checkAuth();
  window.addEventListener("aw:auth-change", checkAuth);
});
onBeforeUnmount(() => {
  window.removeEventListener("aw:auth-change", checkAuth);
});
</script>

<template>
  <MarketWorkspace
    v-if="authenticated"
    :theme="theme"
    @update:theme="theme = $event"
  />
  <Login v-else-if="!loading" @logged-in="authenticated = true" />
  <div v-else class="boot-screen">
    <span class="boot-dot"></span>正在验证登录状态…
  </div>
</template>

<style scoped>
.boot-screen {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background: var(--bg);
  color: var(--muted);
  font:
    13px "IBM Plex Sans",
    "Noto Sans SC",
    sans-serif;
}
.boot-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
  animation: boot-pulse 1s ease-in-out infinite;
}
@keyframes boot-pulse {
  0%,
  100% {
    opacity: 0.25;
  }
  50% {
    opacity: 1;
  }
}
</style>
