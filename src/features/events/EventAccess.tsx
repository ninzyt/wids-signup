import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Session } from '@supabase/supabase-js'
import { Button } from '@/components/ui/button'
import { emailSignInResult, sharedStorageEnabled, supabase } from '@/lib/supabase'
import { eventsKey } from './data'

export type EventPermissions = { userId: string | null; canManage: boolean }
const localAccess: EventPermissions = { userId: null, canManage: true }
function useEventAccess(userId: string | null) {
  const organizer = useQuery({
    queryKey: ['event-organizer', userId],
    enabled: Boolean(supabase && userId),
    queryFn: async () => {
      const { data, error } = await supabase!.rpc('is_event_organizer')
      if (error) throw new Error(error.message)
      return data === true
    },
  })
  return sharedStorageEnabled ? { userId, canManage: organizer.data === true, error: organizer.error } : localAccess
}

function EmailSignIn({ callbackError }: { callbackError: string | null }) {
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(callbackError ?? '')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !supabase) return
    setBusy(true)
    setError('')
    try {
      if (sentTo) {
        const { error } = await supabase.auth.verifyOtp({ email: sentTo, token: code.trim(), type: 'email' })
        if (error) throw error
      } else {
        const address = email.trim()
        const emailRedirectTo = new URL(import.meta.env.BASE_URL, window.location.origin).href
        const { error } = await supabase.auth.signInWithOtp({
          email: address,
          options: { shouldCreateUser: false, emailRedirectTo },
        })
        if (error) throw error
        setSentTo(address)
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Sign-in failed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="content-page">
    <h1>Sign in to WiDS</h1>
    <form className="signup-form max-w-md" onSubmit={submit}>
      {sentTo ? <>
        <p>Open the sign-in link sent to {sentTo} in this browser. If the email contains a code, enter it below.</p>
        <label htmlFor="signin-code">Email code</label>
        <input id="signin-code" required inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} disabled={busy} />
      </> : <>
        <label htmlFor="signin-email">Team email address</label>
        <input id="signin-email" type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} disabled={busy} />
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions">
        {sentTo && <Button type="button" variant="outline" disabled={busy} onClick={() => { setSentTo(''); setCode(''); setError('') }}>Start over</Button>}
        <Button type="submit" disabled={busy}>{busy ? 'Please wait…' : sentTo ? 'Sign in' : 'Send sign-in email'}</Button>
      </div>
    </form>
  </section>
}

export function EventAccess({ children }: { children: (access: EventPermissions) => ReactNode }) {
  const queryClient = useQueryClient()
  const [session, setSession] = useState<Session | null>()
  const [callbackError, setCallbackError] = useState<string | null | undefined>(emailSignInResult ? undefined : null)
  useEffect(() => { void emailSignInResult?.then(setCallbackError) }, [])
  const [signOutError, setSignOutError] = useState('')
  const access = useEventAccess(session?.user.id ?? null)

  useEffect(() => {
    let userId: string | undefined
    const listener = supabase?.auth.onAuthStateChange((_, next) => {
      if (userId !== next?.user.id) {
        queryClient.removeQueries({ queryKey: eventsKey })
        queryClient.removeQueries({ queryKey: ['event-organizer'] })
        userId = next?.user.id
      }
      setSession(next)
    })
    return () => listener?.data.subscription.unsubscribe()
  }, [queryClient])

  if (!sharedStorageEnabled) return children(localAccess)
  if (!supabase) return <p className="board-state" role="alert">Shared storage needs a valid Supabase URL and publishable key.</p>
  if (session === undefined || callbackError === undefined) return <p className="board-state" role="status">Checking your sign-in…</p>
  if (!session) return <EmailSignIn callbackError={callbackError} />

  async function signOut() {
    const { error } = await supabase!.auth.signOut({ scope: 'local' })
    setSignOutError(error?.message ?? '')
  }

  return <div key={session.user.id}>
    <div className="flex flex-wrap items-center justify-end gap-3">
      <span>{session.user.email}</span>
      <Button variant="outline" onClick={() => void signOut()}>Sign out</Button>
    </div>
    {signOutError && <p role="alert" className="form-error">{signOutError}</p>}
    {'error' in access && access.error && <p role="alert" className="form-error">Couldn’t load organizer permissions. {access.error.message}</p>}
    {children(access)}
  </div>
}
