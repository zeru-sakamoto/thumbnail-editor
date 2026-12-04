// Pixel-art UI icons from pixelarticons (https://github.com/halfmage/pixelarticons, MIT).
// Each SVG is bundled as text by Vite and drawn in the current text color.
// To add one: find it in node_modules/pixelarticons/svg/, import it below and add it to ICONS.

import arrowDown from 'pixelarticons/svg/arrow-down.svg?raw';
import arrowUp from 'pixelarticons/svg/arrow-up.svg?raw';
import colorsSwatch from 'pixelarticons/svg/colors-swatch.svg?raw';
import copy from 'pixelarticons/svg/copy.svg?raw';
import download from 'pixelarticons/svg/download.svg?raw';
import eye from 'pixelarticons/svg/eye.svg?raw';
import eyeOff from 'pixelarticons/svg/eye-off.svg?raw';
import folder from 'pixelarticons/svg/folder.svg?raw';
import human from 'pixelarticons/svg/human-arms-up.svg?raw';
import image from 'pixelarticons/svg/image.svg?raw';
import images from 'pixelarticons/svg/images.svg?raw';
import lock from 'pixelarticons/svg/lock.svg?raw';
import plusBox from 'pixelarticons/svg/plus-box.svg?raw';
import reload from 'pixelarticons/svg/reload.svg?raw';
import save from 'pixelarticons/svg/save.svg?raw';
import shield from 'pixelarticons/svg/shield.svg?raw';
import smartphone from 'pixelarticons/svg/smartphone.svg?raw';
import textCursor from 'pixelarticons/svg/text-cursor.svg?raw';
import trash from 'pixelarticons/svg/trash.svg?raw';
import unlock from 'pixelarticons/svg/unlock.svg?raw';

const ICONS = {
  'arrow-down': arrowDown, 'arrow-up': arrowUp, 'colors-swatch': colorsSwatch, copy, download, eye, 'eye-off': eyeOff,
  folder, human, image, images, lock, 'plus-box': plusBox, reload, save, shield, smartphone, 'text-cursor': textCursor,
  trash, unlock,
};

/** Icon for each layer type, used in the layer list and the Add buttons. */
export const LAYER_ICON = { image: 'image', skin: 'human', text: 'text-cursor', fill: 'colors-swatch' };

/** A <span class="icon"> holding the named SVG. */
export function icon(name) {
  const svg = ICONS[name];
  if (!svg) throw new Error(`Unknown icon "${name}"`);
  const span = document.createElement('span');
  span.className = 'icon';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = svg;
  return span;
}

/** Puts an icon at the start of every element with a data-icon attribute. */
export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    if (!el.querySelector(':scope > .icon')) el.prepend(icon(el.dataset.icon));
  });
}
