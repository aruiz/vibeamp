# SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
# SPDX-License-Identifier: GPL-2.0-only

project('vibeamp',
  version: '0.1.1',
  license: 'GPL-2.0-only',
  meson_version: '>= 1.0.0',
)

gnome = import('gnome')
app_id = 'io.github.aruiz.Vibeamp'
prefix = get_option('prefix')
bindir = prefix / get_option('bindir')
datadir = prefix / get_option('datadir')
pkgdatadir = datadir / meson.project_name()

dependency('gtk4', version: '>= 4.14')
dependency('gjs-1.0', version: '>= 1.80')
dependency('gstreamer-1.0', version: '>= 1.22')
gjs = find_program('gjs')

# Only for compiling the default skin.
import('python').find_installation('python3', modules: ['gi', 'cairo'])
dependency('librsvg-2.0')

# Run-time plugins: warn at configure time rather than fail a distribution build.
gst_inspect = find_program('gst-inspect-1.0', required: false)
if gst_inspect.found()
  foreach element : ['playbin3', 'equalizer-10bands', 'audiopanorama', 'pipewiresink']
    if run_command(gst_inspect, element, check: false).returncode() != 0
      warning('GStreamer element "@0@" is needed at run time but is not installed'.format(element))
    endif
  endforeach
endif

subdir('data')
subdir('src')
subdir('tests')

devenv = environment({'VIBEAMP_BUILD_DIR': meson.project_build_root()})
devenv.prepend('PATH', meson.project_build_root() / 'src')
meson.add_devenv(devenv)

gnome.post_install(
  glib_compile_schemas: true,
  gtk_update_icon_cache: true,
  update_desktop_database: true,
  update_mime_database: true,
)
