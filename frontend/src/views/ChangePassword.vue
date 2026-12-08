<template>
  <div class="auth-page">
    <div class="auth-card">
      <div class="auth-header">
        <span v-if="!forced" class="pwd-icon"><IconKey :size="22" :stroke-width="1.75" /></span>
        <h1 class="auth-title">{{ forced ? '设置新密码' : '修改密码' }}</h1>
        <p v-if="!forced" class="auth-subtitle">修改后，此账号在其他设备上的登录会失效，需要重新登录。</p>
      </div>

      <!-- 默认密码账号：说明为什么必须改、改了会怎样，避免老用户以为出了故障 -->
      <div v-if="forced" class="notice" role="alert">
        <div class="notice-head">
          <span class="notice-icon"><IconShieldLock :size="18" :stroke-width="1.75" /></span>
          <span class="notice-title">为了安全，需要先设置一个新密码</span>
        </div>
        <p>你正在使用系统的初始密码 <code>admin123</code>，这个密码是公开的，任何能访问到这台 NAS 的人都能用它登录。</p>
        <ul>
          <li><IconCheck :size="15" :stroke-width="2.25" />只需设置一次，之后用新密码登录</li>
          <li><IconCheck :size="15" :stroke-width="2.25" />书库、书架、阅读进度和书签都不受影响</li>
          <li><IconCheck :size="15" :stroke-width="2.25" />其他设备上的登录会失效，用新密码重新登录即可</li>
        </ul>
      </div>

      <form class="auth-form" @submit.prevent="submit">
        <label v-if="!currentPrefilled" class="auth-field">
          <span>当前密码</span>
          <el-input size="large" v-model="form.current" type="password" show-password autocomplete="current-password" placeholder="请输入当前密码" />
        </label>
        <!-- 标题行里有按钮，不能用 label：点标题文字会触发其中第一个按钮 -->
        <div class="auth-field">
          <span class="field-head">
            新密码
            <span class="gen-actions">
              <el-button link type="primary" @click="generate"><IconWand :size="15" :stroke-width="2" />生成强密码</el-button>
              <el-button v-if="generated" link type="primary" @click="copyGenerated"><IconCopy :size="15" :stroke-width="2" />复制</el-button>
            </span>
          </span>
          <el-input size="large" v-model="form.next" :type="generated ? 'text' : 'password'" :show-password="!generated" autocomplete="new-password" placeholder="请输入新密码" @input="generated = false" />
        </div>
        <label class="auth-field">
          <span>确认新密码</span>
          <el-input size="large" v-model="form.confirm" :type="generated ? 'text' : 'password'" :show-password="!generated" autocomplete="new-password" placeholder="再次输入新密码" @input="generated = false" />
        </label>
        <p v-if="generated" class="gen-tip">已生成并填好，请先复制保存到密码管理器（或让浏览器记住密码），再点「确认修改」。</p>

        <el-checkbox :model-value="weak" class="weak-toggle" @change="onWeakToggle">使用简单密码（不推荐）</el-checkbox>

        <ul class="rules">
          <li v-for="r in ruleList" :key="r.key" :class="rules[r.key] ? 'pass' : 'fail'">
            <component :is="rules[r.key] ? IconCheck : IconX" :size="14" :stroke-width="2.5" class="rule-icon" />{{ r.label }}
          </li>
        </ul>

        <div v-if="errorMsg" class="auth-error">{{ errorMsg }}</div>

        <div class="actions">
          <el-button v-if="forced" size="large" @click="logout">退出登录</el-button>
          <el-button v-else size="large" @click="goBack">返回</el-button>
          <el-button type="primary" size="large" native-type="submit" :loading="loading" :disabled="!canSubmit">确认修改</el-button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, h, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { IconCheck, IconCopy, IconKey, IconShieldLock, IconWand, IconX } from '@tabler/icons-vue'
import { useAuthStore } from '@/stores/auth'
import { generatePassword, passwordRules, passwordValid, weakPasswordRules } from '@/utils/password-policy'
import { copyText } from '@/utils/clipboard'

const authStore = useAuthStore()
const router = useRouter()

const forced = computed(() => !!authStore.user?.mustChangePassword)
// 刚用默认密码登录时，当前密码就是刚输入的那个，不必再填（刷新页面后没有，则显示输入框）
const currentPrefilled = ref(!!authStore.pendingCurrentPassword)
const form = reactive({ current: authStore.pendingCurrentPassword ?? '', next: '', confirm: '' })
const loading = ref(false)
const errorMsg = ref('')

// 刚生成的密码以明文显示，方便抄下或复制；用户手动改动后恢复为密文
const generated = ref(false)

function generate() {
  const pw = generatePassword()
  form.next = pw
  form.confirm = pw
  generated.value = true
}

async function copyGenerated() {
  if (await copyText(form.next)) ElMessage.success('已复制，请保存到密码管理器')
  else ElMessage.warning('复制失败，请手动选中密码复制')
}

// 简单密码：用户在弹窗里确认过风险和免责声明后才启用，只要求 8 位以上且不能是初始密码
const weak = ref(false)

