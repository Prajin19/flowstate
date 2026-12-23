# FLOWSTATE

A personal activity-rotation and focus-timer app, built for **one user**: there is one timer, one profile and one login. An optional local ML service in [`ml-classifier/`](ml-classifier/README.md) suggests a type for new activities.

## Run it on your PC

```powershell
Copy-Item .env.example .env
npm install
docker compose up -d --wait
npm run db:migrate
npm run db:seed
npm run dev
```

Open http://localhost:3000. In development the app only accepts connections from this PC and needs no login unless you set one up. `db:seed` adds sample activities and is optional.

To turn on activity suggestions, follow [`ml-classifier/README.md`](ml-classifier/README.md).

## Checks

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

The database tests create and use a separate `flowstate_test` database, and are skipped if PostgreSQL isn't running. GitHub runs all of these on every push to the main branch and every pull request.

## Changing the database

Edit `prisma/schema.prisma`, then create a migration and commit it:

```powershell
npm run db:migrate:new -- --name describe_the_change
```

Don't use `prisma db push` on a database whose data you want to keep.

## Put it online (Vercel + Neon)

1. Create a Neon project and copy both connection strings: **pooled** and **direct**.
2. Run `npm run auth:setup` and choose a password. It prints two settings and saves nothing.
3. Push this repo to GitHub and import it in Vercel.
4. In Vercel, add these variables for **Production** only:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | Neon's pooled connection string |
   | `DIRECT_URL` | Neon's direct connection string |
   | `APP_PASSWORD_HASH` | from step 2, without the quotes |
   | `SESSION_SECRET` | from step 2, without the quotes |

5. In Vercel's function settings, choose the region closest to your Neon database.
6. Deploy. Each production deploy applies new migrations before building.

Without the two login settings, the hosted app stays locked. Don't run `db:seed` against the hosted database unless you want the sample activities.

### Login

- A login lasts 30 days on each device.
- Five wrong passwords from one address block it for up to 15 minutes.
- To change the password or sign out every device, run `npm run auth:setup` again, replace both settings and redeploy.
- `/api/health` is public so you can monitor the site. It only reports whether the database is reachable.

### Backups

Neon's free plan only lets you go back a few hours. Export your data now and then with the JSON button on the Weekly Review page, or use `pg_dump` with the direct connection string.
