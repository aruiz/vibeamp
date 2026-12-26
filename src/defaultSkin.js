// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// The built-in skin. Original artwork, drawn in code using the classic sheet
// layout; also supplies any sheet that a loaded skin leaves out.
import {Image} from './image.js';

const C = {
    ink: [16, 13, 31], deep: [25, 20, 48], panel: [47, 38, 82], raised: [73, 59, 120],
    light: [122, 101, 184], lcd: [10, 9, 22], line: [34, 28, 64],
    mint: [94, 240, 200], coral: [255, 122, 107], gold: [255, 205, 112], dim: [92, 82, 140],
    text: [214, 206, 245],
};

export const DEFAULT_COLORS = {
    playlist: {normal: '#b9aee8', current: '#5ef0c8', normalbg: '#0a0916', selectedbg: '#3a2e6b'},
    vis: [
        C.lcd, C.line,
        ...Array.from({length: 16}, (_, i) => mix(C.coral, C.mint, i / 15)),
        C.mint, mix(C.mint, C.text, .3), C.text, mix(C.mint, C.text, .3), C.mint,
        C.gold,
    ],
};

function mix(a, b, t) {
    return a.map((v, i) => Math.round(v + (b[i] - v) * t));
}

// Each glyph is five rows of four bits.
const GLYPHS = {
    a: '69f99', b: 'e9e9e', c: '78887', d: 'e999e', e: 'f8e8f', f: 'f8e88', g: '78b97',
    h: '99f99', i: 'e444e', j: '11196', k: '9aca9', l: '8888f', m: '9ff99', n: '9db99',
    o: '69996', p: 'e9e88', q: '699a5', r: 'e9ea9', s: '7861e', t: 'e4444', u: '99996',
    v: '999a4', w: '99ff9', x: '99699', y: '99716', z: 'f248f',
    0: '6b9d6', 1: '4c44e', 2: 'e168f', 3: 'e161e', 4: '99f11', 5: 'f8e1e', 6: '68e96',
    7: 'f1244', 8: '69696', 9: '69716',
    '"': 'aa000', '@': '69b87', ' ': '00000', '…': '0000a', '.': '00004', ':': '04040',
    '(': '24442', ')': '42224', '-': '00e00', "'": '44000', '!': '44404', '_': '0000f',
    '+': '04e40', '\\': '84421', '/': '12248', '[': '64446', ']': '62226', '^': '4a000',
    '&': '4a4a5', '%': '91249', ',': '00048', '=': '0e0e0', '$': '7a65e', '#': '5f5f5',
    'å': '406f9', 'ö': '90696', 'ä': '906f9', '?': '61202', '*': '0a4a0',
};

// Order of characters on the text sheet; blanks keep the columns aligned.
export const FONT_ROWS = [
    'abcdefghijklmnopqrstuvwxyz"@   ',
    '0123456789….:()-\'!_+\\/[]^&%,=$#',
    'åöä?*',
];

const ICONS = {
    prev: ['#...#', '#..##', '#.###', '#..##', '#...#'],
    play: ['#....', '###..', '#####', '###..', '#....'],
    pause: ['##.##', '##.##', '##.##', '##.##', '##.##'],
    stop: ['#####', '#####', '#####', '#####', '#####'],
    next: ['#...#', '##..#', '###.#', '##..#', '#...#'],
    eject: ['..#..', '.###.', '#####', '.....', '#####'],
    close: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
    min: ['.....', '.....', '.....', '.....', '#####'],
    shade: ['#####', '#####', '.....', '.....', '.....'],
    unshade: ['#####', '#...#', '#...#', '#...#', '#####'],
    menu: ['#####', '.....', '#####', '.....', '#####'],
};

function icon(img, name, x, y, color) {
    ICONS[name].forEach((row, j) => [...row].forEach((c, i) => {
        if (c === '#')
            img.set(x + i, y + j, color);
    }));
}

function text(img, string, x, y, color) {
    for (const char of string.toLowerCase()) {
        [...GLYPHS[char] ?? GLYPHS[' ']].forEach((digit, row) => {
            for (let bit = 0; bit < 4; bit++) {
                if (parseInt(digit, 16) & 8 >> bit)
                    img.set(x + bit, y + row, color);
            }
        });
        x += 5;
    }
}

function gradient(img, x, y, w, h, from, to) {
    for (let j = 0; j < h; j++)
        img.fill(x, y + j, w, 1, mix(from, to, h > 1 ? j / (h - 1) : 0));
}

