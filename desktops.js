// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {manager, now, workspaces} from './workspaces.js';

const isEmpty = workspace => workspace.list_windows().every(window => window.on_all_workspaces);

// Same as macOS
const MOST = 16;

export class Desktops {
    constructor(settings, isSpace) {
        this._settings = settings;
        this._isSpace = isSpace;
        settings.connectObject('changed::keep-desktops', () => this._restore(), this);
        // The queued check is still gnome's version, so queue it again to get ours
        const tracker = Main.wm._workspaceTracker;
        if (tracker?._checkWorkspacesId) {
            global.compositor.get_laters().remove(tracker._checkWorkspacesId);
            tracker._checkWorkspacesId = 0;
            tracker._queueCheckWorkspaces();
        }
        this._restore();
    }

    destroy() {
        this._settings.disconnectObject(this);
    }

    get stay() {
        return Meta.prefs_get_dynamic_workspaces() && this._settings.get_boolean('keep-desktops');
    }

    get canChange() {
        return this.stay || !Meta.prefs_get_dynamic_workspaces();
    }

    get canAdd() {
        return this.canChange && this.list().length < MOST;
    }

    get canRemove() {
        return this.canChange && this.list().length > 1;
    }

    list() {
        return workspaces().filter(workspace => !this._isSpace(workspace));
    }

    nameOf(desktop) {
        return `Desktop ${this.list().indexOf(desktop) + 1}`;
    }

    add() {
        const desktop = manager.append_new_workspace(false, now());
        this.save();
        return desktop;
    }

    remove(desktop) {
        const all = this.list();
        const at = all.indexOf(desktop);
        const other = all[at - 1] ?? all[at + 1];
        if (!other) return;
        desktop
            .list_windows()
            .filter(window => !window.on_all_workspaces)
            .forEach(window => window.change_workspace(other));
        if (desktop.active) other.activate(now());
        manager.remove_workspace(desktop, now());
        this.save();
    }

    save() {
        if (this.stay) this._settings.set_uint('desktops', this.list().length);
    }

    _restore() {
        if (!this.stay) return;
        const all = this.list();
        const wanted =
            this._settings.get_uint('desktops') ||
            Math.max(1, all.filter(desktop => !isEmpty(desktop)).length);
        let count = all.length;
        for (const desktop of all.reverse()) {
            if (count > wanted && isEmpty(desktop) && !desktop.active) {
                manager.remove_workspace(desktop, now());
                count--;
            }
        }
        for (; count < wanted; count++) manager.append_new_workspace(false, now());
        this.save();
    }
}
