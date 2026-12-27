// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
    WORKSPACE_SPACING,
    WorkspaceGroup,
} from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';

import { desktopActors, picturesOf } from '@modules/ui/topBar.js';

const SLIDE_MS = 450;
const REDRAW_LIMIT_MS = 300;

const lerp = (a, b, t) => a + (b - a) * t;

export const Slide = GObject.registerClass(
    {
        Properties: {
            progress: GObject.ParamSpec.double(
                'progress',
                null,
                null,
                GObject.ParamFlags.READWRITE,
                0,
                1,
                0,
            ),
        },
    },
    class FullscreenSpacesSlide extends St.Widget {
        constructor({ window, from, desktop, side, entering, panel }) {
            const monitor = Main.layoutManager.monitors[window.get_monitor()];
            const actor = window.get_compositor_private();
            const before = { frame: window.get_frame_rect(), buffer: window.get_buffer_rect() };
            const picture = actor.paint_to_content(before.buffer);

            super({
                style_class: 'workspace-animation',
                clip_to_allocation: true,
                x: monitor.x,
                y: monitor.y,
                width: monitor.width,
                height: monitor.height,
            });
            this.window = window;
            this._monitor = monitor;
            this._from = from;
            this._beforeRects = before;
            this._side = side;
            this._entering = entering;
            this._progress = 0;

            this._desktop = new WorkspaceGroup(desktop, monitor, window);
            this._after = new Clutter.Clone({ source: actor });
            this._before = new St.Widget({
                content: picture,
                width: before.buffer.width,
                height: before.buffer.height,
            });
            this.add_child(this._desktop);
            // Fullscreen one goes on top cause its corners aren't rounded
            this.add_child(entering ? this._before : this._after);
            this.add_child(entering ? this._after : this._before);
            this.add_child(new WorkspaceGroup(null, monitor, null));

            if (panel) {
                this._addPanel(panel === 'slides' ? this._desktop : this);
            }

            this._place();
            Main.uiGroup.insert_child_above(this, Main.layoutManager.panelBox);
            global.compositor.disable_unredirect();
            this._connectSignals();
        }

        _addPanel(parent) {
            const actors = desktopActors();
            const pictures = picturesOf(actors, this._monitor);

            pictures.set_position(0, 0);
            parent.add_child(pictures);
            actors.forEach(actor => (actor.opacity = 0));
            this.connect('destroy', () => actors.forEach(actor => (actor.opacity = 255)));
        }

        _connectSignals() {
            this.window.connectObject(
                'size-changed',
                () => this._startWhenRedrawn(),
                'unmanaged',
                () => this.destroy(),
                this,
            );
            Main.overview.connectObject('showing', () => this.destroy(), this);
            this._limitId = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, REDRAW_LIMIT_MS, () => {
                this._limitId = 0;
                this._start();
            });
            this.connect('destroy', () => this._onDestroy());
        }

        _onDestroy() {
            if (this._limitId) {
                GLib.source_remove(this._limitId);
            }

            this._limitId = 0;
            this.window.disconnectObject(this);
            Main.overview.disconnectObject(this);
            global.compositor.enable_unredirect();
        }

        get progress() {
            return this._progress;
        }

        set progress(progress) {
            this._progress = progress;
            this._place();
            this.notify('progress');
        }

        _startWhenRedrawn() {
            const monitorRect = global.display.get_monitor_geometry(this._monitor.index);
            const isFullscreen = this.window.get_frame_rect().equal(monitorRect);

            if (isFullscreen === this._entering) {
                this._start();
            }
        }

        _start() {
            if (this._started) {
                return;
            }

            this._started = true;
            this.ease_property('progress', 1, {
                duration: SLIDE_MS,
                mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
                onComplete: () => this.destroy(),
            });
        }

        _place() {
            const monitor = this._monitor;
            const from = this._from;
            const progress = this._progress;
            const away = this._entering ? progress : 1 - progress;
            const spacing =
                WORKSPACE_SPACING * St.ThemeContext.get_for_stage(global.stage).scale_factor;

            this._desktop.translation_x = Math.round(this._side * away * (monitor.width + spacing));

            const after = {
                frame: this.window.get_frame_rect(),
                buffer: this.window.get_buffer_rect(),
            };
            const to = this._entering ? monitor : after.frame;
            const target = {
                x: lerp(from.x, to.x, progress) - monitor.x,
                y: lerp(from.y, to.y, progress) - monitor.y,
                width: lerp(from.width, to.width, progress),
                height: lerp(from.height, to.height, progress),
            };

            this._fit(this._before, this._beforeRects, target);
            this._fit(this._after, after, target);

            const faded = Math.min(1, 2 * progress);

            if (this._entering) {
                this._after.opacity = Math.round(255 * faded);
            } else {
                this._before.opacity = Math.round(255 * (1 - faded));
            }
        }

        // Buffer includes the shadow, frame doesn't
        _fit(picture, { frame, buffer }, target) {
            const scaleX = target.width / frame.width;
            const scaleY = target.height / frame.height;

            picture.set({
                translation_x: target.x + (buffer.x - frame.x) * scaleX,
                translation_y: target.y + (buffer.y - frame.y) * scaleY,
                scale_x: scaleX,
                scale_y: scaleY,
            });
        }
    },
);