function box(img, x, y, w, h, pressed = false) {
    img.fill(x, y, w, h, C.ink);
    gradient(img, x + 1, y + 1, w - 2, h - 2, pressed ? C.deep : C.raised, pressed ? C.panel : C.panel);
    img.fill(x + 1, pressed ? y + h - 2 : y + 1, w - 2, 1, pressed ? C.raised : C.light);
}

function well(img, x, y, w, h) {
    img.fill(x, y, w, h, C.ink);
    img.fill(x, y + h - 1, w, 1, C.raised);
    img.fill(x + 1, y + 1, w - 2, h - 2, C.lcd);
}

function body(img, x, y, w, h) {
    gradient(img, x, y, w, h, C.panel, C.deep);
    img.fill(x, y, 1, h, C.light);
    img.fill(x + w - 1, y, 1, h, C.ink);
    img.fill(x, y + h - 1, w, 1, C.ink);
}

function titleBar(img, x, y, w, h, active, title) {
    gradient(img, x, y, w, h, active ? C.raised : C.panel, C.deep);
    img.fill(x, y, w, 1, active ? C.light : C.raised);
    if (!title)
        return;
    const width = title.length * 5 - 1;
    text(img, title, x + (w - width >> 1), y + 4, active ? C.mint : C.dim);
}

function smallButton(img, name, x, y, pressed) {
    box(img, x, y, 9, 9, pressed);
    icon(img, name, x + 2, y + 2, pressed ? C.mint : C.text);
}

function main() {
    const img = new Image(275, 116);
    body(img, 0, 0, 275, 116);
    well(img, 21, 22, 82, 43);
    well(img, 107, 23, 160, 14);
    well(img, 108, 40, 21, 12);
    well(img, 153, 40, 15, 12);
    text(img, 'kbps', 131, 43, C.dim);
    text(img, 'khz', 170, 43, C.dim);
    text(img, 'vibe', 247, 93, C.coral);
    return img;
}

function titlebar() {
    const img = new Image(344, 87);
    titleBar(img, 27, 0, 275, 14, true, 'vibeamp');
    titleBar(img, 27, 15, 275, 14, false, 'vibeamp');
    for (const [y, active] of [[29, true], [42, false]]) {
        titleBar(img, 27, y, 275, 14, active);
        text(img, 'vibeamp', 27 + 20, y + 4, active ? C.mint : C.dim);
        well(img, 27 + 77, y + 3, 42, 9);
        well(img, 27 + 129, y + 2, 34, 10);
        text(img, ':', 27 + 142, y + 4, C.mint);
        ['prev', 'play', 'pause', 'stop', 'next', 'eject'].forEach((name, i) =>
            icon(img, name, 27 + [170, 179, 189, 198, 207, 217][i], y + 5, C.text));
    }
    smallButton(img, 'menu', 0, 0, false);
    smallButton(img, 'menu', 0, 9, true);
    smallButton(img, 'min', 9, 0, false);
    smallButton(img, 'min', 9, 9, true);
    smallButton(img, 'close', 18, 0, false);
    smallButton(img, 'close', 18, 9, true);
    smallButton(img, 'shade', 0, 18, false);
    smallButton(img, 'shade', 9, 18, true);
    smallButton(img, 'unshade', 0, 27, false);
    smallButton(img, 'unshade', 9, 27, true);
    well(img, 0, 36, 17, 7);
    for (const x of [17, 20, 23])
        img.fill(x, 36, 3, 7, C.coral);
    for (const [x, color] of [[304, C.text], [312, C.dim]]) {
        img.fill(x, 0, 8, 43, C.deep);
        [...'oaidv'].forEach((letter, i) => text(img, letter, x + 2, [4, 12, 19, 27, 34][i],
            letter === 'a' || letter === 'i' ? C.panel : color));
    }
    return img;
}

function cbuttons() {
    const img = new Image(136, 36);
    ['prev', 'play', 'pause', 'stop', 'next'].forEach((name, i) => {
        const w = i === 4 ? 22 : 23;
        for (const pressed of [false, true]) {
            const y = pressed ? 18 : 0;
            box(img, i * 23, y, w, 18, pressed);
            icon(img, name, i * 23 + 9, y + 6 + pressed, pressed ? C.mint : C.text);
        }
    });
    for (const pressed of [false, true]) {
        const y = pressed ? 16 : 0;
        box(img, 114, y, 22, 16, pressed);
        icon(img, 'eject', 122, y + 5 + pressed, pressed ? C.mint : C.gold);
    }
    return img;
}

