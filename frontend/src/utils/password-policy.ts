/** 与后端 strongPasswordSchema 一致的密码规则（管理员重置、自己改密码共用） */
export interface PasswordRules {
  minLen: boolean
  hasUpper: boolean
  hasLower: boolean
  hasNumber: boolean
  hasSpecial: boolean
  matched: boolean
}

export function passwordRules(password: string, confirm: string): PasswordRules {
  return {
    minLen: password.length >= 8 && password.length <= 100,
    hasUpper: /[A-Z]/.test(password),
    hasLower: /[a-z]/.test(password),
    hasNumber: /[0-9]/.test(password),
    hasSpecial: /[!@#$%^&*()\-_=+[\]{};':"\\|,.<>/?`~]/.test(password),
    matched: password.length > 0 && password === confirm,
  }
}

export function passwordValid(rules: PasswordRules | WeakPasswordRules | Record<string, boolean>): boolean {
  return Object.values(rules).every(Boolean)
}

/** 与后端 weakPasswordSchema 一致：用户确认风险后只要求长度（8 位），且不能是公开的初始密码 */
export const DEFAULT_ADMIN_PASSWORD = 'admin123'

export interface WeakPasswordRules {
  minLen: boolean
  notDefault: boolean
  matched: boolean
}

export function weakPasswordRules(password: string, confirm: string): WeakPasswordRules {
  return {
    minLen: password.length >= 8 && password.length <= 100,
    notDefault: password.length > 0 && password !== DEFAULT_ADMIN_PASSWORD,
    matched: password.length > 0 && password === confirm,
  }
}

// 生成密码用的字符：去掉 O0 Il1 等容易看错的字符，符号只用常见、好输入的
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const LOWER = 'abcdefghijkmnopqrstuvwxyz'
const DIGIT = '23456789'
const SYMBOL = '!@#$%^&*-_=+?'

function randomIndex(n: number): number {
  // 拒绝采样，避免取模偏差
  const limit = Math.floor(0x100000000 / n) * n
  const buf = new Uint32Array(1)
  do crypto.getRandomValues(buf); while (buf[0] >= limit)
  return buf[0] % n
}

/** 生成满足全部规则的随机强密码：四类字符各至少一个，其余随机，最后打乱顺序 */
export function generatePassword(length = 16): string {
  const all = UPPER + LOWER + DIGIT + SYMBOL
  const chars = [UPPER, LOWER, DIGIT, SYMBOL].map(set => set[randomIndex(set.length)])
  while (chars.length < length) chars.push(all[randomIndex(all.length)])
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}
