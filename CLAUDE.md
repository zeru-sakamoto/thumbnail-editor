# Zeru Thumbnails: notes for Claude

## Git: always ask first

- **Never commit or push on your own.** Only when I explicitly ask, in that conversation.
- **I review every commit message before anything is committed.** Show me the full message (title line, blank
  line, body) and the list of files, then wait for my OK. Commit only after I approve it.
- **Pushing is a separate approval.** After the commit, ask before `git push`. Never force push, delete branches
  or rewrite history without me asking for that exact action.
- Sharing a repo URL or creating a repo is not a request to commit or push.
- Commit style: an imperative summary line ending with a period, a blank line, then `- ` bullets.
- No `Co-Authored-By` line (or any other attribution trailer) in commit messages.

Tauri 2 + Vite (plain JS) desktop app. See README.md for structure, commands and the full layout format.
Docs in the Obsidian vault: `C:\Users\My PC\Documents\Obsidian Vault\Notes\Side Projects\Zeru Thumbnail Editor.md`.
Keep that note in step when behaviour, commands or the layout format change.

## Making a thumbnail for the user

1. Write `<video folder>\thumb\<name>.spec.json` (video folders are in `C:\Users\My PC\Videos\Content\`).
   Assets are file paths, relative to the spec or absolute. Only set fields that differ from the defaults.
2. Skins: `C:\Users\My PC\Videos\Content\_assets\skins\` (`zeru_default.png`, `zeru_christmas.png`,
   `zeru_pumpkin.png`, all classic arms, so use `"model": "default"`).
3. Keep faces and text out of the safe zones: YouTube bottom-right (video length, about x > 1090, y > 656) and
   top-right corner. Vertical: top 210 px, right 160 px from y 620 to 1500, bottom 430 px.
4. Tell the user to open the spec in the app (or run the exe with the spec path). Saving writes `<name>.thumb.json`.

Style: shader screenshot + 2–4 bold words in Superstar, cream text with a near-black outline, no clickbait (the
thumbnail must match the video).

## Development

- `npm run tauri dev`, `npm run tauri build`, `cargo test --manifest-path src-tauri/Cargo.toml`.
- Browser self-test: `npm run dev`, then open `/?selftest`; it must log `SELFTEST OK`.
- New Rust commands go in `src-tauri/src/lib.rs` and the `generate_handler!` list; call them from `src/platform.js`.
- UI icons: pixelarticons only (no emoji). Import the SVG in `src/icons.js`, then use `icon(name)` or a `data-icon` attribute.
