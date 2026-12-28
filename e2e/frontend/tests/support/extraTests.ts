/**
 * extraTestEnabled reports whether EXTRA_TESTS (e.g. "serve,other") opts test name
 * in. Extra tests are opt-in because they cost something on the stack under test,
 * like a Let's Encrypt certificate.
 */
export function extraTestEnabled(name: string, env = process.env.EXTRA_TESTS ?? ''): boolean {
  const tests = env
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)
  // Fail on <domain>:<test> entries instead of silently skipping the test.
  const bad = tests.find((t) => t.includes(':'))
  if (bad) throw new Error(`EXTRA_TESTS entry "${bad}" is not a test name`)
  return tests.includes(name)
}
