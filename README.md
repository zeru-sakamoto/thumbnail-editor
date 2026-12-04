# Zeru Thumbnails

A desktop thumbnail editor for my Minecraft YouTube / TikTok channel. Layers, posable 3D Minecraft skins, brand
fonts, and export to PNG, JPG or a layered PSD for Krita / CLIP STUDIO PAINT. Claude drafts a layout, I adjust it
here.

Built with Tauri 2 (Rust backend) and Vite (plain JavaScript frontend). The 3D skins use
[skinview3d](https://github.com/bs-community/skinview3d) and PSD export uses [ag-psd](https://github.com/Agamnentzar/ag-psd)
(both MIT). UI icons are [pixelarticons](https://github.com/halfmage/pixelarticons) (MIT).

Full notes are in my Obsidian vault: `Notes/Side Projects/Zeru Thumbnail Editor.md`.

## Run and build

```
npm install
npm run tauri dev      # dev window with hot reload
npm run tauri build    # release exe + NSIS installer in src-tauri/target/release/bundle/nsis/
```

`npm run dev` alone serves the editor in a browser at http://localhost:1420. File access falls back to browser
downloads there. `http://localhost:1420/?selftest` renders a test layout and logs `SELFTEST OK`.

Rust tests: `cargo test --manifest-path src-tauri/Cargo.toml`.

## Layout

| Path | What it is |
|---|---|
| `index.html` | Page markup |
| `src/editor.js` | The editor: document model, layers, 3D skin rendering, canvas, panels, undo, export |
| `src/platform.js` | File access: Tauri dialogs and commands, with browser fallbacks |
| `src/icons.js` | UI icons (pixelarticons SVGs, bundled as text). Add an icon by importing its SVG there |
| `src/style.css` | Styles, in the brand colors |
| `src-tauri/src/lib.rs` | Rust commands (below) and app setup |
| `src-tauri/tauri.conf.json` | Window, CSP, bundle (NSIS, per-user install) |
| `src-tauri/capabilities/default.json` | Permissions: core, dialog, opener, window destroy/set-title |
| `.npmrc` | `legacy-peer-deps=true`, so npm doesn't install React (a peer dependency of pixelarticons that isn't used) |
| `app-icon.png` | Source for `npx tauri icon app-icon.png` |

### Rust commands

| Command | Does |
|---|---|
| `load_layout(path)` | Reads a `.thumb.json` or `.spec.json`, replaces asset file paths with data URLs (relative paths resolve from the layout's folder) |
| `read_text(path)`, `read_data_url(path)` | Read a text file, or an image as a data URL |
| `write_text(path, contents)` | Write a layout |
| `write_binary` | Write PNG/JPG/PSD bytes. Raw body, path in the `x-path` header as hex UTF-8 |
| `list_skins(dir)` | Every PNG in the skin folder, with data URLs |
| `default_skins_dir()` | `<Videos>\Content\_assets\skins` |
| `initial_file()` | A layout path given on the command line |

## Opening files

- `zeru-thumbnail-editor.exe <layout.json>` opens a layout at start.
- Dropping a `.json` on the window opens it. Dropping images adds them (a 64×64 PNG becomes a skin).
- A `.spec.json` (written by Claude, with file paths) opens directly. **Save** then writes a `.thumb.json` next
  to it and never overwrites the spec.
- Exports default to the layout's folder, named after the layout.

## Layout format

```json
{
  "name": "2026-12-10 wither fight",
  "format": "youtube",
  "assets": { "bg": "shot1.png", "zeru": "C:/Users/My PC/Videos/Content/_assets/skins/zeru_default.png" },
  "layers": [
    { "type": "image", "name": "Background", "asset": "bg", "x": 640, "y": 360, "scale": 0.667 },
    { "type": "fill", "name": "Fade", "mode": "fade", "side": "left", "size": 55, "color": "#060C11", "opacity": 0.8 },
    { "type": "skin", "name": "Zeru", "asset": "zeru", "model": "default", "x": 950, "y": 400, "scale": 1.1,
      "pose": { "bodyYaw": -25, "rArmOut": 150 } },
    { "type": "text", "name": "Title", "text": "WE KILLED\nTHE WITHER", "x": 380, "y": 220, "size": 120 }
  ]
}
```

Layers draw bottom to top (first = bottom). Only `type` is required; everything else falls back to the defaults
below. `x`/`y` is the layer's center in canvas pixels. `scale` 1 = 100%. In `assets`, values are file paths (spec)
or data URLs (saved `.thumb.json`).

**Canvas:** `format` is `youtube` (1280×720) or `vertical` (1080×1920).

**All layers except fill:** `name`, `visible` (true), `locked` (false), `x`, `y`, `scale` (1), `rotation` (degrees),
`opacity` (0–1), `flipX` (false), `shadow` `{on, color, opacity, blur, dx, dy}`, `glow` `{on, color, size}`.
Image and skin also have `outline` `{on, color, width}`.

**image:** `asset`, `brightness` / `contrast` / `saturate` (100 = unchanged), `blur` (px). To cover a 1280×720
canvas: `scale = max(1280/w, 720/h)`, `x, y = 640, 360`.

**skin:** `asset` (64×64 PNG), `model` (`auto-detect` | `default` | `slim`), `outerLayer` (true), `pose` in degrees
`{bodyYaw: 25, bodyPitch, bodyRoll, headYaw, headPitch, rArmFwd, rArmOut, lArmFwd, lArmOut, rLegFwd, lLegFwd}`
(all 0 except bodyYaw), `fov` (40), `zoom` (0.9), `ambient` (1), `light` (1). Shadow is on by default.
- At scale 1 a standing player is about 520 px tall. For a YouTube hero shot, use scale 1.0–1.3.
- `bodyYaw` positive turns the player to their left (the viewer's right). `headPitch` positive looks up.
- `*ArmFwd` positive swings the arm forward and up (90 = pointing at the camera, 180 = straight up). `*ArmOut`
  positive raises it sideways. "r" is the player's own right (the viewer's left when facing the camera).
- Preset poses: stand, walk, run, wave, cheer, shocked, point, thinking, facepalm, tpose.

**text:** `text` (`\n` = new line), `font` (`Superstar`), `size` (130), `color` (`#FFFEF4`), `strokeColor`
(`#060C11`), `strokeWidth` (10), `align` (`center`), `lineHeight` (1.0), `letterSpacing` (0), `uppercase` (true),
`extrude` `{on: true, color: "#132637", depth: 10}`, `box` `{on: false, color, opacity, pad}`. Shadow is on.

**fill:** `mode` (`solid` | `fade` | `vignette`), `color`, `opacity`, `side` (fade: `bottom` / `top` / `left` /
`right`), `size` (% of the canvas the fade or vignette covers).

Brand colors: `#060C11` near black, `#132637` navy, `#84C3EC` sky blue, `#C5C5D3` lavender gray, `#FFFEF4` cream.
Fonts (installed on the PC, not bundled): Superstar, Monocraft.
