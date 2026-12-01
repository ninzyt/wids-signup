# WiDS exec space

An event and shift sign-up board for UBC Women in Data Science. Supabase mode
shares the board across devices. Organizers manage events, and signed-in
volunteers can sign up and remove their own sign-ups.
<img width="713" height="653" alt="image" src="https://github.com/user-attachments/assets/d57b0067-83d9-4d58-a012-d391db241aff" />

## Run on this computer

Use Node 24 (`nvm use`), then:

```sh
npm ci
npm run dev
```

Open the local URL Vite prints. Set `VITE_BASE_PATH=/` for local development.
With both Supabase values configured, the dev server uses shared storage and
email sign-in. With both values unset, it uses browser-only storage and all
event actions are available for local development.

1. Open the top-right menu → **Event dashboards** → **+ Add event**.
2. Enter an event name, date and start time. Location and details are optional.
3. Every event includes unlimited general volunteer sign-ups. Add optional shifts,
   each with a name, start/end time and number of people.
   Shifts use the event date. Check **Ends next day** for an overnight shift.
   Setup roles can start before the event itself. Dates/times use your browser's
   local time zone and are stored as ISO timestamps.
4. Select **Create event**. Its compact block appears on the dashboard, and its
   sign-up card appears on the home page and calendar.
5. Use **+** on a dashboard block to expand its schedule and people; **−** minimizes
   it again. Compact blocks have equal heights; expanded blocks also have equal
   heights with internally scrollable schedules. **Full details** opens its own page.
6. On the home page, select **Sign up**, enter a name, choose **General volunteer**
   or an open shift, and save. General volunteers are listed separately from shift capacity.
7. **Archive event** removes it from active dashboards, home, and calendar. The
   **Archived** filter preserves the event and people; **Restore event** brings it back.
8. Open **Full details** → **Edit event** to update event details and shifts.
   Existing sign-ups stay attached to their shifts.
<!--
## What “local” means

Events, role times, signups and archive state are saved in this browser's
`localStorage` under `wids.events.v1`. Refreshing keeps the data. Tabs on the same
origin/browser profile update each other. Different browsers, computers, private
windows, localhost ports, and published URLs have separate storage. Clearing site
data removes these local events. Minimize/expand is a temporary view preference.

Browser-only events are tied to the browser profile and site origin where they
were created. Shared mode starts with the records in Supabase. Existing browser
records stay in local storage and need a separate import to appear on the shared
board.

All local writes validate again before saving. Duplicate names are rejected per
role, ignoring case and repeated whitespace; full roles and archived events reject
signups. Web Locks serialize writes between tabs where supported. This is local
prototype validation, not a server-side security boundary. Corrupt or blocked
storage shows an error instead of silently replacing saved data.

## Checks

```sh
npm run build       # TypeScript and production build
npm run preview     # Preview dist/
npm run test:ui     # Local storage flows in installed Google Chrome
npm test            # PostgreSQL migration and permission checks
```

Browser tests cover creation with multiple roles, time validation, overnight
shifts, signups, duplicates, capacity across two tabs, persistence, archive/restore,
mobile layout and corrupt storage. They use isolated browser storage on port 5174.

## Structure

- `src/App.tsx`: shared header/menu, notepad, home page and footer.
- `src/features/events/data.ts`: local storage boundary, types and validation.
- `src/features/events/useEvents.ts`: cached reads and same-tab/cross-tab refresh.
- `src/features/events/EventForm.tsx`: event and shift creation and editing.
- `src/features/events/ManageEvents.tsx`: compact/expanded blocks and archive actions.
- `src/features/events/EventBoard.tsx`: home sign-up cards and forms.
- `src/features/events/EventPages.tsx`: calendar and event dashboard pages.
- `src/components/EventModal.tsx`: accessible dialog with focus handling.
- `src/router.tsx`: all route definitions, using hash routing for GitHub Pages.
- `src/index.css`: pixel styling, dark theme, cursor and animation.

Set `ANIMATE_SPARKLES=false` in `src/App.tsx` to stop twinkling, or
`CUSTOM_CURSOR=false` in `src/main.tsx` to restore standard cursors. Reduced-motion
settings automatically keep sparkles still.

## Set up Supabase

1. Create a Supabase project with the Data API enabled. In the project root, run
   the following using the Supabase CLI. The project ref is the identifier
   in the dashboard URL.

   ```sh
   supabase init
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db push --remote
   ```

   Run `init` once, if `supabase/config.toml` is absent. Apply the migrations to
   the fresh project without demo seed data. [Supabase CLI workflow](https://supabase.com/docs/guides/local-development/cli-workflows)

2. In Supabase Authentication, enable the email provider and disable public user
   sign-ups and anonymous sign-ins. Under **URL Configuration**, set **Site URL**
   to the deployed Pages URL, including the repository path and trailing slash.
   Add the same URL under **Redirect URLs**. For shared-mode local development,
   also add the URL printed by Vite, including its port and trailing slash.
   The default Magic Link email works when opened in the browser that requested it.
   If your template sends a one-time code, the form also accepts that code.
   Set up custom SMTP before onboarding volunteers outside the Supabase project team.
   [Auth settings](https://supabase.com/docs/guides/auth/general-configuration) ·
   [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) ·
   [SMTP setup](https://supabase.com/docs/guides/auth/auth-smtp)

3. In **Authentication → Users**, create an email user for each team member.
   Choose **Auto Confirm User** and a strong random password if the dashboard
   prompts for one. The board uses an email link or one-time code for signing in. For each
   organizer, copy their user UUID and grant event-management access in the
   Supabase SQL Editor:

   ```sql
   insert into public.event_organizers (user_id)
   values ('ORGANIZER_USER_UUID')
   on conflict do nothing;
   ```

4. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env` or
   `.env.local`. The app also accepts `VITE_SUPABASE_ANON_KEY` for an existing
   configuration. Use the publishable or legacy public anon key and keep the
   database password and secret/service-role key out of browser config. Restart
   `npm run dev`, sign in, and create a test event.
   [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)

## Deploy to GitHub Pages

1. In **Settings → Pages → Build and deployment → Source**, select
   **GitHub Actions**.
2. In **Settings → Secrets and variables → Actions → Variables**, create
   repository variables for `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`,
   and `VITE_BASE_PATH`. Use `/your-repository-name/` for a project site, or `/`
   for a custom domain or an `OWNER.github.io` repository. The legacy
   `VITE_SUPABASE_ANON_KEY` name also works. The Pages build requires shared
   storage configuration before it can publish.
3. Push the code to `main`, or run **Deploy to GitHub Pages** from the Actions
   tab. Open the site from **Settings → Pages** once the deployment succeeds.
4. Verify with two accounts on separate devices. Create and edit an event as an
   organizer, then sign up as a volunteer. Check that both devices see the
   roster, and that the volunteer can remove their own entry and reopen a slot.
   Shared boards refresh on window focus and periodically while open.

[GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) ·
[Repository variables](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-variables)
