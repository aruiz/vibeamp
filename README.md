# Vibeamp

*It really whips the LLM's ass.*

A small music player for GNOME and other Linux desktops that wears classic `.wsz` skins.
Written in GJS with GTK 4 and GtkBuilder templates; plays through GStreamer and PipeWire.
Not affiliated with Winamp. The built-in skin is original artwork.

## Build and install

Needs GTK ≥ 4.14, GJS ≥ 1.80, meson, and the GStreamer base and good plugins plus
`pipewiresink` (Fedora: `pipewire-gstreamer`).

    meson setup _build --prefix=$HOME/.local
    meson install -C _build

Run from the build tree without installing: `meson devenv -C _build vibeamp`

Tests: `meson test -C _build`

## Flatpak

Needs `flatpak-builder` (or `org.flatpak.Builder` from Flathub, run with
`flatpak run org.flatpak.Builder` in its place) and the Flathub remote:

    flatpak-builder --user --install --force-clean --install-deps-from=flathub \
        _flatpak build-aux/io.github.aruiz.Vibeamp.yaml
    flatpak run io.github.aruiz.Vibeamp

The sandbox can read your Music folder. Files elsewhere are opened through the file
chooser. Skins are kept in `~/.var/app/io.github.aruiz.Vibeamp/data/vibeamp/skins`.

## Releases

Set the new version in `meson.build`, add a `<release>` entry for it to the metainfo
file, commit, then push a matching tag:

    git tag v1.2.3 && git push origin mainline v1.2.3

GitHub Actions builds the Flatpak, runs the tests, and publishes a release with a
single `.flatpak` file to download.

## Skins

Drop a `.wsz` file on the window, or use Skins → Load Skin…. Skins are copied to
`~/.local/share/vibeamp/skins`; unpacked skin folders placed there also work.
Sheets that a skin leaves out come from the built-in skin.

Supported: main window, equalizer, playlist, rolled-up main and playlist,
`viscolor.txt`, `pledit.txt` colours, and the main and equalizer shapes in `region.txt`.
Not supported: custom cursors, the rolled-up equalizer, modern (`.wal`) skins.

## Keys

| Key | Action | Key | Action |
|---|---|---|---|
| Z X C V B | previous, play, pause, stop, next | S / R | shuffle / repeat |
| ← → | seek 5 s | ↑ ↓ | volume (outside the track list) |
| L, Shift+L, Ctrl+L | open files, folder, location | Alt+S | load skin |
| Ctrl+D | double size | Ctrl+W | roll up |
| Alt+G / Alt+E | equalizer / playlist | Del | remove from playlist |
| Alt+↑ ↓ | move tracks | Ctrl+T | time remaining |

## License

Copyright © 2026 Alberto Ruiz <aruiz@gnome.org>

GNU General Public License, version 2 only; see [LICENSE](LICENSE).
