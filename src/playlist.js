// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// Playlist model, play order, and M3U/PLS parsing. No GTK dependency.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

export const AUDIO_SUFFIXES = new Set(['mp3', 'ogg', 'oga', 'opus', 'flac', 'wav', 'm4a', 'm4b',
    'aac', 'wma', 'ape', 'wv', 'mpc', 'aif', 'aiff', 'mka', 'mod', 'xm', 'it', 's3m', 'mid', 'spx', 'tta']);
export const PLAYLIST_SUFFIXES = new Set(['m3u', 'm3u8', 'pls']);
export const SKIN_SUFFIXES = new Set(['wsz', 'zip']);

export const suffix = name => name.includes('.') ? name.split('.').pop().toLowerCase() : '';

export function formatTime(seconds) {
    if (!(seconds >= 0))
        return '';
    const s = Math.floor(seconds);
    const pad = n => String(n).padStart(2, '0');
    return s >= 3600
        ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
        : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

export const Track = GObject.registerClass({
    GTypeName: 'VibeampTrack',
    Properties: {
        uri: GObject.ParamSpec.string('uri', null, null, GObject.ParamFlags.READWRITE, ''),
        title: GObject.ParamSpec.string('title', null, null, GObject.ParamFlags.READWRITE, ''),
        // Seconds, or -1 while unknown.
        duration: GObject.ParamSpec.double('duration', null, null,
            GObject.ParamFlags.READWRITE, -1, Number.MAX_VALUE, -1),
        current: GObject.ParamSpec.boolean('current', null, null, GObject.ParamFlags.READWRITE, false),
        failed: GObject.ParamSpec.boolean('failed', null, null, GObject.ParamFlags.READWRITE, false),
    },
}, class Track extends GObject.Object {
    static create(uri, title = '', duration = -1) {
        const name = Gio.File.new_for_uri(uri).get_basename() ?? uri;
        const track = new Track({uri, title: title || name.replace(/\.[^.]{1,4}$/, ''), duration});
        track.scanned = Boolean(title) && duration >= 0;
        return track;
    }
});

function resolve(entry, base) {
    if (/^[a-z][a-z0-9+.-]+:\/\//i.test(entry))
        return entry;
    // Playlists written on Windows use backslashes.
    const path = entry.includes('/') ? entry : entry.replaceAll('\\', '/');
    return base.resolve_relative_path(path).get_uri();
}

/** @returns {Track[]} */
export function parsePlaylist(text, file) {
    const base = file.get_parent();
    const lines = text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/).map(l => l.trim());
    if (lines.some(l => /^\[playlist\]$/i.test(l))) {
        const entries = new Map();
        for (const line of lines) {
            const match = line.match(/^(file|title|length)(\d+)=(.*)$/i);
            if (!match)
                continue;
            const entry = entries.get(Number(match[2])) ?? {};
            entry[match[1].toLowerCase()] = match[3];
            entries.set(Number(match[2]), entry);
        }
        return [...entries].sort(([a], [b]) => a - b).filter(([, e]) => e.file)
            .map(([, e]) => Track.create(resolve(e.file, base), e.title,
                Number(e.length) > 0 ? Number(e.length) : -1));
    }
    const tracks = [];
    let title = '', duration = -1;
    for (const line of lines) {
        const info = line.match(/^#EXTINF:\s*(-?[\d.]+)[^,]*,(.*)$/i);
        if (info) {
            duration = Number(info[1]) > 0 ? Number(info[1]) : -1;
            title = info[2].trim();
        } else if (line && !line.startsWith('#')) {
            tracks.push(Track.create(resolve(line, base), title, duration));
            title = '';
            duration = -1;
        }
    }
    return tracks;
}

export function serializePlaylist(tracks) {
    const lines = ['#EXTM3U'];
    for (const track of tracks) {
        const title = track.title.replace(/[\r\n]+/g, ' ');
        lines.push(`#EXTINF:${track.duration >= 0 ? Math.round(track.duration) : -1},${title}`, track.uri);
    }
    return `${lines.join('\n')}\n`;
}

export function readPlaylist(file) {
    const bytes = file.load_contents(null)[1];
    let text;
    try {
        text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    } catch {
        text = Array.from(bytes, b => String.fromCharCode(b)).join('');
    }
    return parsePlaylist(text, file);
}

export class PlayQueue {
    constructor(random = Math.random) {
        this.store = new Gio.ListStore({item_type: Track.$gtype});
        this.current = null;
        this._random = random;
        this._played = new Set();
        this._history = [];
    }

    get tracks() {
        return Array.from({length: this.store.get_n_items()}, (_, i) => this.store.get_item(i));
    }

    append(tracks) {
        this.store.splice(this.store.get_n_items(), 0, tracks);
    }

    replaceAll(tracks) {
        this.store.splice(0, this.store.get_n_items(), tracks);
        const kept = new Set(tracks);
        this._history = this._history.filter(t => kept.has(t));
        this._played = new Set([...this._played].filter(t => kept.has(t)));
        if (this.current && !kept.has(this.current))
            this._mark(null);
    }

    _mark(track) {
        if (this.current)
            this.current.current = false;
        this.current = track;
        if (track)
            track.current = true;
    }

    select(track) {
        if (this.current && this.current !== track)
            this._history.push(this.current);
        this._mark(track);
        this._played.add(track);
        return track;
    }

    next({shuffle = false, repeat = false} = {}) {
        const tracks = this.tracks;
        if (!tracks.length)
            return null;
        if (shuffle) {
            let left = tracks.filter(t => !this._played.has(t));
            if (!left.length) {
                if (!repeat)
                    return null;
                this._played.clear();
                left = tracks.length > 1 ? tracks.filter(t => t !== this.current) : tracks;
            }
            return this.select(left[Math.floor(this._random() * left.length)]);
        }
        const index = tracks.indexOf(this.current) + 1;
        if (index < tracks.length)
            return this.select(tracks[index]);
        return repeat ? this.select(tracks[0]) : null;
    }

    previous({shuffle = false, repeat = false} = {}) {
        const tracks = this.tracks;
        if (!tracks.length)
            return null;
        if (shuffle) {
            const track = this._history.pop();
            if (track)
                this._mark(track);
            return track ?? this.current;
        }
        const index = tracks.indexOf(this.current) - 1;
        if (index >= 0)
            return this.select(tracks[index]);
        return this.select(repeat ? tracks.at(-1) : tracks[0]);
    }

    /** Start a new shuffle round, for example when playback restarts. */
    resetShuffle() {
        this._played.clear();
        this._history = [];
    }
}
