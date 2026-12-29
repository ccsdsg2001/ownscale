import type { Browser, Page } from '@playwright/test'
import { baseURL, localTLS } from '../connectivity/environment'
import { dismissRename, expect, submitSignIn } from './account'

// newPage opens a page in its own logged-out browser context.
export async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    ignoreHTTPSErrors: localTLS,
  })
  return context.newPage()
}

// waitForLanding waits until page's login flow ends, wherever that is.
export async function waitForLanding(page: Page): Promise<void> {
  await page.waitForURL((url) => url.origin === baseURL && !url.pathname.startsWith('/auth/'), {
    timeout: 30_000,
  })
}

// submitAndLand signs page in as email through Dex and waits until the login
// flow ends.
export async function submitAndLand(page: Page, email: string): Promise<void> {
  await submitSignIn(page, email)
  await waitForLanding(page)
}

export async function orgDomain(page: Page): Promise<string> {
  const session = await page.request.get('/api/session').then((r) => r.json())
  return session.organization.Domain
}

interface MemberList {
  canManage: boolean
  callerId: string
  members: { id: string; role: string }[]
}

// isNew reports whether page's sign-in created its account.
async function isNew(page: Page): Promise<boolean> {
  const res = await page.request.get('/api/session')
  // 401: they were asked whether to join an organization.
  if (!res.ok()) return false
  const { user } = await res.json()
  return Date.parse(user.LastLoginAt.Time) - Date.parse(user.CreatedAt) < 5_000
}

// signUpOwner signs the first of accounts up with its own organization. The
// organizations a client may use per hour are limited, so the others only
// sign in, to be deleted, if an interrupted run left the first one behind.
// Tests must therefore delete the first account last.
export async function signUpOwner(accounts: { page: Page; email: string }[]): Promise<void> {
  const [owner] = accounts
  await submitAndLand(owner.page, owner.email)
  if (!(await isNew(owner.page))) {
    for (const { page, email } of accounts.slice(1)) await submitAndLand(page, email)
    await deleteAccounts(accounts.map((a) => a.page).reverse())
    await submitAndLand(owner.page, owner.email)
    expect(await isNew(owner.page), `${owner.email} still has an account`).toBe(true)
  }
  await dismissRename(owner.page)
}

// removeMembers removes everybody but the owner and page's own account from
// page's organization, if it's signed in to one it manages.
export async function removeMembers(page: Page): Promise<void> {
  const res = await page.request.get('/api/members')
  if (!res.ok()) return
  const { canManage, callerId, members } = (await res.json()) as MemberList
  if (!canManage) return
  for (const m of members)
    if (m.id !== callerId && m.role !== 'owner') await page.request.delete(`/api/members/${m.id}`)
}

// deleteAccounts deletes the account each page is signed in to, if any.
// Managers remove everybody else first: suspended members can't delete their
// own account, and an owner can only be deleted once alone.
export async function deleteAccounts(pages: Page[]): Promise<void> {
  for (const page of pages) await removeMembers(page)
  for (const page of pages) {
    const res = await page.request.delete('/api/account')
    // 401: there is no account.
    expect([200, 204, 401], `DELETE /api/account: HTTP ${res.status()}`).toContain(res.status())
  }
}
