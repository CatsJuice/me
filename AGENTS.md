# AGENTS.md

Source for [oooo.so](https://oooo.so): a framework-free Vite site deployed to Cloudflare Workers Static Assets (`pnpm run deploy`). Main branch is `v2`.

## Adding a project

Projects live in [`src/data/projects.ts`](src/data/projects.ts) and render at build time (`build/partials.ts`).

- A project **with** `model` lands in the **Vibe Coding** group; **without** it, in the hand-made group.
- Display order is array order within each group. Insert at the position asked for (e.g. "before Racing Pro", "at the end").
- `id` is a unique number: use the current max + 1. It is not the display order.

### 1. Gather

- Name, URL, and the model that wrote it (`claude` / `gpt` / `gemini`, see `models`). **Ask for the model if not given** — don't infer it from commit trailers.
- GitHub repo: add `github` only if the repo exists and is public (`gh repo view CatsJuice/<repo>`).
- Screen recording, usually `~/Movies/ScreenCam/oooo.so/<name>.mp4`.
- **Ask the user whether the new project should get a custom sticker** for the Sticker Forge egg (`?egg=stickers`). If yes, design it in [`src/eggs/stickers/art/`](src/eggs/stickers/art/), register it by project ID in [`stock.ts`](src/eggs/stickers/stock.ts), and show the user a preview in the book. Get their explicit approval of the design before shipping it. If they decline a custom design, verify the automatic cover-and-name sticker.

### 2. Encode the recording

Use a kebab-case base name (`<video>`), and write into the local `media/` folder (gitignored; mirrors the R2 bucket):

```bash
S=~/Movies/ScreenCam/oooo.so/<video>.mp4
VF="scale=480:360:flags=lanczos,fps=30,format=yuv420p"
ffmpeg -y -i "$S" -an -vf "$VF" -c:v libx264 -preset slow -crf 26 -movflags +faststart media/<video>.mp4
ffmpeg -y -i "$S" -an -vf "$VF" -c:v libsvtav1 -preset 6 -crf 46 -movflags +faststart media/<video>.av1.mp4
ffmpeg -y -i "$S" -vf "scale=480:360:flags=lanczos,format=yuv420p" -frames:v 1 -c:v libsvtav1 -crf 30 media/<video>.avif
```

- Recordings are 4:3; if the source isn't, crop to 4:3 before scaling rather than stretching.
- Targets: 480×360, 30 fps, no audio. Each video should be a few hundred KB; the AV1 file should be smaller than the H.264 one (raise `-crf` if not).
- Look at the poster (`.avif`) — it's the first frame and should not be blank or mid-transition.

### 3. Ship the files — two different places

| File | Where | Why |
| --- | --- | --- |
| `<video>.avif` (poster) | copy into `public/media/` and **commit** | Served same-origin with the site: first paint, and the glass effect reads its pixels. |
| `<video>.mp4`, `<video>.av1.mp4` | upload to **R2** bucket `oooo-media`, key `media/<file>` | Served from `https://media.oooo.so`. Not committed. |

Posters do not need to go to R2, and videos must not go into `public/`.

```bash
for f in <video>.mp4 <video>.av1.mp4; do
  pnpm wrangler r2 object put "oooo-media/media/$f" --file "media/$f" \
    --content-type video/mp4 --cache-control "public, max-age=31536000, immutable" --remote
done
```

Media is cached as immutable (R2 headers and `public/sw.js`, cache-first for `/media/`). **Never overwrite** an existing file to change it — encode under a new base name and update `video`.

### 4. Add the entry

```ts
const example: Project = {
  id: maxId + 1,
  name: 'Car Wash',
  kind: 'web', // 'npm' | 'web' | 'pen' | 'app'
  url: 'https://car-wash.oooo.so',
  video: 'car-wash',
  model: 'claude',
  github: 'https://github.com/CatsJuice/car-wash', // only if public
}
```

## Checklist

Before committing:

- [ ] Entry is at the requested position; `id` is unique; `model` is the one the user named.
- [ ] The user chose whether to have a custom sticker. They approved the custom design, or the automatic sticker was checked in the book.
- [ ] `url` is the current address (prefer the `*.oooo.so` domain when one exists); `github` exists and is public.
- [ ] `media/<video>.mp4`, `media/<video>.av1.mp4`, `media/<video>.avif` exist at 480×360, no audio.
- [ ] `public/media/<video>.avif` exists and is staged (`git status`).
- [ ] `pnpm typecheck` passes; `pnpm build` puts `dist/media/<video>.avif` in place.
- [ ] `pnpm dev` (`.claude/launch.json` → `dev`): the card shows in the right group and position with the right model icon, the poster loads, and hovering plays the video.

After pushing / uploading:

- [ ] `curl -sI https://media.oooo.so/media/<video>.av1.mp4` (and `.mp4`) → `200`, `content-type: video/mp4`, `cache-control: public, max-age=31536000, immutable`.
- [ ] After deploy: `curl -sI https://oooo.so/media/<video>.avif` → `200`.
