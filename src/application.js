// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// Application: actions, files, and the link between playlist, player and window.
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import GstPbutils from 'gi://GstPbutils';
import Gst from 'gi://Gst';
import Gtk from 'gi://Gtk';

import {Player} from './player.js';
import {AUDIO_SUFFIXES, PLAYLIST_SUFFIXES, PlayQueue, readPlaylist, serializePlaylist, SKIN_SUFFIXES,
    suffix, Track} from './playlist.js';
import {Skin} from './skin.js';
import {settings, theme} from './theme.js';
import {LocationDialog, Window} from './window.js';

for (const method of ['open_multiple', 'open', 'save', 'select_folder'])
    Gio._promisify(Gtk.FileDialog.prototype, method);
Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.File.prototype, 'query_info_async');

const DATA_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), 'vibeamp']);
const SKINS_DIR = Gio.File.new_for_path(GLib.build_filenamev([DATA_DIR, 'skins']));
const SAVED_PLAYLIST = Gio.File.new_for_path(GLib.build_filenamev([DATA_DIR, 'playlist.m3u8']));

// Gains in dB for 60 Hz … 16 kHz.
const PRESETS = {
    'flat': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    'bass-boost': [8, 7, 5, 3, 1, 0, 0, 0, 0, 0],
    'treble-boost': [0, 0, 0, 0, 0, 2, 4, 6, 7, 8],
    'loudness': [6, 4, 1, 0, -1, -1, 0, 3, 5, 6],
    'rock': [5, 4, 2, -1, -2, 0, 2, 4, 5, 5],
    'pop': [-1, 1, 3, 4, 4, 2, 0, -1, -1, -1],
    'dance': [7, 6, 3, 0, 0, -2, -1, 2, 3, 3],
    'electronic': [6, 5, 1, -1, -2, 1, 1, 3, 5, 6],
    'jazz': [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
    'classical': [3, 2, 1, 0, 0, 0, -1, -1, 1, 2],
    'acoustic': [3, 3, 2, 1, 1, 1, 2, 2, 2, 1],
    'voice': [-6, -4, -1, 2, 4, 4, 3, 1, -2, -4],
};

const isDismissed = error => error.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED) ||
    error.matches?.(Gtk.DialogError, Gtk.DialogError.CANCELLED);

function fileFilter(name, suffixes) {
    const filter = new Gtk.FileFilter({name});
    for (const item of suffixes)
        filter.add_suffix(item);
    return filter;
}

function filterList(...filters) {
    const list = new Gio.ListStore({item_type: Gtk.FileFilter.$gtype});
    filters.forEach(filter => list.append(filter));
    return list;
}

