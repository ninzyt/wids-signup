import { sharedStorageEnabled, supabase } from '@/lib/supabase'

export type Signup = { id: string; role_id: string; name: string; created_at: string; user_id?: string | null }
export type EventRole = { id: string; name: string; slots: number | null; starts_at?: string; ends_at?: string; signups: Signup[] }
export type TeamEvent = { id: string; title: string; description: string; starts_at: string; location: string; archived?: boolean; roles: EventRole[] }
export type EventDraft = { title: string; date: string; time: string; location: string; description: string; roles: { id?: string; name: string; start: string; end: string; nextDay: boolean; slots: number }[] }
export const eventsKey = ['events'] as const
export const LOCAL_EVENTS_KEY = 'wids.events.v1'
export const normalizeName = (name: string) => name.trim().replace(/\s+/g, ' ')
export const hasSpace = (role: EventRole) => role.slots === null || role.signups.length < role.slots

export function roleCount(role: EventRole) {
  return role.slots === null ? `${role.signups.length} signed up` : `${role.signups.length} / ${role.slots}`
}

function addGeneralVolunteer(event: TeamEvent): TeamEvent {
  if (!event.roles.some(role => role.slots === null)) {
    event.roles.push({ id: `general-volunteer:${event.id}`, name: 'General volunteer', slots: null, signups: [] })
  }
  return event
}

function validEvents(value: unknown): value is TeamEvent[] {
  if (!Array.isArray(value)) return false
  return value.every(event => event && typeof event.id === 'string' && typeof event.title === 'string'
    && typeof event.description === 'string' && typeof event.location === 'string' && Number.isFinite(Date.parse(event.starts_at))
    && (event.archived === undefined || typeof event.archived === 'boolean')
    && Array.isArray(event.roles) && event.roles.every((role: EventRole) => role && typeof role.id === 'string'
      && typeof role.name === 'string' && (role.slots === null || (Number.isInteger(role.slots) && role.slots > 0))
      && (!role.starts_at || Number.isFinite(Date.parse(role.starts_at))) && (!role.ends_at || Number.isFinite(Date.parse(role.ends_at)))
      && Array.isArray(role.signups) && role.signups.every(person => person && typeof person.id === 'string'
        && typeof person.role_id === 'string' && typeof person.name === 'string' && Number.isFinite(Date.parse(person.created_at)))))
}

function readEvents(): TeamEvent[] {
  let raw: string | null
  try { raw = localStorage.getItem(LOCAL_EVENTS_KEY) } catch { throw new Error('Browser storage is unavailable. Allow site storage to use this local MVP.') }
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!validEvents(parsed)) throw new Error('Invalid data')
    return parsed.map(addGeneralVolunteer)
  } catch { throw new Error('Saved event data could not be read. It has been kept intact; do not clear browser storage if you need to recover it.') }
}

// All writes re-read current data under an origin-wide lock, including other tabs.
// This module is the storage boundary to replace with Supabase later.
async function updateEvents<T>(change: (events: TeamEvent[]) => T): Promise<T> {
  const write = () => {
    const events = readEvents()
    const result = change(events)
    try { localStorage.setItem(LOCAL_EVENTS_KEY, JSON.stringify(events)) }
    catch { throw new Error('Couldn’t save your changes. Browser storage may be full or blocked.') }
    window.dispatchEvent(new Event('wids:events-changed'))
    return result
  }
  return navigator.locks ? navigator.locks.request(LOCAL_EVENTS_KEY, write) : write()
}

const eventFields = 'id,title,description,starts_at,location,archived,roles(id,name,slots,starts_at,ends_at,position,signups(id,role_id,name,created_at,user_id))'
const signupFields = 'id,role_id,name,created_at,user_id'

function sharedClient() {
  if (!supabase) throw new Error('Shared storage needs a valid Supabase URL and publishable key.')
  return supabase
}

type SharedEvent = Omit<TeamEvent, 'roles'> & { roles: (EventRole & { position: number })[] }

function sortSharedEvent(event: SharedEvent): TeamEvent {
  event.roles.sort((a, b) => Number(a.slots === null) - Number(b.slots === null) || a.position - b.position || a.id.localeCompare(b.id))
  for (const role of event.roles) role.signups.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  return event
}

