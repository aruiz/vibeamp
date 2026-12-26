# SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
# SPDX-License-Identifier: GPL-2.0-only

# The default skin, compiled from its SVG source.
skins = custom_target('adwaita.wsz',
  input: ['adwaita/adwaita.svg', 'adwaita/viscolor.txt', 'adwaita/pledit.txt'],
  output: 'adwaita.wsz',
  command: [find_program('compile-skin.py'), '@INPUT0@', '@OUTPUT@', '@INPUT1@', '@INPUT2@'],
)
