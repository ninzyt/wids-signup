begin;

alter table public.events
  add column archived boolean not null default false,
  drop constraint events_location_check,
  add check (char_length(location) <= 240);

alter table public.roles
  alter column slots drop not null,
  add column starts_at timestamptz,
  add column ends_at timestamptz,
  add column position integer not null default 0,
  drop constraint roles_capacity,
  add check (filled_slots >= 0 and (slots is null or filled_slots <= slots)),
  add check ((starts_at is null and ends_at is null) or (starts_at is not null and ends_at is not null and ends_at > starts_at));
create unique index roles_one_general_volunteer on public.roles (event_id) where slots is null;

insert into public.roles (event_id, name, slots)
select id, 'General volunteer', null from public.events;

create function public.add_general_volunteer_role() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.roles (event_id, name, slots) values (NEW.id, 'General volunteer', null);
  return NEW;
end;
$$;
revoke all on function public.add_general_volunteer_role() from public, anon, authenticated;
create trigger events_general_volunteer after insert on public.events
  for each row execute function public.add_general_volunteer_role();

alter table public.signups add column user_id uuid default auth.uid() references auth.users(id) on delete set null;
alter table public.signups add unique (role_id, user_id);

create table public.event_organizers (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.event_organizers enable row level security;
revoke all on public.event_organizers from public, anon, authenticated;

create function public.is_event_organizer() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.event_organizers where user_id = auth.uid());
$$;

create or replace function public.guard_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if TG_OP = 'DELETE' then
    update public.roles set filled_slots = filled_slots - 1 where id = OLD.role_id;
    return OLD;
  end if;

  NEW.name := btrim(regexp_replace(NEW.name, '[[:space:]]+', ' ', 'g'));
  if NEW.name is null or char_length(NEW.name) not between 1 and 80 then
    raise exception using errcode = '23514', message = 'Enter a name between 1 and 80 characters.';
  end if;

  if TG_OP = 'UPDATE' then
    if NEW.role_id is distinct from OLD.role_id then
      raise exception using errcode = '23514', message = 'Delete and recreate a signup to move it to another role.';
    end if;
    return NEW;
  end if;

  -- Acquire the event lock before touching its shift, in the same order as event edits.
  perform 1 from public.events e join public.roles r on r.event_id = e.id
    where r.id = NEW.role_id and not e.archived for share of e;
  if not found then
    raise exception using errcode = '23514', message = 'This event is archived or no longer available.';
  end if;

  update public.roles set filled_slots = filled_slots + 1
    where id = NEW.role_id and (slots is null or filled_slots < slots);
  if not found then
    raise exception using errcode = '23514', message = 'This role is full or no longer available.';
  end if;
  return NEW;
end;
$$;

drop policy signups_create on public.signups;
revoke select on public.events, public.roles, public.signups from anon;
revoke insert (role_id, name) on public.signups from anon;
alter policy events_read on public.events to authenticated using (not archived or public.is_event_organizer());
alter policy roles_read on public.roles to authenticated
  using (exists (select 1 from public.events where id = event_id));
alter policy signups_read on public.signups to authenticated
  using (exists (select 1 from public.roles where id = role_id));
create policy signups_create on public.signups for insert to authenticated with check (user_id = auth.uid());
grant delete on public.signups to authenticated;
create policy signups_remove on public.signups for delete to authenticated using (user_id = auth.uid());

create function public.save_team_event(event_data jsonb, editing boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  target_id uuid := (event_data->>'id')::uuid;
  shifts jsonb := event_data->'roles';
  shift jsonb;
  shift_id uuid;
  shift_position integer := 0;
begin
  if not public.is_event_organizer() then
    raise insufficient_privilege using message = 'Only event organizers can manage events.';
  end if;

  if jsonb_typeof(shifts) is distinct from 'array' then
    raise exception 'Provide the event shifts as an array.';
  end if;

  if editing then
    update public.events set
      title = event_data->>'title', description = event_data->>'description',
      location = event_data->>'location', starts_at = (event_data->>'starts_at')::timestamptz
      where id = target_id;
    if not found then
      raise exception 'This event is no longer available.';
    end if;
  else
    insert into public.events (id, title, description, location, starts_at)
      values (target_id, event_data->>'title', event_data->>'description',
        event_data->>'location', (event_data->>'starts_at')::timestamptz);
  end if;

  if exists (
    select 1 from public.roles r where r.event_id = target_id and r.slots is not null
      and r.filled_slots > 0 and not exists (
        select 1 from jsonb_array_elements(shifts) as item where (item->>'id')::uuid = r.id
      )
  ) then
    raise exception 'A shift with sign-ups can’t be removed.';
  end if;

  delete from public.roles r where r.event_id = target_id and r.slots is not null
    and not exists (select 1 from jsonb_array_elements(shifts) as item where (item->>'id')::uuid = r.id);

  for shift in select value from jsonb_array_elements(shifts) loop
    shift_id := (shift->>'id')::uuid;
    if (shift->>'slots')::int is null then
      raise exception 'Enter a headcount for each shift.';
    end if;

    insert into public.roles (id, event_id, name, slots, starts_at, ends_at, position)
      values (shift_id, target_id, shift->>'name', (shift->>'slots')::int,
        (shift->>'starts_at')::timestamptz, (shift->>'ends_at')::timestamptz, shift_position)
      on conflict (id) do update set name = excluded.name, slots = excluded.slots,
        starts_at = excluded.starts_at, ends_at = excluded.ends_at, position = excluded.position
      where roles.event_id = target_id and roles.slots is not null;
    if not found then
      raise exception 'This shift cannot be edited.';
    end if;
    shift_position := shift_position + 1;
  end loop;
end;
$$;

create function public.set_event_archived(event_id uuid, archive boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_event_organizer() then
    raise insufficient_privilege using message = 'Only event organizers can manage events.';
  end if;
  update public.events set archived = archive where id = event_id;
  if not found then
    raise exception 'This event is no longer available.';
  end if;
end;
$$;

revoke all on function public.is_event_organizer(), public.save_team_event(jsonb, boolean),
  public.set_event_archived(uuid, boolean) from public, anon, authenticated;
grant execute on function public.is_event_organizer(), public.save_team_event(jsonb, boolean),
  public.set_event_archived(uuid, boolean) to authenticated;

commit;
