// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// Unit tests for the modules that do not need a display.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {createDefaultSheets, FONT_ROWS} from '../src/defaultSkin.js';
import {decodeBmp, Image, Sheet} from '../src/image.js';
import {formatTime, parsePlaylist, PlayQueue, serializePlaylist, Track} from '../src/playlist.js';
import {parseIni, parsePlaylistColors, parseRegions, parseVisColors, Skin} from '../src/skin.js';
import {bandLevels} from '../src/spectrum.js';
import {readZip} from '../src/zip.js';

let failures = 0;
function test(name, body) {
    try {
        body();
        print(`ok - ${name}`);
    } catch (error) {
        failures++;
        print(`not ok - ${name}\n    ${error.message}\n${error.stack}`);
    }
}
function equal(actual, expected) {
    const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
    if (a !== b)
        throw new Error(`got ${a}, expected ${b}`);
}
function throws(body) {
    try {
        body();
    } catch {
        return;
    }
    throw new Error('expected an exception');
}

function bmp({width, height, bits, compression = 0, palette = [], pixels}) {
    const start = 54 + palette.length * 4;
    const out = new Uint8Array(start + pixels.length);
    const view = new DataView(out.buffer);
    view.setUint16(0, 0x4d42, true);
    view.setUint32(10, start, true);
    view.setUint32(14, 40, true);
    view.setInt32(18, width, true);
    view.setInt32(22, height, true);
    view.setUint16(28, bits, true);
    view.setUint32(30, compression, true);
    view.setUint32(46, palette.length, true);
    palette.forEach(([r, g, b], i) => out.set([b, g, r, 0], 54 + i * 4));
    out.set(pixels, start);
    return out;
}

function zip(entries) {
    const parts = [], directory = [];
    let offset = 0;
    const header = (size, fields) => {
        const bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
        for (const [at, width, value] of fields)
            view[`setUint${width}`](at, value, true);
        return bytes;
    };
    for (const [name, data, deflate] of entries) {
        const label = new TextEncoder().encode(name);
        const body = deflate ? new Gio.ZlibCompressor({format: Gio.ZlibCompressorFormat.RAW})
            .convert_bytes(new GLib.Bytes(data)).toArray() : data;
        const method = deflate ? 8 : 0;
        parts.push(header(30, [[0, 32, 0x04034b50], [8, 16, method], [18, 32, body.length],
            [22, 32, data.length], [26, 16, label.length]]), label, body);
        directory.push(header(46, [[0, 32, 0x02014b50], [10, 16, method], [20, 32, body.length],
            [24, 32, data.length], [28, 16, label.length], [42, 32, offset]]), label);
        offset += 30 + label.length + body.length;
    }
    const size = directory.reduce((n, p) => n + p.length, 0);
    const all = [...parts, ...directory, header(22, [[0, 32, 0x06054b50], [8, 16, entries.length],
        [10, 16, entries.length], [12, 32, size], [16, 32, offset]])];
    return Uint8Array.from(all.flatMap(p => [...p]));
}

const RED = [255, 0, 0], GREEN = [0, 255, 0];

