// File access for the editor. Inside the Tauri app this uses native dialogs and the Rust
// commands in src-tauri/src/lib.rs. In a plain browser (vite dev, the self-test) it falls back
// to file inputs and downloads, so the editor still runs there.

import { invoke } from '@tauri-apps/api/core';
import { open, save, ask } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const LAYOUT_FILTER = { name: 'Thumbnail layout', extensions: ['json'] };
const IMAGE_FILTER = { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] };

const hex = (s) => Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, '0')).join('');
export const dirOf = (p) => (p ? p.replace(/[\\/][^\\/]*$/, '') : '');
export const fileName = (p) => (p ? p.replace(/^.*[\\/]/, '') : '');
export const joinPath = (dir, name) => (dir ? dir.replace(/[\\/]+$/, '') + '\\' + name : name);

/* ---------- browser fallbacks ---------- */

function pickFile(accept, multiple = false) {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept, multiple });
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}
const fileToDataUrl = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
function download(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------- API used by the editor ---------- */

/** Ask the user for a layout and return {text, path} (layout JSON with assets embedded), or null. */
export async function openLayoutDialog(defaultDir) {
  if (isTauri) {
    const path = await open({ multiple: false, directory: false, filters: [LAYOUT_FILTER], defaultPath: defaultDir || undefined });
    if (!path) return null;
    return { text: await invoke('load_layout', { path }), path };
  }
  const [f] = await pickFile('.json,application/json');
  return f ? { text: await f.text(), path: null } : null;
}

/** Load a layout file by path (Tauri only). Paths in "assets" are embedded by Rust. */
export const loadLayoutPath = (path) => invoke('load_layout', { path });

/** Ask for image files and return [{name, dataUrl}]. */
export async function pickImages(defaultDir, multiple = true) {
  if (isTauri) {
    const sel = await open({ multiple, filters: [IMAGE_FILTER], defaultPath: defaultDir || undefined });
    if (!sel) return [];
    const paths = Array.isArray(sel) ? sel : [sel];
    return Promise.all(paths.map(async (p) => ({ name: fileName(p).replace(/\.[^.]+$/, ''), dataUrl: await invoke('read_data_url', { path: p }), path: p })));
  }
  const files = await pickFile('image/*', multiple);
  return Promise.all(files.map(async (f) => ({ name: f.name.replace(/\.[^.]+$/, ''), dataUrl: await fileToDataUrl(f) })));
}

/** Read a dropped/known image path as a data URL. */
export const readDataUrl = (path) => invoke('read_data_url', { path });

/**
 * Save data. `data` is a string (text) or a Blob/ArrayBuffer (binary).
 * Without `path` the user picks one (starting at `suggested`). Returns the saved path,
 * 'download' in a browser, or null if cancelled.
 */
export async function saveFile({ data, path, suggested, filter }) {
  if (!isTauri) {
    const blob = data instanceof Blob ? data : new Blob([data]);
    download(blob, fileName(suggested) || 'file');
    return 'download';
  }
  if (!path) {
    path = await save({ defaultPath: suggested || undefined, filters: filter ? [filter] : undefined });
    if (!path) return null;
  }
  if (typeof data === 'string') {
    await invoke('write_text', { path, contents: data });
  } else {
    const buf = data instanceof Blob ? await data.arrayBuffer() : data;
    await invoke('write_binary', new Uint8Array(buf), { headers: { 'x-path': hex(path) } });
  }
  return path;
}

export async function confirmDialog(message, title = 'Zeru Thumbnails') {
  if (isTauri) return ask(message, { title, kind: 'warning' });
  return window.confirm(message);
}

export async function revealInFolder(path) {
  if (isTauri && path) await revealItemInDir(path);
}

export async function listSkins(dir) { return isTauri ? invoke('list_skins', { dir }) : []; }
export async function defaultSkinsDir() { return isTauri ? invoke('default_skins_dir') : ''; }
export async function pickFolder(defaultDir) {
  if (!isTauri) return null;
  return open({ directory: true, defaultPath: defaultDir || undefined });
}
export async function initialFile() { return isTauri ? invoke('initial_file') : null; }

export function setWindowTitle(title) {
  if (isTauri) getCurrentWindow().setTitle(title).catch(() => {});
  else document.title = title;
}

/** Calls `isDirty()` when the window is closing and asks before discarding changes. */
export function guardClose(isDirty) {
  if (isTauri) {
    getCurrentWindow().onCloseRequested(async (e) => {
      if (isDirty() && !(await confirmDialog('You have unsaved changes. Close anyway?'))) e.preventDefault();
    });
  } else {
    window.addEventListener('beforeunload', (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });
  }
}

/** Calls `onPaths(paths)` when files are dropped on the window (Tauri), or `onFiles(files)` in a browser. */
export function onFileDrop(onPaths, onFiles) {
  if (isTauri) {
    getCurrentWebview().onDragDropEvent((e) => { if (e.payload.type === 'drop') onPaths(e.payload.paths); });
  } else {
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => { e.preventDefault(); onFiles([...e.dataTransfer.files]); });
  }
}
