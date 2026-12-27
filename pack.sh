#!/bin/sh
# SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
# SPDX-License-Identifier: GPL-2.0-or-later

set -e
cd "$(dirname "$0")"
mkdir -p dist

build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT

cp -r extension.js prefs.js metadata.json stylesheet.css LICENSE schemas modules "$build"

# Gnome can't resolve @modules, so turn those into normal paths
sed -i "s#from '@modules/#from './modules/#" "$build"/*.js
sed -i "s#from '@modules/#from '../#" "$build"/modules/*/*.js

if grep -rn "@modules" "$build"; then
    echo "Couldn't resolve these imports" >&2
    exit 1
fi

gnome-extensions pack --force --out-dir=dist --extra-source=LICENSE --extra-source=modules "$build"
