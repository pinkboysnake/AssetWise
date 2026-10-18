<script setup>
import { onMounted, onUnmounted, ref } from "vue";

const now = ref(new Date());
let timer;

onMounted(() => {
  timer = setInterval(() => {
    now.value = new Date();
  }, 1000);
});

onUnmounted(() => clearInterval(timer));
</script>

<template>
  <span class="chart-time"
    >{{ now.toLocaleTimeString("zh-CN", { hour12: false }) }}
    <span
      >UTC{{ -now.getTimezoneOffset() / 60 >= 0 ? "+" : ""
      }}{{ -now.getTimezoneOffset() / 60 }}</span
    ></span
  >
</template>