export async function fetchEvents(): Promise<TeamEvent[]> {
  if (sharedStorageEnabled) {
    const { data, error } = await sharedClient().from('events').select(eventFields).order('starts_at').order('id').returns<SharedEvent[]>()
    if (error) throw new Error(error.message)
    return data.map(sortSharedEvent)
  }
  return readEvents().sort((a, b) => a.starts_at.localeCompare(b.starts_at))
}

function localDateTime(date: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) throw new Error('Enter a valid date and time.')
  const result = new Date(`${date}T${time}:00`)
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  if (!Number.isFinite(result.getTime()) || result.getFullYear() !== year || result.getMonth() !== month - 1 || result.getDate() !== day || result.getHours() !== hour || result.getMinutes() !== minute) {
    throw new Error('That date or time does not exist in your local time zone. Choose another time.')
  }
  return result
}

export function localDateFields(value?: string) {
  if (!value) return { date: '', time: '' }
  const date = new Date(value)
  const pad = (part: number) => String(part).padStart(2, '0')
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  }
}

function eventFromDraft(draft: EventDraft, existing?: TeamEvent): TeamEvent {
  const title = normalizeName(draft.title)
  if (!title || title.length > 160) throw new Error('Enter an event name (1–160 characters).')
  const original = localDateFields(existing?.starts_at)
  const sameDate = draft.date === original.date
  const startsAt = existing && sameDate && draft.time === original.time
    ? existing.starts_at : localDateTime(draft.date, draft.time).toISOString()
  const previousShifts = existing?.roles.filter(role => role.slots !== null) ?? []
  if (previousShifts.some(role => role.signups.length && !draft.roles.some(shift => shift.id === role.id))) {
    throw new Error('A shift with sign-ups can’t be removed.')
  }
  const roles = draft.roles.map((role, index): EventRole => {
    const name = normalizeName(role.name)
    if (!name || name.length > 120) throw new Error(`Enter a name for role ${index + 1} (1–120 characters).`)
    if (!Number.isInteger(role.slots) || role.slots < 1 || role.slots > 1000) throw new Error(`People needed for role ${index + 1} must be a whole number from 1 to 1000.`)
    const previous = previousShifts.find(shift => shift.id === role.id)
    if (role.id && !previous) throw new Error('A shift was removed while you were editing. Reopen the editor and try again.')
    const signups = previous?.signups ?? []
    if (role.slots < signups.length) throw new Error(`${name} already has ${signups.length} sign-ups. Increase its headcount to save.`)
    const shift = { id: previous?.id ?? crypto.randomUUID(), name, slots: role.slots, signups }
    const oldStart = localDateFields(previous?.starts_at)
    const oldEnd = localDateFields(previous?.ends_at)
    const wasOvernight = Boolean(oldStart.date && oldEnd.date && oldStart.date !== oldEnd.date)
    if (previous && (sameDate || (!oldStart.date && !oldEnd.date))
      && role.start === oldStart.time && role.end === oldEnd.time && role.nextDay === wasOvernight) {
      return { ...previous, ...shift }
    }
    const start = localDateTime(draft.date, role.start)
    const nextDate = new Date(start)
    if (role.nextDay) nextDate.setDate(nextDate.getDate() + 1)
    const end = localDateTime(localDateFields(nextDate.toISOString()).date, role.end)
    if (end <= start) throw new Error(`Role ${index + 1} must end after it starts. For overnight shifts, select “Ends next day”.`)
    return { ...shift, starts_at: start.toISOString(), ends_at: end.toISOString() }
  })
  return addGeneralVolunteer({
    id: existing?.id ?? crypto.randomUUID(),
    title,
    starts_at: startsAt,
    location: draft.location.trim(),
    description: draft.description.trim(),
    archived: existing?.archived ?? false,
    roles: [...roles, ...(existing?.roles.filter(role => role.slots === null) ?? [])],
  })
}

export async function createEvent(draft: EventDraft): Promise<TeamEvent> {
  const event = eventFromDraft(draft)
  if (sharedStorageEnabled) return saveSharedEvent(event, false)
  return updateEvents(events => { events.push(event); return event })
}

