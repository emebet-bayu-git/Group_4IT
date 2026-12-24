const ETHIOPIAN_MOBILE_PHONE_PATTERN = /^(09|07)\d{8}$/
const PHONE_FORMATTING_PATTERN = /^[+\d\s()./-]+$/

export function normalizeEthiopianMobilePhone(value) {
  const phone = String(value ?? '').trim()
  if (!PHONE_FORMATTING_PATTERN.test(phone)) return phone

  const compact = phone.replace(/[\s()./-]/g, '')
  if (/^\+251[97]\d{8}$/.test(compact)) {
    return `0${compact.slice(4)}`
  }
  return compact
}

export function isValidEthiopianMobilePhone(value) {
  return ETHIOPIAN_MOBILE_PHONE_PATTERN.test(normalizeEthiopianMobilePhone(value))
}
