import type { ComponentType } from 'react'
import { KeyRound } from 'lucide-react'
import { GitHubIcon, GoogleIcon, MicrosoftIcon } from '../components/ProviderIcons'

type Method = { label: string; Icon: ComponentType<{ className?: string }> }

// FixedSSOProvider is every non-OIDC upstream login provider: unlike the
// generic OIDC providers (named "oidc1", "oidc2", per
// OWNSCALE_AUTH_UPSTREAM_OIDC_<N>_*), there's a fixed number of them and
// each has its own brand icon.
export type FixedSSOProvider = 'github' | 'google' | 'microsoft'

// fixedSSOButtons maps each FixedSSOProvider to its button copy and icon.
export const fixedSSOButtons: Record<FixedSSOProvider, Method> = {
  github: { label: 'GitHub', Icon: GitHubIcon },
  google: { label: 'Google', Icon: GoogleIcon },
  microsoft: { label: 'Microsoft', Icon: MicrosoftIcon },
}

// isOIDCProvider reports whether provider is a generic upstream OIDC
// provider name (e.g. "oidc1", "oidc2"), as opposed to a fixed one like
// "google" or a non-SSO one like "passkey".
export function isOIDCProvider(provider: string): boolean {
  return /^oidc\d+$/.test(provider)
}

// signInMethod labels a User.Provider value (or an AuthProviders.oidc
// entry's name), falling back to oidcLabel for generic OIDC providers and
// to the provider name itself for anything unrecognized.
export function signInMethod(provider: string, oidcLabel?: string): Method {
  if (provider in fixedSSOButtons) {
    return fixedSSOButtons[provider as FixedSSOProvider]
  }
  if (provider === 'passkey') {
    return { label: 'Passkey', Icon: KeyRound }
  }
  if (isOIDCProvider(provider)) {
    return { label: oidcLabel ?? 'SSO', Icon: KeyRound }
  }
  return { label: provider, Icon: KeyRound }
}
