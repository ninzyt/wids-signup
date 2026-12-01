import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const migration = await readFile(new URL('../supabase/migrations/202610260001_events_and_signups.sql', import.meta.url), 'utf8')
const seed = await readFile(new URL('../supabase/seed.sql', import.meta.url), 'utf8')

test('migration enforces names, capacity, permissions, and transactional counts', async () => {
  const db = new PGlite()
  try {
    await db.exec('create role anon; create role authenticated;')
    await db.exec(migration)
    await db.exec(seed)
    await db.exec(seed)
    assert.equal((await db.query('select * from public.events')).rows.length, 3)
    const role = '20000000-0000-0000-0000-000000000001'
    const insert = name => db.query('insert into public.signups(role_id,name) values ($1,$2) returning name', [role, name])
    const count = async () => Number((await db.query('select filled_slots from public.roles where id=$1', [role])).rows[0].filled_slots)
    await db.exec('set role anon')
    assert.equal((await insert('  Nina   Tsai  ')).rows[0].name, 'Nina Tsai')
    await assert.rejects(insert('nINA TSAI'), { code: '23505' })
    assert.equal(await count(), 1, 'duplicate rolls back the reserved slot')
    await assert.rejects(insert(' \t\n '), { code: '23514' })
    await assert.rejects(insert('x'.repeat(81)), { code: '23514' })
    assert.equal(await count(), 1)
    await insert('Alex')
    await assert.rejects(insert('Sam'), { code: '23514' })
    assert.equal(await count(), 2)
    await assert.rejects(db.exec("update public.roles set slots=10"), { code: '42501' })
    await assert.rejects(db.exec("delete from public.signups"), { code: '42501' })
    await assert.rejects(db.exec("insert into public.events(title,location,starts_at) values('bad','bad',now())"), { code: '42501' })
    await assert.rejects(db.query('insert into public.signups(role_id,name,created_at) values ($1,$2,now())', [role, 'Sam']), { code: '42501' })
    await db.exec('reset role')
    await assert.rejects(db.query('update public.roles set slots=1 where id=$1', [role]), { code: '23514' })
    await db.query('delete from public.signups where role_id=$1 and name=$2', [role, 'Alex'])
    assert.equal(await count(), 1)
    await db.exec('set role anon')
    await insert('Sam')
    assert.equal(await count(), 2)
    await db.exec('reset role')
    await db.query('delete from public.events where id=$1', ['10000000-0000-0000-0000-000000000001'])
    assert.equal((await db.query('select * from public.signups where role_id=$1', [role])).rows.length, 0)
  } finally { await db.close() }
})

const sharedMigration = await readFile(new URL('../supabase/migrations/202611230001_shared_events.sql', import.meta.url), 'utf8')

test('shared events enforce organizer permissions, signup ownership and capacity', async () => {
  const db = new PGlite()
  try {
    const organizer = '30000000-0000-0000-0000-000000000001'
    const volunteer = '30000000-0000-0000-0000-000000000002'
    const other = '30000000-0000-0000-0000-000000000003'
    const eventId = '10000000-0000-0000-0000-000000000010'
    const shiftId = '20000000-0000-0000-0000-000000000010'
    const shift = {
      id: shiftId, name: 'Setup', slots: 1,
      starts_at: '2026-12-12T16:00:00Z', ends_at: '2026-12-12T17:00:00Z',
    }
    const event = {
      id: eventId, title: 'Team event', description: '', location: '',
      starts_at: '2026-12-12T17:00:00Z', roles: [shift],
    }
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
      grant usage on schema auth to authenticated;
      insert into auth.users values ('${organizer}'), ('${volunteer}'), ('${other}');
    `)
    await db.exec(migration)
    await db.exec(seed)
    await db.exec(sharedMigration)
    assert.equal((await db.query('select * from public.roles where slots is null')).rows.length, 3)
    await db.query('insert into public.event_organizers values ($1)', [organizer])
    const signIn = async (id) => {
      await db.exec('reset role; set role authenticated;')
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
    }
    const save = (data, editing) => db.query('select public.save_team_event($1::jsonb, $2)', [JSON.stringify(data), editing])
    const signup = (roleId, name) => db.query(
      'insert into public.signups(role_id,name) values ($1,$2) returning id, user_id',
      [roleId, name],
    )

    await db.exec('set role anon')
    await assert.rejects(db.query('select * from public.signups'), { code: '42501' })
    await signIn(volunteer)
    await assert.rejects(save(event, false), { code: '42501' })
    await signIn(organizer)
    await save(event, false)
    const general = (await db.query('select id from public.roles where event_id = $1 and slots is null', [eventId])).rows[0].id
    await signIn(volunteer)
    const enrolled = (await signup(shiftId, 'Alex')).rows[0]
    assert.equal(enrolled.user_id, volunteer)
    await signup(general, 'Alex')
    await assert.rejects(signup(general, 'Another name'), { code: '23505' })
    await signIn(other)
    await assert.rejects(signup(shiftId, 'Taylor'), { code: '23514' })
    await signup(general, 'Taylor')
    const denied = await db.query('delete from public.signups where id = $1 returning id', [enrolled.id])
    assert.equal(denied.rows.length, 0)
    await assert.rejects(db.query('select public.set_event_archived($1, true)', [eventId]), { code: '42501' })
    await signIn(organizer)
    await assert.rejects(save({ ...event, roles: [] }, true), /shift with sign-ups/)
    await save({ ...event, title: 'Updated event', roles: [{ ...shift, slots: 2 }] }, true)
    assert.equal((await db.query('select filled_slots from public.roles where id = $1', [shiftId])).rows[0].filled_slots, 1)
    await db.query('select public.set_event_archived($1, true)', [eventId])
    await signIn(volunteer)
    assert.equal((await db.query('select id from public.events where id = $1', [eventId])).rows.length, 0)
    await assert.rejects(signup(shiftId, 'Alex'), { code: '23514' })
    await signIn(organizer)
    await db.query('select public.set_event_archived($1, false)', [eventId])
    await signIn(volunteer)
    const removed = await db.query('delete from public.signups where id = $1 returning id', [enrolled.id])
    assert.equal(removed.rows.length, 1)
    assert.equal((await db.query('select filled_slots from public.roles where id = $1', [shiftId])).rows[0].filled_slots, 0)
  } finally { await db.close() }
})
