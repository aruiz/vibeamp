// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// GStreamer playback: playbin3 → preamp → equalizer → balance → volume → PipeWire,
// with a side branch that hands PCM to the visualizer.
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gst from 'gi://Gst';
import GstApp from 'gi://GstApp'; // eslint-disable-line no-unused-vars -- registers AppSink methods

export const SAMPLES = 1024;

function sinkDescription() {
    const override = GLib.getenv('VIBEAMP_AUDIO_SINK');
    if (override)
        return override;
    if (Gst.ElementFactory.find('pipewiresink'))
        return 'pipewiresink client-name=Vibeamp stream-properties="props,media.role=Music"';
    console.warn('The PipeWire GStreamer plugin is missing; using the default audio output');
    return 'autoaudiosink';
}

export const Player = GObject.registerClass({
    GTypeName: 'VibeampPlayer',
    Signals: {
        'state-changed': {},
        'info-changed': {},
        'ended': {},
        'failed': {param_types: [GObject.TYPE_STRING]},
    },
}, class Player extends GObject.Object {
    constructor() {
        super();
        this.state = 'stopped';
        this.samples = new Float32Array(SAMPLES);
        this._resetSamples();
        this._resetInfo();

        this._playbin = Gst.ElementFactory.make('playbin3', 'player');
        if (!this._playbin)
            throw new Error('GStreamer base plugins are not installed');
        // The tap's queue must hold more than the playback queue (1 s), which runs ahead
        // of the clock; otherwise it drops what is about to be heard.
        const output = Gst.parse_bin_from_description(`
            audioconvert ! volume name=preamp ! equalizer-10bands name=equalizer !
            audiopanorama name=balance ! tee name=split
            split. ! queue ! volume name=volume ! audioconvert ! audioresample ! ${sinkDescription()}
            split. ! queue leaky=downstream max-size-buffers=0 max-size-bytes=0
                max-size-time=3000000000 ! audioconvert !
            audio/x-raw,format=F32LE,channels=1 !
            appsink name=tap max-buffers=16 drop=true wait-on-eos=false`, true);
        for (const name of ['preamp', 'equalizer', 'balance', 'volume', 'tap'])
            this[`_${name}`] = output.get_by_name(name);
        this._inputPad = output.get_static_pad('sink');
        this._playbin.audio_sink = output;
        // Never decode or show the video track of a media file.
        Gst.util_set_object_arg(this._playbin, 'flags', 'audio');

        const bus = this._playbin.get_bus();
        bus.add_signal_watch();
        bus.connect('message', (_bus, message) => this._onMessage(message));
    }

    _resetInfo() {
        this.title = '';
        this.bitrate = 0;
        this.sampleRate = 0;
        this.channels = 0;
        this._live = false;
    }

    _setState(state) {
        if (this.state === state)
            return;
        this.state = state;
        this.emit('state-changed');
    }

    _onMessage(message) {
        switch (message.type) {
        case Gst.MessageType.EOS:
            this.stop();
            this.emit('ended');
            break;
        case Gst.MessageType.ERROR: {
            const [error] = message.parse_error();
            this.stop();
            this.emit('failed', error.message);
            break;
        }
        case Gst.MessageType.TAG:
            this._onTags(message.parse_tag());
            break;
        case Gst.MessageType.ASYNC_DONE:
        case Gst.MessageType.STREAM_START:
            this._readFormat();
            break;
        case Gst.MessageType.BUFFERING:
            if (!this._live && this.state === 'playing') {
                this._playbin.set_state(message.parse_buffering() < 100
                    ? Gst.State.PAUSED : Gst.State.PLAYING);
            }
            break;
        case Gst.MessageType.CLOCK_LOST:
            if (this.state === 'playing') {
                this._playbin.set_state(Gst.State.PAUSED);
                this._playbin.set_state(Gst.State.PLAYING);
            }
            break;
        }
    }

    _onTags(tags) {
        const string = tag => {
            const [ok, value] = tags.get_string(tag);
            return ok ? value : '';
        };
        const title = string(Gst.TAG_TITLE);
        if (title)
            this.title = [string(Gst.TAG_ARTIST), title].filter(Boolean).join(' - ');
        for (const tag of [Gst.TAG_NOMINAL_BITRATE, Gst.TAG_BITRATE]) {
            const [ok, value] = tags.get_uint(tag);
            if (ok && value)
                this.bitrate = value;
        }
        this.emit('info-changed');
    }

    _readFormat() {
        const format = this._inputPad.get_current_caps()?.get_structure(0);
        if (!format)
            return;
        this.sampleRate = format.get_int('rate')[1];
        this.channels = format.get_int('channels')[1];
        this.emit('info-changed');
    }

    play(uri) {
        this._playbin.set_state(Gst.State.NULL);
        this._resetInfo();
        this._resetSamples();
        this._playbin.uri = uri;
        this._live = this._playbin.set_state(Gst.State.PLAYING) === Gst.StateChangeReturn.NO_PREROLL;
        this._setState('playing');
        this.emit('info-changed');
    }

    pause() {
        if (this.state !== 'playing')
            return;
        this._playbin.set_state(Gst.State.PAUSED);
        this._setState('paused');
    }

    resume() {
        if (this.state !== 'paused')
            return;
        this._playbin.set_state(Gst.State.PLAYING);
        this._setState('playing');
    }

    stop() {
        this._playbin.set_state(Gst.State.NULL);
        this._resetSamples();
        this._setState('stopped');
    }

    /** Seconds. */
    get position() {
        const [ok, value] = this._playbin.query_position(Gst.Format.TIME);
        return ok && this.state !== 'stopped' ? value / Gst.SECOND : 0;
    }

    /** Seconds, or -1 when unknown (stopped, or a live stream). */
    get duration() {
        const [ok, value] = this._playbin.query_duration(Gst.Format.TIME);
        return ok && value > 0 && this.state !== 'stopped' ? value / Gst.SECOND : -1;
    }

    seek(seconds) {
        const duration = this.duration;
        if (duration < 0)
            return;
        const target = Math.max(0, Math.min(seconds, duration));
        this._playbin.seek_simple(Gst.Format.TIME,
            Gst.SeekFlags.FLUSH | Gst.SeekFlags.KEY_UNIT, Math.floor(target * Gst.SECOND));
    }

    setVolume(percent) {
        // A cubic curve makes the slider feel even to the ear.
        this._volume.volume = (percent / 100) ** 3;
    }

    setBalance(percent) {
        this._balance.panorama = percent / 100;
    }

    setEqualizer(enabled, preamp, bands) {
        this._preamp.volume = enabled ? 10 ** (preamp / 20) : 1;
        for (let i = 0; i < 10; i++)
            this._equalizer[`band${i}`] = enabled ? bands[i] ?? 0 : 0;
    }

    _resetSamples() {
        this.samples.fill(0);
        this._pcm = new Float32Array(SAMPLES);
        this._pcmEnd = 0;
    }

    /** Copy the PCM that is being heard now into `samples`. */
    updateSamples() {
        if (this.state !== 'playing')
            return;
        for (let sample; (sample = this._tap.try_pull_sample(0));)
            this._append(sample);
        // A block can last 100 ms, so move through it with the clock instead of
        // showing its end until the next one arrives.
        const now = this._tap.get_current_running_time() - this._tap.get_latency();
        const ahead = Math.round((this._pcmEnd - now) / Gst.SECOND * (this.sampleRate || 44100));
        const end = Math.max(SAMPLES, Math.min(this._pcm.length, this._pcm.length - ahead));
        this.samples.set(this._pcm.subarray(end - SAMPLES, end));
    }

    /** Append a block to `_pcm`, keeping just enough history for one window. */
    _append(sample) {
        const buffer = sample.get_buffer();
        const bytes = buffer?.extract_dup(0, Number.MAX_SAFE_INTEGER);
        if (!bytes?.length)
            return;
        const fresh = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length >> 2);
        const pcm = new Float32Array(SAMPLES + fresh.length);
        pcm.set(this._pcm.subarray(-SAMPLES));
        pcm.set(fresh, SAMPLES);
        this._pcm = pcm;
        this._pcmEnd = sample.get_segment().to_running_time(Gst.Format.TIME, buffer.pts) +
            fresh.length / (this.sampleRate || 44100) * Gst.SECOND;
    }
});
