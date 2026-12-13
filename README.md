# REC TV

REC TV is a website and API deployed together as one Cloudflare Worker.

## Deploy the website and server together on Cloudflare

1. Create a Cloudflare account at https://dash.cloudflare.com/.
2. Create a Supabase project at https://supabase.com/ for the persistent database and video files.
3. In Supabase **SQL Editor**, run the complete contents of `server/schema.sql`.
4. In Cloudflare, open **Workers & Pages → Create → Connect to Git** and select this repository.
5. Set the build/deploy command to `npm install && npx wrangler deploy`. Leave the root directory blank (repository root).
6. After the first deployment, open the Worker **Settings → Variables and Secrets** and add these secrets:
   - `SUPABASE_URL`: Supabase project URL.
   - `SUPABASE_SERVICE_ROLE_KEY`: Supabase service-role key (secret; never add to GitHub or the website).
   - `ADMIN_PIN`: choose a new private admin PIN.
   - `JWT_SECRET`: a long random secret (at least 32 random characters).
   - Optional `SUPABASE_STORAGE_BUCKET`: `rec-tv-videos`.
7. Redeploy after adding secrets.
8. Open the Worker URL. The site is served from the same Worker as the API. Test the API at `https://YOUR-WORKER.workers.dev/api/health`.

You can also deploy from your computer with Node.js installed: run `npm install`, then `npx wrangler login`, then `npm run deploy`.

## What is in this repository

- `public/index.html`: website assets served by Cloudflare.
- `worker/index.js`: Cloudflare Worker API and static website entry point.
- `wrangler.jsonc`: binds the website assets and routes `/api/*` to the Worker.
- `server/schema.sql`: Supabase database and private video bucket setup.
- `server/`: earlier Render backend files, retained for reference.

## Important current limitation

The Cloudflare deployment serves the website and API together, but the existing browser interface still uses its original browser-local video library, chat, and preferences. The API endpoints are in place; the website interface must still be updated to use those endpoints before visitor uploads and chat are synchronized across devices. Supabase is still needed for durable database and video storage; Cloudflare hosts the website and server code.

The admin API uses a server-side PIN and signed tokens. Keep all Supabase service-role credentials and the JWT secret in Cloudflare Worker secrets only. Use only videos you have permission to stream.
