# sqdk.io

Personal site of Christian Probst, built with [Astro](https://astro.build) and Tailwind and deployed to GitHub Pages on every push to `main`.

## Pages

| Path | Source | What it is |
| :-- | :-- | :-- |
| `/` | `src/pages/index.astro` | Splash and title page over an animated bead backdrop (`src/home/`) |
| `/resume/` | `src/pages/resume.astro` | Resume (printable) |
| `/experiments/` | `src/pages/experiments/index.astro` | List of experiments |
| `/experiments/<slug>/` | `src/pages/experiments/<slug>.astro` | One page per experiment |

## Adding an experiment

1. Create `src/pages/experiments/<slug>.astro` (put supporting code in `src/experiments/<slug>/`).
2. Add an entry to the list in `src/experiments/index.ts`. The index page picks it up from there.

## The home page backdrop

`src/home/marble.js` is a single WebGL fragment shader with no dependencies: a grid of white marble beads carved by a slowly moving gyroid surface. The wall colour follows the device theme: tangerine in light mode, royal blue in dark.

- `src/home/splash.js` runs the splash and the hand-over to the title. The splash plays on fresh visits and reloads, and is skipped when arriving from another page on the site, with reduced motion, or without WebGL.
- `src/home/marble-hdr.js` is the same shader on WebGPU with extended brightness. It is used on screens that report high dynamic range, in browsers that have WebGPU.
- Frames are capped at 30 a second. If the GPU can't hold that, the page lowers the render resolution.
- Pressing `x` on the home page shows a tuning bar: stone finish, HDR on or off, theme, replay, and a frame profiler whose log can be copied.

## Commands

| Command | Action |
| :-- | :-- |
| `npm install` | Install dependencies |
| `npm run dev` | Start the dev server at `localhost:4321` |
| `npm run build` | Build the site to `./dist/` |
| `npm run preview` | Preview the build locally |
