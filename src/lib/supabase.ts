import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()
export const sharedStorageEnabled = Boolean(url || key || import.meta.env.VITE_REQUIRE_SUPABASE === 'true')

function validUrl(value: string | undefined): value is string {
  if (!value) return false
  try { return ['http:', 'https:'].includes(new URL(value).protocol) } catch { return false }
}

export const supabase = validUrl(url) && key
  ? createClient(url, key, { auth: { flowType: 'pkce', detectSessionInUrl: false } })
  : null

// Start the exchange before the hash router reads a Supabase error fragment.
function finishEmailSignIn(): Promise<string | null> | undefined {
  if (!supabase) return
  const callback = new URL(window.location.href)
  const code = callback.searchParams.get('code')
  const authError = new URLSearchParams(callback.hash.slice(1)).has('error_code')
  if (!code && !authError) return

  callback.searchParams.delete('code')
  if (authError) callback.hash = ''
  window.history.replaceState(window.history.state, '', callback)
  const retryMessage = 'This sign-in link couldn’t be used. Request a fresh link and open it in the same browser where you requested it.'
  if (!code || authError) return Promise.resolve(retryMessage)
  return supabase.auth.exchangeCodeForSession(code).then(
    ({ error }) => error ? retryMessage : null,
    () => retryMessage,
  )
}

export const emailSignInResult = finishEmailSignIn()