test('24-bit BMP is bottom-up BGR', () => {
    const image = decodeBmp(bmp({width: 1, height: 2, bits: 24, pixels: [0, 255, 0, 0, 0, 0, 255, 0]}));
    equal([image.get(0, 0), image.get(0, 1)], [[...RED, 255], [...GREEN, 255]]);
});
test('negative height is top-down', () => {
    const image = decodeBmp(bmp({width: 1, height: -2, bits: 24, pixels: [0, 255, 0, 0, 0, 0, 255, 0]}));
    equal(image.get(0, 0), [...GREEN, 255]);
});
test('1-, 4- and 16-bit BMPs', () => {
    const palette = [RED, GREEN];
    equal(decodeBmp(bmp({width: 2, height: 1, bits: 1, palette, pixels: [0x40, 0, 0, 0]})).get(1, 0), [...GREEN, 255]);
    equal(decodeBmp(bmp({width: 2, height: 1, bits: 4, palette, pixels: [0x10, 0, 0, 0]})).get(0, 0), [...GREEN, 255]);
    equal(decodeBmp(bmp({width: 1, height: 1, bits: 16, pixels: [0, 0x7c, 0, 0]})).get(0, 0), [...RED, 255]);
});
test('RLE8 runs, literals and line ends', () => {
    const image = decodeBmp(bmp({width: 4, height: 2, bits: 8, compression: 1, palette: [RED, GREEN],
        pixels: [4, 1, 0, 0, 0, 3, 1, 0, 1, 0, 0, 1]}));
    equal([0, 1, 2].map(x => image.get(x, 0)[1]), [255, 0, 255]);
    equal([0, 3].map(x => image.get(x, 1)[1]), [255, 255]);
});
test('truncated and invalid BMPs', () => {
    decodeBmp(bmp({width: 4, height: 4, bits: 24, pixels: [1, 2, 3]}));
    throws(() => decodeBmp(new Uint8Array(100)));
    throws(() => decodeBmp(bmp({width: 100000, height: 1, bits: 24, pixels: []})));
});
test('ZIP with stored, deflated and nested entries', () => {
    const data = new Uint8Array(5000).fill(7);
    const files = readZip(zip([['Skin/MAIN.BMP', data, true], ['a.txt', new Uint8Array([1])]]));
    equal([files.get('main.bmp').length, files.get('main.bmp')[4999], files.get('a.txt')[0]], [5000, 7, 1]);
    throws(() => readZip(new Uint8Array(50)));
    throws(() => readZip(new Uint8Array(3)));
});
test('skin text files', () => {
    equal(parseIni('[Text]\r\nNormal=#00FF00 ; note\r\n').text, {normal: '#00FF00'});
    equal(parsePlaylistColors('[Text]\nNormal=00FF00\nCurrent=#ffffff\nNormalBG=oops'),
        {normal: '#00ff00', current: '#ffffff'});
    equal(parseVisColors('24,33,41, // background\n\n999,0,0'), [[24, 33, 41], [255, 0, 0]]);
    equal(parseRegions('[Normal]\nNumPoints=3, 3\nPointList=0,0 9,0 9,9  1,1, 2,1, 2,2'),
        {normal: [[[0, 0], [9, 0], [9, 9]], [[1, 1], [2, 1], [2, 2]]]});
});
test('a partial skin falls back to built-in sheets', () => {
    const main = bmp({width: 1, height: 1, bits: 24, pixels: [0, 0, 255, 0]});
    const skin = new Skin(new Map([['main.bmp', main], ['text.bmp', new Uint8Array(40)]]));
    equal(skin.sheets.main.width, 1);
    equal(skin.sheets.text.width, 155);
    equal(skin.warnings.length, 1);
    equal(skin.visColors.length, 24);
});
test('built-in sheets cover the classic layout', () => {
    const sheets = createDefaultSheets();
    equal([sheets.main.width, sheets.main.height, sheets.eqmain.height], [275, 116, 315]);
    equal(FONT_ROWS.slice(0, 2).map(row => [...row].length), [31, 31]);
});
test('fills, crops and enlargements', () => {
    const image = new Image(3, 2);
    image.fill(1, -1, 5, 2, RED);
    equal([image.get(0, 0), image.get(2, 0), image.get(2, 1)], [[0, 0, 0, 0], [...RED, 255], [0, 0, 0, 0]]);
    const big = image.enlarge(3);
    equal([big.width, big.height], [9, 6]);
    equal([[2, 2], [3, 2], [8, 2], [3, 3]].map(at => big.get(...at)[0]), [0, 255, 255, 0]);
});
test('a sheet offers the smallest image with enough detail', () => {
    const sheet = new Sheet(new Image(1, 1), new Map([[4, new Image(4, 4)], [2, new Image(2, 2)]]));
    equal([.5, 1, 1.25, 2, 2.5, 4, 6].map(ratio => sheet.pick(ratio)[1]), [1, 1, 2, 2, 4, 4, 4]);
    equal(new Sheet(new Image(1, 1)).pick(3)[1], 1);
});
test('larger sheets in a skin', () => {
    const png = GLib.base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAABmJLR0QA/wD/AP+gvaeTAAAAFklEQVQImWP8z8DAwMDAxMDAwMDAAAANHQEDDMfniQAAAABJRU5ErkJggg==');
    const one = bmp({width: 1, height: 1, bits: 24, pixels: [0, 0, 255, 0]});
    const two = bmp({width: 2, height: 1, bits: 24, pixels: [0, 0, 255, 0, 0, 255, 0, 0]});
    const skin = new Skin(new Map([['main.bmp', one], ['main@2x.png', png], ['main@3x.png', png],
        ['text.bmp', two], ['text@2x.png', png], ['posbar@2x.png', png], ['volume@2x.png', one]]));
    const [image, size] = skin.sheets.main.pick(4);
    equal([size, image.width, image.height], [2, 2, 2]);
    equal(image.get(0, 0), [...RED, 255]);
    equal(skin.sheets.text.pick(2)[1], 1);
    // Too small twice, no classic sheet to go with it, and not a PNG.
    equal(skin.warnings.length, 4);
});
test('playlists', () => {
    const file = Gio.File.new_for_path('/music/list.m3u');
    const tracks = parsePlaylist('#EXTM3U\n#EXTINF:61,A - B\nsub\\b.mp3\nhttp://x.org/s\n/abs.ogg\n', file);
    equal(tracks.map(t => [t.uri, t.title, t.duration]), [['file:///music/sub/b.mp3', 'A - B', 61],
        ['http://x.org/s', 's', -1], ['file:///abs.ogg', 'abs', -1]]);
    const again = parsePlaylist(serializePlaylist(tracks), file);
    equal(again.map(t => [t.uri, t.title]), tracks.map(t => [t.uri, t.title]));
    const pls = parsePlaylist('[playlist]\nFile2=http://b/\nFile1=a.mp3\nTitle1=One\nLength1=5', file);
    equal(pls.map(t => t.title)[0], 'One');
    equal(pls.length, 2);
});
test('play order', () => {
    const queue = new PlayQueue(() => 0);
    equal(queue.next(), null);
    const [a, b, c] = ['a', 'b', 'c'].map(n => Track.create(`file:///${n}`));
    queue.append([a, b, c]);
    equal([queue.next(), queue.next(), queue.next()].map(t => t.title), ['a', 'b', 'c']);
    equal(queue.next(), null);
    equal(queue.next({repeat: true}).title, 'a');
    queue.resetShuffle();
    queue.select(b);
    equal([queue.next({shuffle: true}), queue.next({shuffle: true})].map(t => t.title), ['a', 'c']);
    equal(queue.next({shuffle: true}), null);
    equal(queue.previous({shuffle: true}).title, 'a');
    queue.replaceAll([b]);
    equal([queue.current, a.current], [null, false]);
});
test('time format', () => equal([0, 61, 3661, -1].map(formatTime), ['0:00', '1:01', '1:01:01', '']));
test('spectrum finds a tone', () => {
    const tone = Float32Array.from({length: 1024}, (_, i) => Math.sin(2 * Math.PI * 1000 * i / 44100));
    const levels = bandLevels(tone, 19);
    const loudest = levels.indexOf(Math.max(...levels));
    const expected = Math.floor(19 * Math.log(1000 / 60) / Math.log(16000 / 60));
    if (Math.abs(loudest - expected) > 1)
        throw new Error(`peak in band ${loudest}, expected ${expected}`);
    equal(Math.max(...bandLevels(new Float32Array(1024), 19)), 0);
});

if (failures)
    System.exit(1);
