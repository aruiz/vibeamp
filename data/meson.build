# SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
# SPDX-License-Identifier: GPL-2.0-only

# Generates a template inside the build tree, next to where the bundle looks for it.
subdir('ui')
subdir('skins')

gnome.compile_resources(app_id + '.data', app_id + '.data.gresource.xml',
  source_dir: [meson.current_build_dir(), meson.current_source_dir()],
  dependencies: skins,
  gresource_bundle: true,
  install: true,
  install_dir: pkgdatadir,
)

desktop = configure_file(
  input: app_id + '.desktop.in',
  output: app_id + '.desktop',
  configuration: {'bindir': bindir},
  install: true,
  install_dir: datadir / 'applications',
)

install_data(app_id + '.gschema.xml', install_dir: datadir / 'glib-2.0' / 'schemas')
install_data(app_id + '.metainfo.xml', install_dir: datadir / 'metainfo')
install_data(app_id + '.xml', install_dir: datadir / 'mime' / 'packages')
install_data('icons' / app_id + '.svg', install_dir: datadir / 'icons/hicolor/scalable/apps')
install_data('icons' / app_id + '-symbolic.svg', install_dir: datadir / 'icons/hicolor/symbolic/apps')

# Lets `meson devenv` and the tests find the settings without installing.
gnome.compile_schemas(depend_files: app_id + '.gschema.xml')

desktop_validate = find_program('desktop-file-validate', required: false)
if desktop_validate.found()
  test('desktop file', desktop_validate, args: desktop)
endif
appstreamcli = find_program('appstreamcli', required: false)
if appstreamcli.found()
  test('metainfo', appstreamcli,
    args: ['validate', '--no-net', '--override=url-homepage-missing=info', files(app_id + '.metainfo.xml')])
endif