function labelled(img, label, x, y, w, h, on, pressed) {
    box(img, x, y, w, h, pressed);
    const width = label.length * 5 - 1;
    text(img, label, x + (w - width + 1 >> 1), y + (h - 5 >> 1), on ? C.mint : C.text);
}

function shufrep() {
    const img = new Image(92, 85);
    for (let i = 0; i < 4; i++) {
        const on = i > 1, pressed = i % 2 === 1;
        labelled(img, 'rep', 0, i * 15, 28, 15, on, pressed);
        labelled(img, 'shuffle', 28, i * 15, 47, 15, on, pressed);
        const x = pressed ? 46 : 0, y = on ? 73 : 61;
        labelled(img, 'eq', x, y, 23, 12, on, pressed);
        labelled(img, 'pl', x + 23, y, 23, 12, on, pressed);
    }
    return img;
}

function posbar() {
    const img = new Image(307, 10);
    well(img, 0, 2, 248, 6);
    img.fill(0, 0, 248, 2, C.panel);
    img.fill(0, 8, 248, 2, C.panel);
    for (const [x, pressed] of [[248, false], [278, true]]) {
        box(img, x, 0, 29, 10, pressed);
        img.fill(x + 12, 3, 5, 4, pressed ? C.mint : C.coral);
    }
    return img;
}

function levels(x, w, centred) {
    const img = new Image(68, 433);
    for (let i = 0; i < 28; i++) {
        const y = i * 15;
        img.fill(0, y, 68, 15, C.panel);
        well(img, x, y + 3, w, 7);
        const lit = Math.round((w - 4) * i / 27);
        const color = mix(C.mint, C.coral, i / 27);
        img.fill(centred ? x + (w - lit >> 1) : x + 2, y + 5, lit, 3, color);
    }
    for (const [tx, pressed] of [[15, false], [0, true]]) {
        box(img, tx, 422, 14, 11, pressed);
        img.fill(tx + 6, 425, 2, 5, pressed ? C.mint : C.text);
    }
    return img;
}

function monoster() {
    const img = new Image(56, 24);
    for (const [y, color] of [[0, C.mint], [12, C.dim]]) {
        img.fill(0, y, 56, 12, C.panel);
        text(img, 'ster', 5, y + 3, color);
        text(img, 'mono', 32, y + 3, color);
    }
    return img;
}

function playpaus() {
    const img = new Image(42, 9);
    img.fill(0, 0, 42, 9, C.lcd);
    icon(img, 'play', 2, 2, C.mint);
    icon(img, 'pause', 11, 2, C.gold);
    icon(img, 'stop', 20, 2, C.coral);
    return img;
}

function digits() {
    // Segments: top, upper-left, upper-right, middle, lower-left, lower-right, bottom.
    const segments = ['1110111', '0010010', '1011101', '1011011', '0111010',
        '1101011', '1101111', '1010010', '1111111', '1111011'];
    const places = [[1, 0, 6, 2], [0, 1, 2, 5], [6, 1, 2, 5], [1, 5, 6, 2],
        [0, 7, 2, 5], [6, 7, 2, 5], [1, 11, 6, 2]];
    const img = new Image(108, 13);
    img.fill(0, 0, 108, 13, C.lcd);
    segments.forEach((bits, digit) => places.forEach(([x, y, w, h], i) => {
        if (bits[i] === '1')
            img.fill(digit * 9 + x, y, w, h, C.mint);
    }));
    img.fill(100, 5, 6, 2, C.mint);
    return img;
}

function font() {
    const img = new Image(155, 18);
    img.fill(0, 0, 155, 18, C.lcd);
    FONT_ROWS.forEach((row, y) => text(img, row, 0, y * 6, C.mint));
    return img;
}

