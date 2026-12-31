// "Look", on the Settings page: light or dark, a set of colours, and colours of your own.
// theme.js does the work and remembers the choices; this file only draws the controls.
// The colour chooser is the browser's own (<input type="color">), so any colour can be had and nothing is downloaded.
import { h, fill } from './dom.js';

const MODES = [['auto', 'Same as the computer'], ['light', 'Light'], ['dark', 'Dark']];

export function lookBox() {
  const { theme } = window;
  const box = h('div', { class: 'look' });

  // A colour chooser only takes "#rrggbb", but a variable may hold a mixture or a pair (light-dark). So the
  // browser is asked to work it out: an invisible dot is given the colour, and says which it came to.
  // (Its own dot, on the document: a page is built before it is shown, and a colour can only be worked out on show.)
  const probe = h('i', { hidden: true });
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  function colourNow(name) {
    probe.style.color = `var(--${name})`;
    document.body.append(probe);
    canvas.fillStyle = getComputedStyle(probe).color;
    probe.remove();
    canvas.fillRect(0, 0, 1, 1);
    return '#' + [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join('');
  }

  let refresh = () => {};
  function draw() {
    const picker = ([name, label]) => {
      const input = h('input', { type: 'color', 'aria-label': label, oninput: (e) => { theme.setOwn(name, e.target.value); refresh(); } });
      const back = h('button', { class: 'btn quiet small', type: 'button', onclick: () => { theme.setOwn(name, null); refresh(); } }, 'Undo');
      return { name, input, back, el: h('div', { class: 'own' }, h('label', {}, input, label), back) };
    };
    const general = theme.COLOURS.map(picker), stress = theme.STRESS.map(picker), pickers = [...general, ...stress];
    const clear = h('button', { class: 'btn plain', type: 'button', onclick: () => { theme.clearOwn(); refresh(); } }, `Remove my colours for the ${theme.look()} look`);
    // Changes the values and not the elements: a chooser that is open would close if its input were drawn again.
    refresh = () => {
      const own = theme.own();
      for (const p of pickers) {
        const now = colourNow(p.name);
        if (p.input.value !== now) p.input.value = now;
        p.back.hidden = !own[p.name];
      }
      clear.hidden = !Object.keys(own).length;
    };
    fill(box,
      h('div', { class: 'row' }, MODES.map(([mode, label]) => h('button', {
        class: 'btn' + (theme.mode() === mode ? ' primary' : ''), type: 'button', 'aria-pressed': String(theme.mode() === mode), onclick: () => { theme.setMode(mode); draw(); },
      }, label))),
      h('label', {}, 'Colours'),
      h('div', { class: 'row' }, theme.SETS.map(([id, label]) => h('button', {
        class: 'swatch' + (theme.set() === id ? ' on' : ''), type: 'button', 'aria-pressed': String(theme.set() === id), onclick: () => { theme.setSet(id); draw(); },
      }, h('i', { 'data-set': id }), label))),
      h('label', {}, `Your own colours, for the ${theme.look()} look`),
      h('div', { class: 'owns' }, general.map((p) => p.el)),
      h('label', {}, 'Stress colours'),
      h('div', { class: 'owns' }, stress.map((p) => p.el)),
      clear,
      h('p', { class: 'muted small mt6' }, 'Click a colour to choose any other. It is used exactly as you choose it, on top of the set above; light and dark each keep their own. '
        + 'The sets leave the stress colours alone; only you can change them. Those for right and wrong answers are fixed. All of this is remembered in this browser only.'));
    refresh();
  }

  // "Same as the computer": when that changes while the page is open, the choosers show the other look's colours.
  const system = matchMedia('(prefers-color-scheme: dark)');
  const redraw = () => { if (box.isConnected) draw(); else system.removeEventListener('change', redraw); };
  system.addEventListener('change', redraw);

  draw();
  return box;
}
