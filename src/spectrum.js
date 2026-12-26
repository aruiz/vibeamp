// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// Radix-2 FFT and the bar levels of the spectrum analyser.
const SIZE = 1024;
const window = Float32Array.from({length: SIZE}, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / SIZE));

export function magnitudes(samples) {
    const re = new Float32Array(SIZE), im = new Float32Array(SIZE);
    for (let i = 0, j = 0; i < SIZE; i++) {
        re[j] = samples[i] * window[i];
        let bit = SIZE >> 1;
        for (; j & bit; bit >>= 1)
            j ^= bit;
        j ^= bit;
    }
    for (let length = 2; length <= SIZE; length <<= 1) {
        const half = length >> 1;
        for (let k = 0; k < half; k++) {
            const angle = -2 * Math.PI * k / length;
            const c = Math.cos(angle), s = Math.sin(angle);
            for (let i = k; i < SIZE; i += length) {
                const o = i + half;
                const r = re[o] * c - im[o] * s, m = re[o] * s + im[o] * c;
                re[o] = re[i] - r;
                im[o] = im[i] - m;
                re[i] += r;
                im[i] += m;
            }
        }
    }
    return Float32Array.from({length: SIZE / 2}, (_, i) => Math.hypot(re[i], im[i]) * 4 / SIZE);
}

/** Levels from 0 to 1 in `count` logarithmic bands from about 60 Hz to 16 kHz. */
export function bandLevels(samples, count, rate = 44100) {
    const bins = magnitudes(samples);
    const bin = hz => hz * SIZE / rate;
    return Array.from({length: count}, (_, i) => {
        const from = Math.floor(bin(60 * (16000 / 60) ** (i / count)));
        const to = Math.max(from + 1, Math.floor(bin(60 * (16000 / 60) ** ((i + 1) / count))));
        let peak = 0;
        for (let b = Math.max(1, from); b < Math.min(to, bins.length); b++)
            peak = Math.max(peak, bins[b]);
        // Treble carries less energy, so lift it gently.
        const db = 20 * Math.log10(peak + 1e-9) + i / count * 14;
        return Math.max(0, Math.min(1, (db + 58) / 58));
    });
}
