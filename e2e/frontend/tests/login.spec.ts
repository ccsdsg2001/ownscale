import { dexPassword, dismissRename, expect, test } from './support/account'

// This spec drives the real SSO login/logout flow itself, so it can't
// reuse the "chromium" project's cached storageState (see
// playwright.config.ts) -- it needs to start every test unauthenticated.
test.use({ storageState: { cookies: [], origins: [] } })

test('signing in via SSO reaches the app, and logout returns to /login', async ({
  page,
  account,
}) => {
  // Provisioning a brand-new organization can take longer than Playwright's
  // default 30s test timeout on a completely fresh dev-up stack.
  test.setTimeout(90_000)

  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Ownscale' })).toBeVisible()

  await page.getByRole('link', { name: 'Sign in with SSO', exact: true }).click()
  await page.locator('#login').fill(account.email)
  await page.locator('#password').fill(dexPassword)
  await page.locator('#submit-login').click()

  await dismissRename(page, 5_000)

  await page.getByRole('button', { name: 'Logout' }).click()
  await expect(page).toHaveURL(/\/login/)
})

test('an unauthenticated visit to a protected page redirects to /login', async ({ page }) => {
  await page.goto('/devices')
  await expect(page).toHaveURL(/\/login\?next=%2Fdevices/)
})

test('a sign-in the provider did not complete is explained on a page', async ({ page }) => {
  const response = await page.goto('/auth/oidc1/callback')
  expect(response?.status()).toBe(400)
  await expect(page.getByRole('heading', { name: "Couldn't sign you in" })).toBeVisible()
  await expect(page.getByText("Signing in with your provider didn't complete")).toBeVisible()

  await page.getByRole('link', { name: 'Back to sign in' }).click()
  await expect(page).toHaveURL(/\/login$/)
})
