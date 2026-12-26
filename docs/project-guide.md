# Project guide

How this Next.js project fits together, for anyone new to Next.js. For using the editor, see the [authoring guide](authoring-guide.md).

## What Next.js does here

React turns components, which are functions that return markup, into a page and updates that page as state changes. Next.js is the framework around it: it finds the pages, bundles the code, runs the development server and builds the finished site.

Next.js can also run code on a server for each visit. This project doesn't use that. `output: 'export'` in [next.config.ts](../next.config.ts) makes the build write plain files, which GitHub Pages can host for free. The Next.js docs list [what that rules out](https://nextjs.org/docs/app/guides/static-exports#unsupported-features).

## Where things are

| Folder | What it holds |
| --- | --- |
| `app/` | Pages. Next.js gives these file names a meaning: `page.tsx` is the page at `/`, and `layout.tsx` is the HTML around every page. A new `app/help/page.tsx` would appear at `/help`. |
| `components/` | The parts of the screen, one per file. |
| `hooks/` | The editor's state, and what people can do to it. |
| `lib/` | The map code: heights, water, trees, routes, files and drawing. It is plain TypeScript with no React, so the tests run it directly. |
| `libreterrain/` | Source maps. The build reads the Fernwater files for the map a first visit opens. |
| `tests/`, `tools/` | Unit tests, and the scripts behind the `npm run` commands. |

`app/` is the only one of these folder names that Next.js requires. In imports, `@/` means the top of the project.

## From the build to the screen

1. `npm run build` runs [page.tsx](../app/page.tsx). It is a **Server Component**, the default in `app/`. Here the "server" is the build itself, so [starter.ts](../app/starter.ts) can read files from disk. None of that code is sent to the browser.
2. The page renders [MapEditor](../components/map-editor.tsx) and hands it the Fernwater details as a prop. `'use client'` at the top of that file makes it, and everything it imports, **Client Components**, which can respond to clicks and use browser features.
3. Client Components are rendered once during the build as well, so the page arrives as finished HTML. React then attaches to that HTML in the browser, which is called hydration.
4. There is no browser during the build, so `localStorage`, `window` and the canvas may only be used in effects and event handlers. That is why the saved draft loads in a `useEffect`.

## How an edit travels

Take **Place spawn**, then a click on the map:

1. [MapView](../components/map-view.tsx) turns the click into a map position and calls `clickMap`.
2. [useMapEditor](../hooks/use-map-editor.ts) asks `lib/project.ts` where the marker goes. It then commits a **new** project object, and never changes the old one. That is what makes undo simple: [history.ts](../lib/history.ts) keeps the earlier objects.
3. React re-renders the components that use the state. They read it through `useEditor()`, a React context, so it isn't passed down by hand.
4. Water, warnings and the garden are worked out from the project with `useMemo`, not stored beside it, so they can't get out of step.
5. [usePlanning](../hooks/use-planning.ts) sends the new map to a web worker for the map check, so the page stays responsive.

## Where it steps outside React

Three places do it on purpose:

- **The canvas.** React has no say over canvas pixels. [map-renderer.ts](../lib/map-renderer.ts) draws them, and `MapView` tells it when something changed.
- **Brush strokes.** Copying a large map on every mouse move would be slow. A [stroke](../lib/stroke.ts) copies the map once, paints that copy in place, and commits it as one edit at the end.
- **Text fields.** React's `onChange` fires on every key. [CommitField](../components/commit-field.tsx) waits until you finish with the field, so renaming a lake is one undo step rather than one per letter.

## Make a change

Keep `npm run dev` open and edit a file. The browser updates in place, usually without losing your state. Some places to start:

- **Change some text or a control:** find it in `components/`. Styles are in [globals.css](../app/globals.css).
- **Add a map check rule:** add it to [map-check.ts](../lib/map-check.ts), with a case in `tests/planning.test.ts`. The panel lists whatever rules it gets.
- **Add a tool:** add its name to [tools.ts](../lib/tools.ts), handle it in `clickMap`, and add a `ToolButton`.

In development React runs each effect twice, to expose ones that don't clean up after themselves. The finished site runs them once.

Next.js changes quickly. The docs for the installed version are in `node_modules/next/dist/docs/`.

## If it ever needs a server

Saving maps online would need one. On a host that runs Next.js, such as Vercel, remove `output: 'export'` from the config and leave `BASE_PATH` unset. The rest of the project stays as it is. The address would change, so drafts would need moving with **Save project** and **Open project**.
