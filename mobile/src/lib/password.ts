/** The server's rules (web: AuthPage, ChangePasswordPage). */
export const PASSWORD_RULES = [
  { key: 'auth.ruleLength', test: (p: string) => p.length >= 8 },
  { key: 'auth.ruleUppercase', test: (p: string) => /[A-ZА-ЯЁІЇЄ]/.test(p) },
  { key: 'auth.ruleNumber', test: (p: string) => /[0-9]/.test(p) },
];

export const isStrongPassword = (password: string) =>
  PASSWORD_RULES.every((rule) => rule.test(password));
