// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import { InjectionManager } from 'resource:///org/gnome/shell/extensions/extension.js';
import { LayoutManager } from 'resource:///org/gnome/shell/ui/layout.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { WindowManager } from 'resource:///org/gnome/shell/ui/windowManager.js';

export class Overrides {
    constructor(spaces) {
        this.injections = new InjectionManager();
        this._overrideAnimations(spaces);
        this._overrideTopBar(spaces);
        this._overrideWorkspaces(spaces);
    }

    destroy() {
        this.injections.clear();
        Object.defineProperty(this._monitorPrototype, 'inFullscreen', this._inFullscreen);
    }

    _overrideAnimations(spaces) {
        this.injections.overrideMethod(
            WindowManager.prototype,
            '_shouldAnimate',
            original =>
                function () {
                    return !spaces.skipAnimations && original.call(this);
                },
        );

        this.injections.overrideMethod(
            WindowManager.prototype,
            '_prepareAnimationInfo',
            original =>
                function (shellwm, actor, oldFrameRect, change) {
                    if (!spaces.transitions.startSlide(actor.meta_window, change)) {
                        original.call(this, shellwm, actor, oldFrameRect, change);
                        return;
                    }

                    this._sizeChangeWindowDone(shellwm, actor);
                    shellwm.completed_size_change(actor);
                },
        );
    }

    _overrideTopBar(spaces) {
        this._monitorPrototype = Object.getPrototypeOf(Main.layoutManager.primaryMonitor);
        this._inFullscreen = Object.getOwnPropertyDescriptor(
            this._monitorPrototype,
            'inFullscreen',
        );

        const { get: getInFullscreen } = this._inFullscreen;

        Object.defineProperty(this._monitorPrototype, 'inFullscreen', {
            configurable: true,
            get() {
                return getInFullscreen.call(this) || spaces.fullscreen.coversMonitor(this.index);
            },
        });

        this.injections.overrideMethod(
            LayoutManager.prototype,
            '_updateActorVisibility',
            original =>
                function (actorData) {
                    original.call(this, actorData);

                    if (actorData.actor === this.panelBox && spaces.topBar?.shown) {
                        this.panelBox.visible = true;
                    }
                },
        );
    }

    _overrideWorkspaces(spaces) {
        // Gnome shuffles every window along instead, which mixes up the spaces
        this.injections.overrideMethod(
            WindowManager.prototype,
            'insertWorkspace',
            () =>
                function (position) {
                    if (Meta.prefs_get_dynamic_workspaces() && !spaces.desktops.stay) {
                        spaces.insertWorkspace(position);
                    }
                },
        );

        this.injections.overrideMethod(
            Object.getPrototypeOf(Main.wm._workspaceTracker),
            '_checkWorkspaces',
            original =>
                function () {
                    // This can still be queued after disable()
                    if (spaces.desktops?.stay) {
                        this._checkWorkspacesId = 0;
                        return GLib.SOURCE_REMOVE;
                    }

                    const homes = new Set(
                        [...spaces.spaceByWindow.values()].map(space => space.home),
                    );
                    const held = [...homes].filter(home => !home._keepAliveId);

                    held.forEach(home => (home._keepAliveId = -1));

                    try {
                        return original.call(this);
                    } finally {
                        held.forEach(home => (home._keepAliveId = 0));
                    }
                },
        );
    }
}
