const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Returns the error text for the school email field, or '' when it is fine
export const emailError = (value: string) => {
  const email = value.trim()
  if (!email) return 'Fyll i din skolmejl'
  if (!EMAIL.test(email)) return 'Skolmejlen ser inte ut som en e-postadress'
  return ''
}
