// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { Spaces } from '@modules/core/spaces.js';

export default class FullscreenSpaces extends Extension {
    enable() {
        this._spaces = new Spaces(this.getSettings());
    }

    disable() {
        // Uses unlock-dialog cause otherwise every lock closes all the spaces and moves the windows out
        this._spaces.destroy();
        this._spaces = null;
    }
}
