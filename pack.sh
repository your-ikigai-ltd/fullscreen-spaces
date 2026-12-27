#!/bin/sh
# SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
# SPDX-License-Identifier: GPL-2.0-or-later

set -e
cd "$(dirname "$0")"
mkdir -p dist

set -- --extra-source=LICENSE
for file in *.js; do
    case $file in
        extension.js | prefs.js) ;;
        *) set -- "$@" "--extra-source=$file" ;;
    esac
done
gnome-extensions pack --force --out-dir=dist "$@" .
