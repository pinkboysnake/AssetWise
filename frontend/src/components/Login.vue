<script setup>
import { onMounted, ref } from "vue";
import {
  Activity,
  LogIn,
  Lock,
  ShieldCheck,
  User,
  UserPlus,
} from "lucide-vue-next";
import {
  fetchAuthOptions,
  fetchCaptcha,
  login,
  register,
  saveSession,
} from "../api/authService";

const emit = defineEmits(["logged-in"]);

const mode = ref("login");
const username = ref("");
const password = ref("");
const confirmPassword = ref("");
const captchaCode = ref("");
const captchaImage = ref("");
const captchaId = ref("");
const captchaLoading = ref(false);
const loading = ref(false);
const error = ref("");
const allowRegister = ref(false);

async function refreshCaptcha() {
  captchaLoading.value = true;
  try {
    const result = await fetchCaptcha();
    captchaImage.value = result.data.image;
    captchaId.value = result.data.captcha_id;
  } catch (e) {
    error.value = e.message || "验证码加载失败，请稍后重试";
  } finally {
    captchaLoading.value = false;
  }
}

function switchMode(next) {
  if (next === mode.value) return;
  mode.value = next;
  error.value = "";
  password.value = "";
  confirmPassword.value = "";
  captchaCode.value = "";
  refreshCaptcha();
}

function validate() {
  if (!username.value.trim() || !password.value || !captchaCode.value.trim()) {
    error.value = "请填写用户名、密码和验证码";
    return false;
  }
  if (mode.value === "register") {
    if (password.value.length < 8) {
      error.value = "密码长度至少 8 位";
      return false;
    }
    if (password.value !== confirmPassword.value) {
      error.value = "两次输入的密码不一致";
      return false;
    }
  }
  return true;
}

async function submit() {
  if (!validate()) return;
  loading.value = true;
  error.value = "";
  const captchaIdValue = captchaId.value;
  try {
    const call = mode.value === "register" ? register : login;
    const result = await call(
      username.value.trim(),
      password.value,
      captchaIdValue,
      captchaCode.value.trim(),
    );
    saveSession(result.data.access_token, result.data.username);
    emit("logged-in");
  } catch (e) {
    error.value = e.message || "操作失败，请稍后重试";
    captchaCode.value = "";
    refreshCaptcha();
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  refreshCaptcha();
  fetchAuthOptions()
    .then((result) => {
      allowRegister.value = Boolean(result.data?.register);
    })
    .catch(() => {});
});
</script>

