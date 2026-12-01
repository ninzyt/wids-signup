import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()
export const sharedStorageEnabled = Boolean(url || key || import.meta.env.VITE_REQUIRE_SUPABASE === 'true')

function validUrl(value: string | undefined): value is string {
  if (!value) return false
  try { return ['http:', 'https:'].includes(new URL(value).protocol) } catch { return false }
}

export const supabase = validUrl(url) && key
  ? createClient(url, key, { auth: { detectSessionInUrl: false } })
  : null
