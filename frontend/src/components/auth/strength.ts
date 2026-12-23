// From Login Animation v5 by CodeXr UI, (c) 2026 CodeXr UI, used under the CodeXr UI License. The rules are unchanged.
// How strong a password is, in the field's own words.
// Length wins: 15 characters or more is strong, unless it is a common pattern.

export const MIN = 15

const COMMON = ['password', 'qwerty', 'letmein', 'welcome', 'admin', 'iloveyou', 'dragon', 'monkey', 'football', 'sunshine', 'login', 'summer', 'winter', 'spring', 'autumn']

function isCommon(pw: string) {
  const low = pw.toLowerCase()
  if (/^[a-z]+[\d!@#$%^&*?._-]+$/i.test(pw)) return true // a word, then digits or symbols: summer2026!
  if (/(.)\1{3,}/.test(pw)) return true // aaaa
  if (/(0123|1234|2345|3456|4567|5678|6789|abcd|qwer|asdf)/.test(low)) return true
  return pw.length >= 6 && COMMON.some((w) => low === w || (low.startsWith(w) && /^[\d!@#$%^&*?._-]*$/.test(low.slice(w.length))))
}

export type Rating = { level: 'empty' | 'common' | 'weak' | 'strong'; words?: number }
export function rate(pw: string): Rating {
  if (!pw) return { level: 'empty' }
  if (isCommon(pw)) return { level: 'common' }
  if (pw.length < MIN) {
    const left = MIN - pw.length
    return { level: 'weak', words: left > 10 ? 3 : left > 6 ? 2 : 1 }
  }
  return { level: 'strong' }
}
