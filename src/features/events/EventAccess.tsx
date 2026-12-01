import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Session } from '@supabase/supabase-js'
import { Button } from '@/components/ui/button'
import { sharedStorageEnabled, supabase } from '@/lib/supabase'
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

function PasswordSignIn() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !supabase) return
    setBusy(true)
    setError('')
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (error) throw error
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Sign-in failed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="content-page">
    <h1>Sign in to WiDS</h1>
    <form className="signup-form max-w-md" onSubmit={submit}>
      <label htmlFor="signin-email">Team email address</label>
      <input id="signin-email" name="email" type="email" required autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} disabled={busy} />
      <label htmlFor="signin-password">Password</label>
      <input id="signin-password" name="password" type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} disabled={busy} />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <Button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
      </div>
    </form>
  </section>
}

export function EventAccess({ children }: { children: (access: EventPermissions) => ReactNode }) {
  const queryClient = useQueryClient()
  const [session, setSession] = useState<Session | null>()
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
  if (session === undefined) return <p className="board-state" role="status">Checking your sign-in…</p>
  if (!session) return <PasswordSignIn />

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