function eqmain() {
    const img = new Image(275, 315);
    body(img, 0, 0, 275, 116);
    text(img, 'pre', 20, 104, C.dim);
    text(img, '+12', 47, 39, C.dim);
    text(img, '0', 52, 67, C.dim);
    text(img, '-12', 47, 95, C.dim);
    ['60', '170', '310', '600', '1k', '3k', '6k', '12k', '14k', '16k'].forEach((label, i) =>
        text(img, label, 78 + i * 18 + (15 - label.length * 5 >> 1), 104, C.dim));
    smallButton(img, 'close', 0, 116, false);
    smallButton(img, 'close', 0, 125, true);
    for (const [i, x] of [10, 69, 128, 187].entries()) {
        labelled(img, 'on', x, 119, 26, 12, i % 2 === 1, i > 1);
        labelled(img, 'auto', x + 26, 119, 32, 12, i % 2 === 1, i > 1);
    }
    titleBar(img, 0, 134, 275, 14, true, 'equalizer');
    titleBar(img, 0, 149, 275, 14, false, 'equalizer');
    for (const [y, pressed] of [[164, false], [176, true]]) {
        box(img, 0, y, 11, 11, pressed);
        img.fill(3, y + 5, 5, 1, pressed ? C.mint : C.text);
        labelled(img, 'presets', 224, y, 44, 12, false, pressed);
    }
    for (let i = 0; i < 28; i++) {
        const x = 13 + i % 14 * 15, y = 164 + Math.floor(i / 14) * 65;
        img.fill(x, y, 14, 63, mix(C.panel, C.deep, .5));
        well(img, x + 4, y, 6, 63);
        const reach = Math.round((i - 13.5) / 13.5 * 29);
        img.fill(x + 6, reach > 0 ? y + 31 - reach : y + 31, 2, Math.max(1, Math.abs(reach)),
            mix(C.mint, C.coral, i / 27));
    }
    well(img, 0, 294, 113, 19);
    for (let i = 0; i < 19; i++)
        img.set(115, 294 + i, mix(C.coral, C.mint, i / 18));
    img.fill(0, 314, 113, 1, C.dim);
    return img;
}

function pledit() {
    const img = new Image(280, 186);
    for (const [y, active] of [[0, true], [21, false]]) {
        for (const [x, w, title] of [[0, 25], [26, 100, 'playlist'], [127, 25], [153, 25]]) {
            gradient(img, x, y, w, 20, C.panel, C.panel);
            titleBar(img, x, y, w, 14, active, title);
            img.fill(x, y + 19, w, 1, C.ink);
        }
        img.fill(0, y, 1, 20, C.light);
        smallButton(img, 'shade', 153 + 5, y + 3, false);
        smallButton(img, 'close', 153 + 14, y + 3, false);
    }
    img.fill(0, 42, 12, 29, C.panel);
    img.fill(0, 42, 1, 29, C.light);
    img.fill(11, 42, 1, 29, C.ink);
    img.fill(31, 42, 20, 29, C.panel);
    img.fill(31, 42, 1, 29, C.ink);
    img.fill(35, 42, 10, 29, C.lcd);
    img.fill(50, 42, 1, 29, C.ink);
    for (const [x, pressed] of [[52, false], [61, true]])
        box(img, x, 53, 8, 18, pressed);
    smallButton(img, 'close', 52, 42, true);
    smallButton(img, 'shade', 62, 42, true);
    smallButton(img, 'unshade', 150, 42, true);
    const base = (x, y, w) => {
        gradient(img, x, y, w, 38, C.panel, C.deep);
        img.fill(x, y, w, 1, C.ink);
        img.fill(x, y + 37, w, 1, C.ink);
    };
    base(0, 72, 125);
    img.fill(0, 72, 1, 38, C.light);
    ['add', 'rem', 'sel', 'misc'].forEach((label, i) =>
        labelled(img, label, 14 + i * 29 - 1, 72 + 8, 24, 18, false, false));
    base(126, 72, 150);
    well(img, 126 + 4, 72 + 7, 94, 11);
    well(img, 126 + 63, 72 + 20, 35, 11);
    ['prev', 'play', 'pause', 'stop', 'next', 'eject'].forEach((name, i) =>
        icon(img, name, 126 + 7 + i * 9, 72 + 24, C.text));
    labelled(img, 'list', 126 + 105, 72 + 8, 24, 18, false, false);
    for (let i = 0; i < 4; i++)
        img.fill(126 + 146 - i * 3, 72 + 34 - 9 + i * 3, 1 + i * 3, 1, C.light);
    base(179, 0, 25);
    base(205, 0, 75);
    for (const y of [42, 57]) {
        titleBar(img, 72, y, 25, 14, y === 42);
        titleBar(img, 99, y, 50, 14, y === 42);
        smallButton(img, 'unshade', 99 + 30, y + 3, false);
        smallButton(img, 'close', 99 + 39, y + 3, false);
    }
    return img;
}

export function createDefaultSheets() {
    return {
        main: main(), titlebar: titlebar(), cbuttons: cbuttons(), shufrep: shufrep(),
        posbar: posbar(), volume: levels(0, 68, false), balance: levels(9, 38, true),
        monoster: monoster(), playpaus: playpaus(), nums_ex: digits(), text: font(),
        eqmain: eqmain(), pledit: pledit(),
    };
}