async function saveSharedEvent(event: TeamEvent, editing: boolean): Promise<TeamEvent> {
  const roles = event.roles.filter(role => role.slots !== null).map(({ id, name, slots, starts_at, ends_at }) => ({ id, name, slots, starts_at, ends_at }))
  const { id, title, location, description, starts_at } = event
  const { error } = await sharedClient().rpc('save_team_event', { event_data: { id, title, location, description, starts_at, roles }, editing })
  if (error) throw new Error(error.message)
  return event
}

export async function editEvent(id: string, draft: EventDraft): Promise<TeamEvent> {
  if (sharedStorageEnabled) {
    const { data, error } = await sharedClient().from('events').select(eventFields).eq('id', id).single().returns<SharedEvent>()
    if (error) throw new Error(error.message)
    return saveSharedEvent(eventFromDraft(draft, sortSharedEvent(data)), true)
  }
  return updateEvents(events => {
    const index = events.findIndex(event => event.id === id)
    if (index < 0) throw new Error('This event is no longer available.')
    const event = eventFromDraft(draft, events[index])
    events[index] = event
    return event
  })
}

export async function archiveEvent(id: string, archived: boolean): Promise<void> {
  if (sharedStorageEnabled) {
    const { error } = await sharedClient().rpc('set_event_archived', { event_id: id, archive: archived })
    if (error) throw new Error(error.message)
    return
  }
  return updateEvents(events => {
    const event = events.find(item => item.id === id)
    if (!event) throw new Error('This event is no longer available.')
    event.archived = archived
  })
}

export async function saveSignup(roleId: string, name: string): Promise<Signup> {
  if (sharedStorageEnabled) {
    const { data, error } = await sharedClient().from('signups').insert({ role_id: roleId, name: normalizeName(name) })
      .select(signupFields).single().returns<Signup>()
    if (error?.code === '23505') {
      throw new Error(error.message.includes('signups_role_id_user_id_key')
        ? 'You’re already signed up for this role.' : 'That name is already signed up for this role.')
    }
    if (error) throw new Error(error.message)
    return data
  }
  return updateEvents(events => {
    const event = events.find(item => item.roles.some(role => role.id === roleId))
    const role = event?.roles.find(item => item.id === roleId)
    if (!event || event.archived || !role) throw new Error('This event is archived or no longer available.')
    const person = normalizeName(name)
    if (!person || Array.from(person).length > 80) throw new Error('Enter your name (1–80 characters).')
    if (role.signups.some(item => normalizeName(item.name).toLowerCase() === person.toLowerCase())) throw new Error('That name is already signed up for this role.')
    if (!hasSpace(role)) throw new Error('This role is full. Please choose another role.')
    const signup = { id: crypto.randomUUID(), role_id: roleId, name: person, created_at: new Date().toISOString() }
    role.signups.push(signup)
    return signup
  })
}

export async function removeSignup(eventId: string, roleId: string, signupId: string): Promise<void> {
  if (sharedStorageEnabled) {
    const { data, error } = await sharedClient().from('signups').delete().eq('id', signupId).eq('role_id', roleId).select('id')
    if (error) throw new Error(error.message)
    if (!data.length) throw new Error('This sign-up is no longer available or belongs to another volunteer.')
    return
  }
  return updateEvents(events => {
    const event = events.find(item => item.id === eventId)
    const role = event?.roles.find(item => item.id === roleId)
    if (!event || event.archived || !role) throw new Error('This sign-up is no longer available.')
    role.signups = role.signups.filter(person => person.id !== signupId)
  })
}

export function eventDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(value))
}

export function shiftTotals(event: TeamEvent) {
  const shifts = event.roles.filter(role => role.slots !== null)
  return {
    count: shifts.length,
    filled: shifts.reduce((total, role) => total + role.signups.length, 0),
    slots: shifts.reduce((total, role) => total + (role.slots ?? 0), 0),
  }
}

export function roleTime(role: EventRole) {
  if (!role.starts_at || !role.ends_at) return 'Time to be confirmed'
  const start = new Date(role.starts_at), end = new Date(role.ends_at)
  const time = (value: Date) => value.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `${time(start)} – ${time(end)}${start.toDateString() !== end.toDateString() ? ' (next day)' : ''}`
}