// 风险说明 + 免责声明（弹窗渲染在 body 下，scoped 样式不生效，用行内样式 + 主题变量）
const WEAK_RISKS = [
  '简单密码更容易被猜中，或被程序批量尝试破解。',
  '这台 NAS 能从外网访问时，别人登录后可以查看、修改甚至删除你的书库、书架和阅读记录。',
  '和其他网站共用同一个密码时，任何一处泄露都会连累这里。',
]
const WEAK_DISCLAIMER = '免责声明：选择使用简单密码，即表示你已了解并接受上述风险。因密码过于简单或与其他网站共用，'
  + '导致账号被盗用、数据被查看、修改、删除或泄露等后果，由你自行承担，简单书房及其开发者不承担责任。'

function weakPasswordWarning() {
  return h('div', { style: 'line-height: 1.7' }, [
    h('ul', { style: 'margin: 0 0 10px; padding-left: 18px' }, WEAK_RISKS.map(t => h('li', t))),
    h('p', { style: 'margin: 0; padding: 8px 10px; border-radius: 6px; font-size: 12px; color: var(--text-1); background: var(--bg-2)' }, WEAK_DISCLAIMER),
  ])
}

async function onWeakToggle(checked: boolean | string | number) {
  if (!checked) { weak.value = false; return }
  try {
    await ElMessageBox.confirm(weakPasswordWarning(), '使用简单密码的风险', {
      type: 'warning',
      confirmButtonText: '我已了解风险并同意，仍要使用',
      cancelButtonText: '取消',
    })
    weak.value = true
  } catch { /* 取消：保持强密码 */ }
}

const strongRuleList = [
  { key: 'minLen', label: '至少 8 位' },
  { key: 'hasUpper', label: '至少 1 个大写字母' },
  { key: 'hasLower', label: '至少 1 个小写字母' },
  { key: 'hasNumber', label: '至少 1 个数字' },
  { key: 'hasSpecial', label: '至少 1 个特殊字符（如 !@#$%^&*）' },
  { key: 'matched', label: '两次密码一致' },
]
const weakRuleList = [
  { key: 'minLen', label: '至少 8 位' },
  { key: 'notDefault', label: '不能是初始密码 admin123' },
  { key: 'matched', label: '两次密码一致' },
]
const rules = computed<Record<string, boolean>>(() => weak.value
  ? { ...weakPasswordRules(form.next, form.confirm) }
  : { ...passwordRules(form.next, form.confirm) })
const ruleList = computed(() => weak.value ? weakRuleList : strongRuleList)
const canSubmit = computed(() => !!form.current && passwordValid(rules.value))

async function submit() {
  if (!canSubmit.value || loading.value) return
  loading.value = true
  errorMsg.value = ''
  const wasForced = forced.value
  try {
    await authStore.changePassword(form.current, form.next, weak.value)
    ElMessage.success(wasForced ? '新密码已设置，下次请用新密码登录' : '密码已修改')
    router.replace('/library')
  } catch (err: unknown) {
    errorMsg.value = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || '修改失败，请重试'
    // 带过来的当前密码不对（极少见，如别处刚改过密码）：显示输入框让用户自己填
    if (errorMsg.value === '当前密码不正确') { currentPrefilled.value = false; form.current = '' }
  } finally {
    loading.value = false
  }
}

function goBack() {
  if (window.history.length > 1) router.back()
  else router.replace('/library')
}

async function logout() {
  await authStore.logout()
  router.replace('/login')
}
</script>

<style scoped>
.pwd-icon {
  margin-bottom: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.notice {
  margin-bottom: 22px;
  padding: 16px;
  border-radius: var(--radius-md);
  /* 颜色全部取自当前主题：主色 --accent 淡铺底色，文字用主题文字色 */
  background: color-mix(in srgb, var(--accent) 7%, var(--card-bg));
  border: 1px solid color-mix(in srgb, var(--accent) 20%, var(--card-border));
}

.notice-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.notice-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.notice-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--card-title);
}

.notice p {
  margin: 10px 0 8px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-1);
}

.notice code {
  padding: 1px 6px;
  border-radius: 4px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  font-family: ui-monospace, Menlo, Consolas, monospace;
}

.notice ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  color: var(--text-1);
}

.notice li { display: flex; align-items: flex-start; gap: 6px; line-height: 1.6; }
.notice li svg { flex: none; margin-top: 3px; color: var(--accent); }

.field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.gen-actions { display: inline-flex; align-items: center; gap: 4px; }
.gen-actions .el-button { gap: 4px; font-size: 13px; }
.gen-actions .el-button + .el-button { margin-left: 8px; }

.gen-tip {
  margin: -6px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-2);
}

.rules {
  list-style: none;
  margin: 0;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: var(--bg-2);
  border-radius: var(--radius-md);
  font-size: 13px;
}

.weak-toggle { align-self: flex-start; height: auto; }

.rules li { display: flex; align-items: center; gap: 8px; transition: color 0.2s ease; }
.rules li.pass { color: var(--success); }
.rules li.fail { color: var(--text-2); }
.rule-icon { flex: none; }

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}
</style>
