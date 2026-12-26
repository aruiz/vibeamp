gnome.compile_resources(app_id + '.src', app_id + '.src.gresource.xml',
  gresource_bundle: true,
  install: true,
  install_dir: pkgdatadir,
)

launcher = configure_file(
  input: 'vibeamp.in',
  output: 'vibeamp',
  configuration: {'GJS': gjs.full_path(), 'pkgdatadir': pkgdatadir},
  install: true,
  install_dir: bindir,
  install_mode: 'rwxr-xr-x',
)

