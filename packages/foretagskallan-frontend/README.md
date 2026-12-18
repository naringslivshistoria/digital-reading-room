# foretagskallan-frontend

Frontend for Företagskällan, an AI chat where students explore CFN's archives. A standalone site that talks to `foretagskallan-api`.

Vite, React, TypeScript, react-router and Tailwind. The pages are built from the design prototype and are meant to look exactly like it, in light and dark mode.

## Running locally

Requires Node 24 (see `.nvmrc`) and pnpm.

```sh
pnpm install
pnpm dev
```

The site runs on http://localhost:5173. The dev server sends `/api` on to `foretagskallan-api` on http://localhost:4010, so start that package too (see its README; `RAG__MODE=mock` is enough).

## Configuration

| Variable       | Description                                                                                                    | Default                 |
| -------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `VITE_API_URL` | Where the browser reaches `foretagskallan-api`. Set at build time, in Docker with the build argument `API_URL` | `/api` on the same host |

With the default, whatever serves the site in production has to send `/api` on to the API with the prefix removed, like the dev server does.

## Pages

| Path               | Page                                 | Login |
| ------------------ | ------------------------------------ | ----- |
| `/logga-in`        | Log in                               | no    |
| `/glomt-losenord`  | Forgot password                      | no    |
| `/`                | Start: ask a question                | yes   |
| `/chatt/:id`       | A conversation with the AI archivist | yes   |
| `/tips`            | Tips on sources and search           | yes   |
| `/foretagsarkiven` | The companies in the archives        | yes   |

## Structure

Same form as `reading-room-frontend`:

```
src/common       API calls, types and helpers without React
src/components   What several pages share: the frame, the viewer, providers
src/hooks        Hooks and their contexts
src/routes       One folder per page, with its own components
src/test         Test setup
```

The colours are the Figma tokens. They are CSS variables in `src/index.css` and Tailwind colours with the same names (`bg-background-muted`, `text-text-default`). The breakpoints are the prototype's: `sm` 601, `md` 901, `lg` 1180 and `xl` 1601 px, plus `low-860`, `low-760`, `low-720` and `low-660` for low windows.

## Waiting for the backend

- **Forgot password:** the page is there, but `foretagskallan-api` has no endpoint for it, so it only says that it does not work yet.
- **Latest searches:** the eight latest are kept in the browser's `localStorage`, per user. They do not follow the student to another computer.
- **Preview of a source:** the API has no endpoint for the pages of a document. The viewer shows a drawn stand-in page marked "Exempel" and the facts that come with the source (archive, series, volume, page, excerpt). Download is not connected.
- **File type of a source:** not in the API, so every source card has the document icon.
- **The school under the name:** shown when `GET /auth/me` returns `organization`, which it does not do yet.
- **Tips and the list of companies:** written into the frontend.

## Tests and lint

```sh
pnpm test
pnpm lint
pnpm typecheck
pnpm format   # prettier
pnpm build
```

CI reads the Node version from `.nvmrc`.