<template>
  <div class="login-page">
    <div class="login-card">
      <div class="login-brand">
        <span class="login-brand-mark"><Activity :size="24" /></span>
        <div>
          <strong>Asset<em>Wise</em></strong>
          <p>资产策略分析系统</p>
        </div>
      </div>

      <div v-if="allowRegister" class="login-tabs" role="tablist">
        <button
          :class="{ active: mode === 'login' }"
          role="tab"
          :aria-selected="mode === 'login'"
          @click="switchMode('login')"
        >
          <LogIn :size="14" />登录
        </button>
        <button
          :class="{ active: mode === 'register' }"
          role="tab"
          :aria-selected="mode === 'register'"
          @click="switchMode('register')"
        >
          <UserPlus :size="14" />注册
        </button>
      </div>

      <h1>{{ mode === "login" ? "登录账户" : "创建账户" }}</h1>
      <p class="login-sub">
        {{
          mode === "login"
            ? "请使用用户名、密码与验证码登录"
            : "注册新账户，注册成功后将自动登录"
        }}
      </p>

      <form class="login-form" @submit.prevent="submit">
        <label class="login-field">
          <span class="login-label">用户名</span>
          <div class="login-input">
            <User :size="15" />
            <input
              v-model="username"
              type="text"
              :placeholder="
                mode === 'register'
                  ? '3-32 位字母、数字或下划线'
                  : '请输入用户名'
              "
              autocomplete="username"
              @keyup.enter="submit"
            />
          </div>
        </label>

        <label class="login-field">
          <span class="login-label">密码</span>
          <div class="login-input">
            <Lock :size="15" />
            <input
              v-model="password"
              type="password"
              :placeholder="mode === 'register' ? '至少 8 位' : '请输入密码'"
              :autocomplete="
                mode === 'register' ? 'new-password' : 'current-password'
              "
              @keyup.enter="submit"
            />
          </div>
        </label>

        <label v-if="mode === 'register'" class="login-field">
          <span class="login-label">确认密码</span>
          <div class="login-input">
            <Lock :size="15" />
            <input
              v-model="confirmPassword"
              type="password"
              placeholder="请再次输入密码"
              autocomplete="new-password"
              @keyup.enter="submit"
            />
          </div>
        </label>

        <label class="login-field">
          <span class="login-label">验证码</span>
          <div class="login-captcha">
            <div class="login-input">
              <ShieldCheck :size="15" />
              <input
                v-model="captchaCode"
                type="text"
                maxlength="4"
                placeholder="不区分大小写"
                autocomplete="off"
                @keyup.enter="submit"
              />
            </div>
            <button
              type="button"
              class="captcha-image"
              :class="{ loading: captchaLoading }"
              title="看不清？点击刷新"
              aria-label="刷新验证码"
              @click="refreshCaptcha"
            >
              <img v-if="captchaImage" :src="captchaImage" alt="验证码" />
              <span v-else>{{
                captchaLoading ? "加载中…" : "获取失败，点击重试"
              }}</span>
            </button>
          </div>
        </label>

        <p v-if="error" class="login-error" role="alert">{{ error }}</p>

        <button
          class="login-submit"
          type="submit"
          :disabled="loading || captchaLoading"
        >
          <LogIn v-if="mode === 'login'" :size="16" />
          <UserPlus v-else :size="16" />
          {{ loading ? "提交中…" : mode === "login" ? "登 录" : "注 册" }}
        </button>
      </form>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--bg);
  font-family: "IBM Plex Sans", "Noto Sans SC", sans-serif;
}
.login-card {
  width: 100%;
  max-width: 388px;
  padding: 30px 34px 26px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 16px 40px #00000012;
  color: var(--text);
}
.login-brand {
  display: flex;
  align-items: center;
  gap: 12px;
}
.login-brand-mark {
  width: 42px;
  height: 42px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  background: var(--accent);
  color: var(--bg);
}
.login-brand strong {
  display: block;
  font-size: 19px;
  font-weight: 700;
  letter-spacing: 0;
}
.login-brand strong em {
  font-style: normal;
  color: var(--accent);
}
.login-brand p {
  margin: 2px 0 0;
  font-size: 11px;
  color: var(--muted);
}
.login-tabs {
  display: flex;
  gap: 22px;
  margin-top: 22px;
  border-bottom: 1px solid var(--border);
}
.login-tabs button {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 2px;
  background: none;
  border: 0;
  border-bottom: 2px solid transparent;
  color: var(--muted);
  font-size: 13px;
  cursor: pointer;
}
.login-tabs button.active {
  color: var(--text);
  border-bottom-color: var(--accent);
}
.login-card h1 {
  margin: 20px 0 0;
  font-size: 21px;
  font-weight: 600;
}
.login-sub {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--muted);
}
.login-form {
  margin-top: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.login-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.login-label {
  font-size: 11px;
  color: var(--muted);
}
.login-input {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 40px;
  padding: 0 12px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 5px;
  color: var(--muted);
  transition: border-color 0.15s;
}
.login-input:focus-within {
  border-color: var(--accent);
}
.login-input input {
  flex: 1;
  min-width: 0;
  height: 100%;
  background: transparent;
  border: 0;
  outline: 0;
  color: var(--text);
  font-size: 13px;
}
.login-input input::placeholder {
  color: var(--muted);
}
.login-captcha {
  display: flex;
  gap: 10px;
}
.login-captcha .login-input {
  flex: 1;
}
.captcha-image {
  width: 120px;
  height: 40px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  padding: 0;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 5px;
  cursor: pointer;
  overflow: hidden;
}
.captcha-image:hover {
  border-color: var(--accent);
}
.captcha-image img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.captcha-image span {
  font-size: 10px;
  color: var(--muted);
}
.captcha-image.loading {
  pointer-events: none;
  opacity: 0.55;
}
.login-error {
  margin: 0;
  padding: 9px 12px;
  background: color-mix(in srgb, var(--red) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--red) 30%, transparent);
  border-radius: 5px;
  color: var(--red);
  font-size: 12px;
}
.login-submit {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 42px;
  margin-top: 2px;
  background: var(--accent);
  border: 0;
  border-radius: 5px;
  color: var(--bg);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s;
}
.login-submit:hover:not(:disabled) {
  filter: brightness(0.94);
}
.login-submit:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
