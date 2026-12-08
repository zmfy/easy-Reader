import { describe, it, expect } from 'vitest'
import { generatePassword, passwordRules, passwordValid, weakPasswordRules } from './password-policy'

describe('passwordRules', () => {
  it('passes a strong password that is confirmed', () => {
    const r = passwordRules('Good#Pass1', 'Good#Pass1')
    expect(r).toEqual({ minLen: true, hasUpper: true, hasLower: true, hasNumber: true, hasSpecial: true, matched: true })
    expect(passwordValid(r)).toBe(true)
  })

  it.each([
    ['Go#d1', 'minLen'],
    ['good#pass1', 'hasUpper'],
    ['GOOD#PASS1', 'hasLower'],
    ['Good#Passx', 'hasNumber'],
    ['GoodPass12', 'hasSpecial'],
  ] as const)('flags %p as failing %s', (pw, rule) => {
    const r = passwordRules(pw, pw)
    expect(r[rule]).toBe(false)
    expect(passwordValid(r)).toBe(false)
  })

  it('requires the confirmation to match and not be empty', () => {
    expect(passwordRules('Good#Pass1', 'Good#Pass2').matched).toBe(false)
    expect(passwordRules('', '').matched).toBe(false)
  })

  it('rejects the default admin password', () => {
    expect(passwordValid(passwordRules('admin123', 'admin123'))).toBe(false)
  })
})

describe('weakPasswordRules', () => {
  it('只要求 8 位以上、不是 admin123、两次一致', () => {
    expect(passwordValid(weakPasswordRules('12345678', '12345678'))).toBe(true)
    expect(weakPasswordRules('1234567', '1234567').minLen).toBe(false)
    expect(weakPasswordRules('admin123', 'admin123').notDefault).toBe(false)
    expect(weakPasswordRules('12345678', '123456789').matched).toBe(false)
    expect(weakPasswordRules('', '').notDefault).toBe(false)
  })
})

describe('generatePassword', () => {
  it('always satisfies every rule', () => {
    for (let i = 0; i < 200; i++) {
      const pw = generatePassword()
      expect(pw).toHaveLength(16)
      expect(passwordValid(passwordRules(pw, pw))).toBe(true)
    }
  })

  it('avoids look-alike characters so it can be copied by hand', () => {
    for (let i = 0; i < 200; i++) expect(generatePassword()).not.toMatch(/[O0Il1|`'"\\]/)
  })

  it('differs between calls', () => {
    expect(generatePassword()).not.toBe(generatePassword())
  })
})
