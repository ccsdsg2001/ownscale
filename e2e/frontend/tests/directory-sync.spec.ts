import type { APIRequestContext, APIResponse, Page } from '@playwright/test'
import { baseDomain, localTLS } from './connectivity/environment'
import { expect, signIn, submitDexLogin, test } from './support/account'
import { confirmDialog } from './support/confirm'
import { startPendingLogin } from './support/pendingLogin'
import {
  registerRealMachine,
  teardownRealMachine,
  trafficBetween,
  type RealMachine,
} from './support/realMachine'
import { deleteAccounts, newPage, orgDomain, submitAndLand } from './support/throwaway'

const owner = 'kkkk@scim.test'
const leaver = 'leaver@scim.test'
const outsider = 'outsider@other-scim.test'

test.describe.configure({ timeout: 300_000 })

// Directory sends SCIM requests the way identity providers do: with a token
// and no session.
class Directory {
  constructor(
    private readonly request: APIRequestContext,
    private readonly url: string,
    private readonly token: string,
  ) {}

  send(method: string, path: string, data?: unknown): Promise<APIResponse> {
    return this.request.fetch(this.url + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/scim+json',
      },
      data: data === undefined ? undefined : JSON.stringify(data),
    })
  }

  async json(method: string, path: string, data?: unknown) {
    const res = await this.send(method, path, data)
    expect(res.ok(), `${method} ${path}: HTTP ${res.status()} ${await res.text()}`).toBe(true)
    return res.json()
  }
}

const listResponse = 'urn:ietf:params:scim:api:messages:2.0:ListResponse'
const patchOp = 'urn:ietf:params:scim:api:messages:2.0:PatchOp'
const userSchema = 'urn:ietf:params:scim:schemas:core:2.0:User'

// connectDirectory turns on auto-join and creates a SCIM token in the console.
async function connectDirectory(page: Page, domain: string): Promise<Directory> {
  await page.goto('/invitations')
  await page.getByRole('button', { name: `Let SSO accounts at ${domain} join` }).click()
  await page.getByRole('button', { name: 'Create SCIM token' }).click()
  const dialog = page.getByRole('dialog')
  const url = await dialog.getByLabel('SCIM URL').inputValue()
  const token = await dialog.getByLabel('Token').inputValue()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('None yet.')).toBeVisible()
  return new Directory(await newAPI(), url, token)
}

let newAPI: () => Promise<APIRequestContext>
let ownerPage: Page
let leaverPage: Page
let outsiderPage: Page
let apis: APIRequestContext[]
// leaverID is what an identity provider sends as the leaver's externalId.
let leaverID: string

test.beforeEach(async ({ browser, playwright }) => {
  apis = []
  newAPI = async () => {
    const api = await playwright.request.newContext({ ignoreHTTPSErrors: localTLS })
    apis.push(api)
    return api
  }
  ownerPage = await newPage(browser)
  leaverPage = await newPage(browser)
  outsiderPage = await newPage(browser)

  // An interrupted run may have left accounts behind, the leaver's suspended.
  for (const [page, email] of [
    [ownerPage, owner],
    [outsiderPage, outsider],
    [leaverPage, leaver],
  ] as const) {
    await submitAndLand(page, email)
    if (page === leaverPage) {
      const session = await page.request.get('/api/session').then((r) => r.json())
      leaverID = session.user.ProviderUserID
    }
    await deleteAccounts([page])
  }
})

test.afterEach(async () => {
  const pages = [ownerPage, leaverPage, outsiderPage]
  try {
    await deleteAccounts(pages)
  } finally {
    for (const page of pages) await page.context().close()
    for (const api of apis) await api.dispose()
  }
})

