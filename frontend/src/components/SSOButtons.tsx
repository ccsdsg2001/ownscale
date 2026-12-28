import type { ComponentType } from 'react'
import { KeyRound } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { getAuthProviders } from '../api'
import { nextQuery } from '../lib/authRedirect'
import { fixedSSOButtons, type FixedSSOProvider } from '../lib/signInMethods'

const fixedProviders: FixedSSOProvider[] = ['github', 'google', 'microsoft']

// SSOButtons renders a link per upstream login provider: the fixed ones
// (GitHub, Google, Microsoft) plus however many generic OIDC providers are
// configured (0, 1 or 2; see handlers.AuthProviders). Signing in and
// signing up are the same flow (the account is created on first login), so
// verb only changes the copy. Unconfigured providers get disabled buttons
// with a tooltip rather than dead links; a failed fetch counts as nothing
// configured.
export default function SSOButtons({
  verb,
  next,
}: {
  verb: 'Sign in' | 'Sign up'
  next: string | null
}) {
  const { data: authProviders } = useQuery({
    queryKey: ['authProviders'],
    queryFn: getAuthProviders,
    retry: false,
  })

  const fixedButtons = fixedProviders.map((provider) => {
    const { label, Icon } = fixedSSOButtons[provider]
    if (!authProviders?.[provider]) {
      return <DisabledButton key={provider} label={label} Icon={Icon} />
    }
    return (
      <EnabledButton
        key={provider}
        provider={provider}
        verb={verb}
        next={next}
        label={label}
        Icon={Icon}
      />
    )
  })

  const oidcButtons = (authProviders?.oidc ?? []).map(({ name, label }) => (
    <EnabledButton
      key={name}
      provider={name}
      verb={verb}
      next={next}
      label={label}
      Icon={KeyRound}
    />
  ))

  return [...fixedButtons, ...oidcButtons]
}

function DisabledButton({
  label,
  Icon,
}: {
  label: string
  Icon: ComponentType<{ className?: string }>
}) {
  return (
    <button
      type="button"
      className="btn btn-outline btn-disabled"
      disabled
      title={`${label} sign-in is not enabled for this deployment.`}
    >
      {/* The brand marks' own colors would ignore the disabled look. */}
      <Icon className="size-4 grayscale opacity-50" />
      Sign in with {label}
    </button>
  )
}

function EnabledButton({
  provider,
  verb,
  next,
  label,
  Icon,
}: {
  provider: string
  verb: 'Sign in' | 'Sign up'
  next: string | null
  label: string
  Icon: ComponentType<{ className?: string }>
}) {
  return (
    <a href={`/auth/${provider}${nextQuery(next)}`} className="btn btn-outline">
      <Icon className="size-4" />
      {verb} with {label}
    </a>
  )
}