export const Application = GObject.registerClass({
    GTypeName: 'VibeampApplication',
}, class Application extends Gtk.Application {
    constructor() {
        super({
            application_id: 'io.github.aruiz.Vibeamp',
            flags: Gio.ApplicationFlags.HANDLES_OPEN,
            resource_base_path: '/io/github/aruiz/Vibeamp',
        });
    }

    vfunc_startup() {
        super.vfunc_startup();
        this._queue = new PlayQueue();
        this._player = new Player();
        this._failures = 0;
        this._scanQueue = [];
        this._addActions();
        theme.attach(Gdk.Display.get_default());
        this._loadSkin();
        settings.connect('changed::skin', () => this._loadSkin());

        this._player.connect('state-changed', () => this._updateInfo());
        this._player.connect('info-changed', () => {
            const track = this._queue.current;
            if (track && this._player.title)
                track.title = this._player.title;
            if (this._player.sampleRate)
                this._failures = 0;
            this._updateInfo();
        });
        this._player.connect('ended', () => this._advance());
        this._player.connect('failed', (_player, message) => this._onFailed(message));

        const applyVolume = () => this._player.setVolume(settings.get_double('volume'));
        const applyBalance = () => this._player.setBalance(settings.get_double('balance'));
        const applyEqualizer = () => this._player.setEqualizer(settings.get_boolean('equalizer-enabled'),
            settings.get_double('preamp'), settings.get_value('equalizer-bands').deepUnpack());
        for (const [apply, ...keys] of [[applyVolume, 'volume'], [applyBalance, 'balance'],
            [applyEqualizer, 'equalizer-enabled', 'preamp', 'equalizer-bands']]) {
            keys.forEach(key => settings.connect(`changed::${key}`, apply));
            apply();
        }

        if (SAVED_PLAYLIST.query_exists(null)) {
            try {
                this._append(readPlaylist(SAVED_PLAYLIST));
            } catch (error) {
                console.warn(`Could not restore the playlist: ${error.message}`);
            }
        }
    }

    vfunc_shutdown() {
        this._player?.stop();
        if (this._timer)
            GLib.source_remove(this._timer);
        try {
            this._writePlaylist(SAVED_PLAYLIST);
        } catch (error) {
            console.warn(`Could not save the playlist: ${error.message}`);
        }
        super.vfunc_shutdown();
    }

    vfunc_activate() {
        if (!this._window)
            this._createWindow();
        this._window.present();
    }

    vfunc_open(files) {
        this.activate();
        this._openFiles(files, {replace: true}).catch(logError);
    }

    _createWindow() {
        this._window = new Window({application: this});
        this._window.insert_action_group('playlist', this._playlistActions);
        this._window.connect('close-request', () => {
            this.quit();
            return false;
        });
        const {main, playlist} = this._window;
        playlist.setQueue(this._queue);
        playlist.connect('activated', (_panel, track) => this._play(this._queue.select(track)));
        main.connect('seek', (_panel, seconds) => this._player.seek(seconds));

        const drop = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
        drop.connect('drop', (_target, list) => {
            this._openFiles(list.get_files()).catch(logError);
            return true;
        });
        this._window.add_controller(drop);

        this._listSkins();
        this._updateInfo();
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
            this._tick();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _tick() {
        const player = this._player;
        this._ticks = (this._ticks ?? 0) + 1;
        if (this._ticks % 4 === 0)
            this._window.playlist.updateTime(this._window.main.updateTime(player));
        if (player.state !== 'paused') {
            player.updateSamples();
            this._window.main.visualize(player.state === 'playing' ? player.samples : null,
                player.sampleRate);
        }
    }

    _updateInfo() {
        const track = this._queue.current;
        const index = track ? this._queue.tracks.indexOf(track) : -1;
        const title = track ? `${index >= 0 ? `${index + 1}. ` : ''}${track.title}` : 'Vibeamp';
        if (!this._window)
            return;
        this._window.title = track ? `${track.title} — Vibeamp` : 'Vibeamp';
        this._window.main.updateInfo(this._player, title);
        this._window.playlist.updateTitle(title);
    }

    // Playback

    get _order() {
        return {shuffle: settings.get_boolean('shuffle'), repeat: settings.get_boolean('repeat')};
    }

    _play(track) {
        if (!track)
            return;
        track.failed = false;
        this._player.play(track.uri);
        this._window?.playlist.reveal(track);
        this._updateInfo();
    }

    _advance() {
        const track = this._queue.next(this._order);
        if (track)
            this._play(track);
        else
            this._queue.resetShuffle();
    }

    _onFailed(message) {
        const track = this._queue.current;
        console.warn(`Cannot play ${track?.uri}: ${message}`);
        if (track)
            track.failed = true;
        this._window?.main.flash(`Error: ${message}`);
        // Skip bad tracks, but give up once everything has failed in a row.
        if (++this._failures < this._queue.store.get_n_items())
            this._advance();
        else
            this._failures = 0;
    }

    _playOrResume() {
        if (this._player.state === 'paused') {
            this._player.resume();
            return;
        }
        this._failures = 0;
        if (this._queue.current)
            this._play(this._queue.current);
        else if (this._queue.store.get_n_items())
            this._advance();
        else
            this.activate_action('open-files', null);
    }

    _step(direction) {
        this._failures = 0;
        const track = this._queue[direction](this._order);
        if (!track)
            return;
        if (this._player.state === 'stopped')
            this._updateInfo();
        else
            this._play(track);
    }

    // Files

    async _collect(files, tracks, explicit = true) {
        for (const file of files) {
            const kind = suffix(file.get_basename() ?? '');
            if (explicit && SKIN_SUFFIXES.has(kind)) {
                this._installSkin(file);
                continue;
            }
            if (PLAYLIST_SUFFIXES.has(kind)) {
                if (explicit)
                    tracks.push(...readPlaylist(file));
                continue;
            }
            let isDirectory = false;
            if (file.is_native()) {
                const info = await file.query_info_async('standard::type', // eslint-disable-line no-await-in-loop
                    Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null);
                isDirectory = info.get_file_type() === Gio.FileType.DIRECTORY;
            }
            if (isDirectory)
                await this._collectFolder(file, tracks); // eslint-disable-line no-await-in-loop
            else if (explicit || AUDIO_SUFFIXES.has(kind))
                tracks.push(Track.create(file.get_uri()));
        }
    }

    async _collectFolder(folder, tracks) {
        const children = [];
        // Not following links keeps a looping tree from recursing for ever.
        const enumerator = await folder.enumerate_children_async('standard::name,standard::type',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT, null);
        for await (const info of enumerator)
            children.push(info.get_name());
        children.sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
        for (const name of children) {
            const child = folder.get_child(name);
            const info = child.query_info('standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
            if (info.get_file_type() === Gio.FileType.DIRECTORY)
                await this._collectFolder(child, tracks); // eslint-disable-line no-await-in-loop
            else if (AUDIO_SUFFIXES.has(suffix(name)))
                tracks.push(Track.create(child.get_uri()));
        }
    }

    async _openFiles(files, {replace = false} = {}) {
        const tracks = [];
        try {
            await this._collect(files, tracks);
        } catch (error) {
            this._showError('Could not open some files', error.message);
        }
        if (!tracks.length)
            return;
        if (replace) {
            this._player.stop();
            this._queue.replaceAll([]);
            this._scanQueue = [];
        }
        this._append(tracks);
        if (replace) {
            this._failures = 0;
            this._queue.resetShuffle();
            this._play(settings.get_boolean('shuffle') ? this._queue.next(this._order)
                : this._queue.select(tracks[0]));
        }
    }

    _append(tracks) {
        this._queue.append(tracks);
        this._scanQueue.push(...tracks.filter(t => !t.scanned && t.uri.startsWith('file:')));
        this._scanNext();
    }

    /** Read titles and durations one file at a time, in the background. */
    _scanNext() {
        if (this._scanning || !this._scanQueue.length)
            return;
        if (!this._discoverer) {
            this._discoverer = GstPbutils.Discoverer.new(5 * Gst.SECOND);
            this._discoverer.connect('discovered', (_discoverer, info) => this._onScanned(info));
            this._discoverer.start();
        }
        this._scanning = this._scanQueue.shift();
        if (!this._discoverer.discover_uri_async(this._scanning.uri)) {
            this._scanning = null;
            GLib.idle_add(GLib.PRIORITY_LOW, () => {
                this._scanNext();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _onScanned(info) {
        const track = this._scanning;
        this._scanning = null;
        if (track && info.get_result() === GstPbutils.DiscovererResult.OK) {
            track.scanned = true;
            track.duration = info.get_duration() / Gst.SECOND;
            for (const tags of [info.get_tags(), info.get_audio_streams()[0]?.get_tags()]) {
                const [hasTitle, title] = tags?.get_string(Gst.TAG_TITLE) ?? [false];
                if (!hasTitle)
                    continue;
                const [hasArtist, artist] = tags.get_string(Gst.TAG_ARTIST);
                track.title = hasArtist ? `${artist} - ${title}` : title;
                break;
            }
            this._window?.playlist.updateTotals();
            if (track === this._queue.current)
                this._updateInfo();
        }
        this._scanNext();
    }

    _writePlaylist(file) {
        GLib.mkdir_with_parents(file.get_parent().get_path() ?? DATA_DIR, 0o755);
        file.replace_contents(new TextEncoder().encode(serializePlaylist(this._queue.tracks)),
            null, false, Gio.FileCreateFlags.NONE, null);
    }

    // Skins

    _loadSkin() {
        const path = settings.get_string('skin');
        try {
            theme.load(path);
        } catch (error) {
            this._showError('Could not load the skin', error.message);
            settings.set_string('skin', '');
        }
    }

    /** Copy a skin into the skins folder and switch to it. */
    _installSkin(file) {
        try {
            Skin.load(file); // reject anything that is not a skin before copying it
            GLib.mkdir_with_parents(SKINS_DIR.get_path(), 0o755);
            const target = SKINS_DIR.get_child(file.get_basename());
            if (!file.equal(target))
                file.copy(target, Gio.FileCopyFlags.OVERWRITE, null, null);
            if (settings.get_string('skin') === target.get_path())
                this._loadSkin();
            settings.set_string('skin', target.get_path());
            this._listSkins();
        } catch (error) {
            this._showError('Could not install the skin', error.message);
        }
    }

    _listSkins() {
        const section = this._window?.main.skins_section;
        if (!section)
            return;
        section.remove_all();
        if (!SKINS_DIR.query_exists(null))
            return;
        const names = [...SKINS_DIR.enumerate_children('standard::name,standard::type',
            Gio.FileQueryInfoFlags.NONE, null)]
            .filter(info => info.get_file_type() === Gio.FileType.DIRECTORY ||
                SKIN_SUFFIXES.has(suffix(info.get_name())))
            .map(info => info.get_name()).sort((a, b) => a.localeCompare(b));
        for (const name of names) {
            const item = Gio.MenuItem.new(name.replace(/\.(wsz|zip)$/i, '').replaceAll('_', '__'), null);
            item.set_action_and_target_value('app.skin',
                new GLib.Variant('s', SKINS_DIR.get_child(name).get_path()));
            section.append_item(item);
        }
    }

    _showError(message, detail) {
        console.warn(`${message}: ${detail}`);
        if (this._window)
            new Gtk.AlertDialog({message, detail}).show(this._window);
    }

    // Actions

    _addActions() {
        for (const key of ['shuffle', 'repeat', 'time-remaining', 'visualizer', 'equalizer-enabled',
            'show-equalizer', 'show-playlist', 'main-shaded', 'playlist-shaded', 'scale', 'skin'])
            this.add_action(settings.create_action(key));

        const add = (group, name, callback, type = null) => {
            const action = new Gio.SimpleAction({name,
                parameter_type: type ? new GLib.VariantType(type) : null});
            action.connect('activate', (_action, parameter) => {
                Promise.resolve(callback(parameter?.deepUnpack())).catch(error => {
                    if (!isDismissed(error))
                        this._showError('Something went wrong', error.message);
                });
            });
            group.add_action(action);
        };

        const app = {
            'play': () => this._playOrResume(),
            'pause': () => this._player.state === 'paused' ? this._player.resume() : this._player.pause(),
            'stop': () => this._player.stop(),
            'next': () => this._step('next'),
            'previous': () => this._step('previous'),
            'open-files': () => this._chooseFiles({replace: true}),
            'open-folder': () => this._chooseFolder({replace: true}),
            'open-location': () => this._chooseLocation({replace: true}),
            'load-skin': async () => {
                const dialog = new Gtk.FileDialog({title: 'Load Skin',
                    filters: filterList(fileFilter('Classic skins', SKIN_SUFFIXES))});
                this._installSkin(await dialog.open(this._window, null));
            },
            'skins-folder': () => {
                GLib.mkdir_with_parents(SKINS_DIR.get_path(), 0o755);
                Gtk.FileLauncher.new(SKINS_DIR).launch(this._window, null, null);
            },
            'get-skins': () => Gtk.UriLauncher.new('https://skins.webamp.org/')
                .launch(this._window, null, null),
            'double-size': () => settings.set_int('scale', settings.get_int('scale') === 1 ? 2 : 1),
            'cycle-visualizer': () => settings.set_string('visualizer',
                {spectrum: 'oscilloscope', oscilloscope: 'off', off: 'spectrum'}[settings.get_string('visualizer')]),
            'about': () => {
                const builder = Gtk.Builder.new_from_resource('/io/github/aruiz/Vibeamp/ui/about-dialog.ui');
                const about = builder.get_object('about');
                about.transient_for = this._window;
                about.present();
            },
            'quit': () => this.quit(),
        };
        for (const [name, callback] of Object.entries(app))
            add(this, name, callback);
        add(this, 'seek-by', seconds => this._player.seek(this._player.position + seconds), 'i');
        add(this, 'volume-by', step => settings.set_double('volume',
            Math.max(0, Math.min(100, settings.get_double('volume') + step))), 'i');
        add(this, 'equalizer-preset', name => {
            settings.set_value('equalizer-bands', new GLib.Variant('ad', PRESETS[name] ?? PRESETS.flat));
            settings.set_boolean('equalizer-enabled', true);
        }, 's');

        const group = this._playlistActions = new Gio.SimpleActionGroup();
        const panel = () => this._window.playlist;
        const keep = test => this._replaceTracks(this._queue.tracks.filter(test));
        const playlist = {
            'add-files': () => this._chooseFiles(),
            'add-folder': () => this._chooseFolder(),
            'add-location': () => this._chooseLocation(),
            'remove': () => {
                const selected = new Set(panel().selected);
                keep(track => !selected.has(track));
            },
            'crop': () => {
                const selected = new Set(panel().selected);
                keep(track => selected.has(track));
            },
            'clear': () => keep(() => false),
            'remove-missing': () => keep(track => !track.uri.startsWith('file:') ||
                Gio.File.new_for_uri(track.uri).query_exists(null)),
            'select-all': () => panel().selection.select_all(),
            'select-none': () => panel().selection.unselect_all(),
            'select-invert': () => {
                const selected = new Set(panel().selected);
                panel().select(this._queue.tracks.filter(track => !selected.has(track)));
            },
            'save': async () => {
                const dialog = new Gtk.FileDialog({title: 'Save Playlist', initial_name: 'playlist.m3u8'});
                this._writePlaylist(await dialog.save(this._window, null));
            },
        };
        for (const [name, callback] of Object.entries(playlist))
            add(group, name, callback);
        add(group, 'sort', order => this._sort(order), 's');
        add(group, 'move', step => this._move(step), 'i');
    }

    _replaceTracks(tracks) {
        const selected = this._window.playlist.selected;
        this._queue.replaceAll(tracks);
        const kept = new Set(tracks);
        this._scanQueue = this._scanQueue.filter(track => kept.has(track));
        this._window.playlist.select(selected);
        this._updateInfo();
    }

    _sort(order) {
        const tracks = this._queue.tracks;
        const compare = key => (a, b) => a[key].localeCompare(b[key], undefined, {numeric: true});
        if (order === 'title') {
            tracks.sort(compare('title'));
        } else if (order === 'path') {
            tracks.sort(compare('uri'));
        } else if (order === 'reverse') {
            tracks.reverse();
        } else {
            for (let i = tracks.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
            }
        }
        this._replaceTracks(tracks);
    }

    _move(step) {
        const tracks = this._queue.tracks;
        const selected = new Set(this._window.playlist.selected);
        const indices = tracks.keys().toArray();
        if (step > 0)
            indices.reverse();
        for (const i of indices) {
            const target = tracks[i + step];
            if (selected.has(tracks[i]) && target && !selected.has(target))
                [tracks[i], tracks[i + step]] = [target, tracks[i]];
        }
        this._replaceTracks(tracks);
    }

    // Dialogs

    async _chooseFiles(options) {
        const everything = new Gtk.FileFilter({name: 'All files'});
        everything.add_pattern('*');
        const dialog = new Gtk.FileDialog({title: 'Open Files', filters: filterList(
            fileFilter('Music and playlists', [...AUDIO_SUFFIXES, ...PLAYLIST_SUFFIXES]), everything)});
        const files = await dialog.open_multiple(this._window, null);
        await this._openFiles([...files], options);
    }

    async _chooseFolder(options) {
        const folder = await new Gtk.FileDialog({title: 'Open Folder'}).select_folder(this._window, null);
        await this._openFiles([folder], options);
    }

    _chooseLocation(options) {
        const dialog = new LocationDialog({transient_for: this._window});
        dialog.connect('chosen', (_dialog, uri) =>
            this._openFiles([Gio.File.new_for_uri(uri)], options).catch(logError));
        dialog.present();
    }
});
