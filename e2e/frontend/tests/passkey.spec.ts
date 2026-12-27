import { randomBytes } from 'node:crypto'
import { dismissRename, expect, test } from './support/account'
import { confirmDialog } from './support/confirm'
import { addVirtualAuthenticator } from './support/webauthn'

const PASSKEY_IDENTITY_NAME = 'passkey'

// A passkey would keep working after the identity provider disables the user.
test('an SSO account cannot add a passkey', async ({ page }) => {
  const listed = page.waitForResponse('**/api/passkeys')
  await page.goto('/user-settings')
  expect((await (await listed).json()).passkeys).toEqual([])
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Passkeys' })).toBeHidden()

  const added = await page.request.post('/api/passkeys/register/begin', { data: {} })
  expect(added.status()).toBe(403)
})

// Self-registers a throwaway passkey user, signs back in with the same
// passkey and then a second one, and deletes the account and its org so runs
// leave nothing behind.
test.describe('signing up with a passkey', () => {
  // test.use at file scope would also log out the test above.
  test.use({ storageState: { cookies: [], origins: [] } })

  test('a new passkey user can sign back in, add a passkey and delete their account', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const username = `e2e-${randomBytes(4).toString('hex')}`
    const first = await addVirtualAuthenticator(page)

    await page.goto('/login')
    await page.getByRole('link', { name: 'Create an account' }).click()
    await expect(page).toHaveURL(/\/signup/)
    await page.locator('#passkey-username').fill(username)
    await page.getByRole('button', { name: 'Continue with passkey' }).click()
    const logout = page.getByRole('button', { name: 'Logout' })
    await dismissRename(page, 60_000)
    try {
      await logout.click()
      await expect(page).toHaveURL(/\/login/)
      await page.getByRole('button', { name: 'Sign in with a passkey' }).click()
      await dismissRename(page, 15_000)
      const session = await page.request.get('/api/session').then((r) => r.json())
      expect(session.user?.Name).toBe(username)

      // The list must have loaded before adding: a load still in flight would
      // replace the new row with its older result.
      await page.goto('/user-settings')
      await expect(page.getByText('You only have one passkey.')).toBeVisible()

      // Swapping authenticators stands in for losing the first device.
      await first.client.send('WebAuthn.removeVirtualAuthenticator', {
        authenticatorId: first.authenticatorId,
      })
      await addVirtualAuthenticator(page)
      await page.getByRole('button', { name: 'Add a passkey' }).click()
      const nameDialog = page.getByRole('dialog')
      await nameDialog.getByRole('textbox').fill('Second passkey')
      await nameDialog.getByRole('button', { name: 'Add passkey', exact: true }).click()
      const row = page.getByRole('row').filter({ hasText: 'Second passkey' })
      await expect(row).toBeVisible({ timeout: 15_000 })

      await logout.click()
      await expect(page).toHaveURL(/\/login/)
      await page.getByRole('button', { name: 'Sign in with a passkey' }).click()
      await dismissRename(page, 15_000)

      await page.goto('/user-settings')
      await row.getByRole('button', { name: 'Delete' }).click()
      await confirmDialog(page, 'Delete passkey')
      await expect(row).toBeHidden()
    } finally {
      const deleted = await page.request.delete('/api/account')
      expect(deleted.ok(), `DELETE /api/account: HTTP ${deleted.status()}`).toBeTruthy()
    }
    expect((await page.request.get('/api/session')).ok()).toBeFalsy()
  })
})
