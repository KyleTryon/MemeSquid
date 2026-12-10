# MemeSquid

The free, local-first meme editor behind [memesquid.com](https://memesquid.com). Built with React, TypeScript, Vite, and Konva.js.

**Remove backgrounds, combine images, add captions, and export—all in your browser.**

## Features

- **Flexible Image Import:** Drag and drop, paste from the clipboard, or choose PNG, JPEG, WebP, and SVG files.
- **Built-in Template Library:** Search and filter the curated local catalog by title, tag, franchise, or artist.
- **Layered Editing:** Combine multiple images, reorder layers, draw freehand, and undo or redo edits.
- **Object groups:** Shift-click text and images on the canvas, then choose **Group objects** or press Ctrl/Cmd+G. On mobile, open **Layers** and tap **Select multiple**. Drag, resize, rotate, reorder, or delete the group together. Choose **Ungroup** or press Ctrl/Cmd+Shift+G to edit the objects individually.
- **Comic panels:** Choose **Comic panels** on desktop or open **Add** on mobile. **Right** inserts a blank panel after the active panel, **Below** starts a new row, and **Duplicate right** copies its editable artwork and groups. Use the panel picker to switch panels and Canvas settings to adjust the gutter. Export saves the entire page.
- **Brush Smoothing:** Draw flowing curves with smoothing enabled at 50% by default. Adjust Smoothing in Draw settings from 0% (direct drawing) to 100%; each new stroke retains its own setting.
- **Local Background Removal:** Remove or restore the background on the main image or any additional image. Inference runs locally in a browser worker; images are not uploaded to a removal service.
- **Quick Image Controls:** Flip imported images horizontally or vertically from the canvas controls.
- **Non-destructive Cropping:** Crop individual images without losing hidden pixels, or crop the full canvas while preserving off-canvas layers for later expansion.
- **Text Editing:** Add multiple text layers, drag or resize them, and customize their appearance. Double-click or double-tap a caption to focus its text field; new captions start with their placeholder text selected so you can type immediately.
- **Properties Panel:**
  - **Typography:** Change font family, size, and alignment.
  - **Sliders and exact values:** Adjust text and image opacity, brush opacity for new strokes, font size, outline width, shadow blur and opacity, and rotation with sliders or numeric fields. Each layer property-slider drag is one undo step; larger typed sizes expand the size sliders' ranges.
  - **Colors:** Customize fill and stroke (outline) colors.
  - **Shadows:** Expand Shadow to adjust color, blur, opacity (shown as a percentage), and X/Y offsets.
  - **Layout:** Fine-tune X/Y coordinates precisely.
  - **Numeric fields:** Apply edits with Enter or by leaving the field; Escape cancels. Empty or invalid entries keep the previous value. Text and image coordinates use the canvas's top-left origin, with positive Y moving down.
- **Proportional Scaling:** Text width and stroke width scale naturally when resizing via the canvas handles.
- **Export:** Copy a PNG to the clipboard or download PNG, JPEG, and WebP files at high quality. Exporting preserves your selected layer and excludes selection handles from the image.
- **Installable PWA:** Add MemeSquid to an Android or iOS home screen and use the core editor offline.

After a successful online installation, the editor, SVG renderer, and template library are cached
for offline use. App updates activate as soon as a complete build is cached and apply on the next
navigation or reload. Open editors retain their cached assets until their tabs close or reload;
updates do not reload an unsaved project. Invalid asset responses and cache storage failures
cannot poison the offline build. The background-removal model and its large WASM runtime are
downloaded separately when background removal is first used.

## Local Background Removal

Background removal is performed on your device with Transformers.js and the
`briaai/RMBG-1.4` model. The first removal requires an approximately 176 MB model download,
which the browser caches for later use. After the model is available, the source image and
generated mask stay in the browser; MemeSquid does not send the image to a background-removal
API.

The editor tries WebGPU first and falls back to WebAssembly when WebGPU is unavailable. An
internet connection is therefore required for the initial model download, but not for later
removals while the model remains cached.

## Local Development

1. Install Node.js 22.12.0 or newer (but below 27) and enable [Corepack](https://nodejs.org/api/corepack.html):
   ```bash
   corepack enable
   ```
2. Install the exact pnpm version pinned by the project and its dependencies:
   ```bash
   corepack install
   pnpm install --frozen-lockfile
   ```
3. Start the development server:
   ```bash
   pnpm dev
   ```

## Meme Template Catalog

Add a template with the interactive terminal form:

```bash
pnpm template:add
```

The form processes a local PNG, JPEG, WebP, or AVIF image, creates normalized source and
thumbnail WebP files, and collects aliases, tags, group relationships, and optional reference
links. Committed entries appear automatically in the app's searchable template library. Use
`pnpm template:add --help` for the equivalent non-interactive flags and `--dry-run` to validate
without writing anything.

The form can also import an Imgflip template from its numeric ID or template-page URL. The
command downloads the blank image only during import, records the Imgflip ID as provenance, and
commits the normalized files locally:

```bash
pnpm template:add --imgflip "https://imgflip.com/memetemplate/516512053/Flork"
```

Use `--image` together with `--imgflip` to supply a downloaded local image while retaining the
Imgflip reference. Imgflip imports always require confirmation unless `--yes` is passed.

Replace an existing template's image from a local file or HTTPS URL without changing its curated
metadata. The command regenerates both WebP assets and updates the recorded image dimensions:

```bash
pnpm template:image:update --id boardroom-meeting-suggestion --image ./incoming/boardroom.png
pnpm template:image:update --id boardroom-meeting-suggestion \
  --image "https://example.com/boardroom.png"
```

Use `--dry-run` to download, process, and validate the replacement without writing. Interactive
runs ask for confirmation; non-interactive writes require `--yes`.

Templates can share reusable property or artist groups. Property groups represent the franchise
or intellectual property that a template comes from. Add a group before assigning templates to it:

```bash
pnpm template:group:add
```

Know Your Meme links are optional context references and do not represent image licensing or
permission. Run `pnpm templates:check` to validate all metadata, relationships, files, dimensions,
duplicate images, and duplicate Imgflip IDs. This validation is also part of `pnpm check`.

## Code Quality

Run the complete local and CI quality gate:

```bash
pnpm check
```

The individual commands include `pnpm templates:check`, `pnpm templates:test`, `pnpm typecheck`,
`pnpm lint`, `pnpm knip`, and `pnpm format:check`. Use `pnpm lint:fix` for safe ESLint fixes and
`pnpm format` to apply Prettier formatting.

## Deploying to Cloudflare Workers

This project deploys its Vite build as Cloudflare Workers static assets and serves it from
`memesquid.com`. The Worker and custom-domain binding are declared in `wrangler.jsonc`.

1. Create a scoped Cloudflare API token with permission to edit Workers for the account containing
   the `memesquid.com` zone.
2. Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as GitHub Actions repository secrets.
3. Push to `main` or `master`, or run the **Deploy to Cloudflare Workers** workflow manually.

The workflow runs the full quality gate, builds `dist`, deploys it, and provisions the custom-domain
binding on the first successful deployment. A conflicting DNS record for the apex hostname must be
removed before Cloudflare can create that binding.

For an authenticated local deployment, run:

```bash
pnpm deploy
```
