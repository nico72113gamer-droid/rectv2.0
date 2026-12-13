# REC TV

REC TV is a browser-based, always-on video channel interface.

## Run it

1. Open the repository's **Settings → Pages**.
2. Set the deployment source to **Deploy from a branch**.
3. Select **main** and **/(root)**, then save.
4. Open the published GitHub Pages URL.

## Features in this starter version

- Video player that advances through active videos and loops the playlist.
- Admin control room (PIN: `0721`) for uploading videos, activating/deactivating videos, deleting videos, and changing queue order.
- Daily deterministic shuffle at midnight in the configured channel timezone.
- Viewer-facing upcoming list and schedule display.
- User display name and timezone settings.
- Chat username prompt and a basic local chat log.

## Important limitations

This is a **single-browser prototype**, not a production multi-user streaming service.

- Uploaded video files are stored in that browser's IndexedDB. They are not uploaded to a server and will not appear on other visitors' devices.
- Chat messages and preferences use browser local storage, so chat is not shared between visitors.
- The admin PIN is checked in front-end JavaScript. It is visible to anyone inspecting the website and is not secure authentication.
- The schedule is a local preview of the rotation, not a server-synchronized broadcast schedule. Actual start times depend on video durations and playback.
- GitHub Pages only hosts static files. A shared service needs a backend (for example Supabase or Firebase), secure admin authentication, shared video/object storage, and realtime database updates.

Use only videos you have permission to stream. Browser autoplay may require the viewer to press Play.