test('a directory adds a colleague and suspends them when they leave', async ({ browser }) => {
  await signIn(ownerPage, owner)
  const org = (await orgDomain(ownerPage)).replace(`.${baseDomain}`, '')
  const directory = await connectDirectory(ownerPage, 'scim.test')

  // Okta looks a user up before creating them.
  const filter = encodeURIComponent(`userName eq "${leaver}"`)
  const none = await directory.json('GET', `/Users?filter=${filter}`)
  expect(none).toMatchObject({ schemas: [listResponse], totalResults: 0 })
  const created = await directory.json('POST', '/Users', {
    schemas: [userSchema],
    externalId: leaverID,
    userName: leaver,
    active: true,
    displayName: 'Leaver',
    emails: [{ primary: true, type: 'work', value: leaver }],
  })

  await ownerPage.goto('/users')
  const row = ownerPage.getByRole('row').filter({ hasText: leaver })
  await expect(row.getByText("Hasn't signed in")).toBeVisible()

  // The account is there already, so they aren't asked whether to join.
  await submitAndLand(leaverPage, leaver)
  await expect(leaverPage).not.toHaveURL(/\/join$/)
  expect(await orgDomain(leaverPage)).toBe(await orgDomain(ownerPage))

  const machines: RealMachine[] = []
  try {
    machines.push(await registerRealMachine(ownerPage, org))
    machines.push(await registerRealMachine(leaverPage, org))
    const expectTraffic = await trafficBetween(machines[0], machines[1])
    await expectTraffic(true)

    await directory.json('PATCH', `/Users/${created.id}`, {
      schemas: [patchOp],
      Operations: [{ op: 'replace', value: { active: false } }],
    })
    await expectTraffic(false)

    await ownerPage.goto('/users')
    await expect(row.getByText('Suspended by directory')).toBeVisible()
    await expect(row.getByText("Hasn't signed in")).toBeHidden()
    await expect(row.getByRole('button', { name: 'Restore' })).toBeHidden()
    expect((await leaverPage.request.get('/api/machines')).status()).toBe(403)

    const login = await startPendingLogin(org)
    const refused = await newPage(browser)
    try {
      await refused.goto(await login.authURL())
      await refused.getByRole('link', { name: 'Sign in with SSO', exact: true }).click()
      await submitDexLogin(refused, leaver)
      await expect(refused.getByText('Your account is suspended')).toBeVisible({ timeout: 15_000 })
    } finally {
      await refused.context().close()
      await login.close()
    }

    // Apps made with Okta's wizard replace the whole user, without externalId.
    await directory.json('PUT', `/Users/${created.id}`, {
      schemas: [userSchema],
      userName: leaver,
      active: true,
    })
    await expect(leaverPage.getByRole('link', { name: 'Devices' })).toBeVisible({ timeout: 20_000 })
    // The old device stays logged out; a new login works.
    await expectTraffic(false)
    const again = await registerRealMachine(leaverPage, org)
    machines.push(again)
    await (
      await trafficBetween(again, machines[0], 'web-again')
    )(true)
  } finally {
    for (const m of machines) await teardownRealMachine(m)
  }
})

test('someone deactivated before they sign in is not let in', async () => {
  await signIn(ownerPage, owner)
  const directory = await connectDirectory(ownerPage, 'scim.test')

  // Not listed yet: they can ask, and would wait for an admin.
  await submitAndLand(leaverPage, leaver)
  await expect(leaverPage.getByRole('button', { name: 'Request to join' })).toBeVisible()

  const { id } = await directory.json('POST', '/Users', {
    schemas: [userSchema],
    externalId: leaverID,
    userName: leaver,
    name: { givenName: 'Lea', familyName: 'Ver' },
    active: true,
  })
  await directory.json('PATCH', `/Users/${id}`, {
    schemas: [patchOp],
    Operations: [{ op: 'replace', value: { active: false } }],
  })
  await submitAndLand(leaverPage, leaver)
  expect(await orgDomain(leaverPage)).toBe(await orgDomain(ownerPage))
  expect((await leaverPage.request.get('/api/machines')).status()).toBe(403)
})

test('a directory cannot claim people of another company', async () => {
  await signIn(outsiderPage, outsider)
  const other = await connectDirectory(outsiderPage, 'other-scim.test')
  await other.json('POST', '/Users', {
    schemas: [userSchema],
    externalId: leaverID,
    userName: leaver,
    active: true,
  })

  await submitAndLand(leaverPage, leaver)
  expect(await orgDomain(leaverPage)).not.toBe(await orgDomain(outsiderPage))
  expect((await other.json('GET', '/Users')).totalResults).toBe(0)
})

test('a directory reaches only its own organization, with its current token', async () => {
  await signIn(ownerPage, owner)
  const directory = await connectDirectory(ownerPage, 'scim.test')
  const { id } = await directory.json('POST', '/Users', {
    schemas: [userSchema],
    externalId: leaverID,
    userName: leaver,
    active: true,
  })

  await signIn(outsiderPage, outsider)
  const other = await connectDirectory(outsiderPage, 'other-scim.test')
  expect((await other.json('GET', '/Users')).totalResults).toBe(0)
  for (const method of ['GET', 'DELETE'])
    expect((await other.send(method, `/Users/${id}`)).status(), method).toBe(404)

  await ownerPage.reload()
  await ownerPage.getByRole('button', { name: 'Replace token' }).click()
  await confirmDialog(ownerPage, 'Replace token')
  await expect(ownerPage.getByRole('dialog').getByLabel('Token')).toBeVisible()
  expect((await directory.send('GET', '/Users')).status()).toBe(401)
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Done' }).click()

  await ownerPage.getByRole('button', { name: 'Disconnect' }).click()
  await confirmDialog(ownerPage, 'Disconnect')
  await expect(ownerPage.getByRole('button', { name: 'Create SCIM token' })).toBeVisible()
})
