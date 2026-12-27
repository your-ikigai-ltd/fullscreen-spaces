// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { PressureBarrier } from 'resource:///org/gnome/shell/ui/layout.js';

const REVEAL_MS = 200;
const PRESSURE = 10;
const PRESSURE_TIMEOUT_MS = 1000;
const PASS_MS = 250;
const TOOLBAR_HEIGHT = 48;
const POLL_MS = 50;
const POLLS_UNTIL_HIDDEN = 3;

const CUT_OFF = 'fullscreen-spaces-cut-off';
const MENU_TYPES = [
    Meta.WindowType.DROPDOWN_MENU,
    Meta.WindowType.POPUP_MENU,
    Meta.WindowType.COMBO,
];
const { BUTTON1_MASK, BUTTON2_MASK, BUTTON3_MASK } = Clutter.ModifierType;
export const pressed = () =>
    !!(global.get_pointer()[2] & (BUTTON1_MASK | BUTTON2_MASK | BUTTON3_MASK));

export function desktopActors() {
    const { panelBox, primaryMonitor, _trackedActors: tracked } = Main.layoutManager;
    const others = tracked
        .filter(({ trackFullscreen, actor }) => trackFullscreen && actor !== panelBox)
        .map(({ actor }) => actor)
        .filter(actor => Main.layoutManager.findMonitorForActor(actor) === primaryMonitor);

    return [panelBox, ...others];
}

export function picturesOf(actors, monitor) {
    const pictures = new Clutter.Actor({
        x: monitor.x,
        y: monitor.y,
        width: monitor.width,
        height: monitor.height,
    });

    for (const actor of actors) {
        const [x, y] = actor.get_transformed_position();

        pictures.add_child(
            new Clutter.Clone({ source: actor, x: x - monitor.x, y: y - monitor.y }),
        );
    }

    return pictures;
}

export class TopBar {
    constructor(model) {
        this._model = model;

        const { panelBox } = Main.layoutManager;

        this.shown = false;
        this._moved = new Set();
        this._pollId = 0;
        this._reveal = new St.Adjustment({ actor: panelBox, lower: 0, upper: 1, value: 0 });
        this._reveal.connectObject('notify::value', () => this.shown && this._applyShift(), this);
        this._addButtons();

        global.display.connectObject('in-fullscreen-changed', () => this._update(), this);
        global.workspace_manager.connectObject('active-workspace-changed', () => this.drop(), this);
        global.window_manager.connectObject('map', () => this.shown && this._applyShift(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._update(), this);
        Main.overview.connectObject('showing', () => this.drop(), this);
        Main.sessionMode.connectObject('updated', () => this.drop(), this);
        this._update();
    }

    destroy() {
        for (const object of [
            global.display,
            global.workspace_manager,
            global.window_manager,
            Main.layoutManager,
            Main.overview,
            Main.sessionMode,
            this._reveal,
        ]) {
            object.disconnectObject(this);
        }

        this.drop();
        this._endSwitch?.();
        this._removeBarrier();
        this._buttons.destroy();
    }

    get shift() {
        return Math.round(this._reveal.value * Main.layoutManager.panelBox.height);
    }

    drop() {
        if (!this.shown) {
            return;
        }

        this.shown = false;
        GLib.source_remove(this._pollId);
        this._pollId = 0;
        this._reveal.remove_transition('value');
        this._reveal.value = 0;
        this._buttons.hide();

        for (const actor of this._moved) {
            actor.translation_y = 0;
            actor.remove_clip();
            actor.remove_effect_by_name(CUT_OFF);
            actor.disconnectObject(this);
        }

        this._moved.clear();
        Main.panel.translation_y = 0;
        Main.layoutManager.panelBox.clip_to_allocation = false;
        Main.layoutManager._updateVisibility();
        global.compositor.enable_unredirect();
    }

    _show() {
        if (!this.shown) {
            this.shown = true;
            this._idlePolls = 0;
            this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, () => {
                this._poll();
                return GLib.SOURCE_CONTINUE;
            });
            global.compositor.disable_unredirect();
            // Tray icons and stuff can end up after them
            Main.panel._rightBox.set_child_above_sibling(this._buttons, null);
            this._buttons.show();
            Main.layoutManager.panelBox.clip_to_allocation = true;
            this._applyShift();
            Main.layoutManager._updateVisibility();
        }

        this._ease(1);
    }

    _ease(value, onComplete) {
        this._reveal.ease(value, {
            duration: REVEAL_MS,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            onComplete,
        });
    }

    _poll() {
        const inUse = this._isInUse();

        this._idlePolls = inUse ? 0 : this._idlePolls + 1;

        if (inUse && this._hiding) {
            this._hiding = false;
            this._ease(1);
        } else if (this._idlePolls === POLLS_UNTIL_HIDDEN) {
            this._hiding = true;
            this._ease(0, () => this.drop());
        }
    }

    _isInUse() {
        const keyFocus = global.stage.get_key_focus();
        const hasKeyFocus = keyFocus && Main.panel.contains(keyFocus);
        // Any other mode means one of the bar's menus is open
        const hasOpenMenu = Main.actionMode !== Shell.ActionMode.NORMAL;
        const windowHasOpenMenu = this._windowActors().some(actor =>
            MENU_TYPES.includes(actor.meta_window.get_window_type()),
        );

        return (
            this._isPointerNear() || pressed() || hasOpenMenu || hasKeyFocus || windowHasOpenMenu
        );
    }

    _isPointerNear() {
        const { primaryMonitor: monitor, panelBox } = Main.layoutManager;
        const [x, y] = global.get_pointer();

        return (
            x >= monitor.x &&
            x < monitor.x + monitor.width &&
            y >= monitor.y &&
            y < monitor.y + panelBox.height + TOOLBAR_HEIGHT
        );
    }

    _windowActors() {
        const workspace = global.workspace_manager.get_active_workspace();

        return global
            .get_window_actors()
            .filter(
                ({ meta_window: window }) =>
                    window.get_monitor() === Main.layoutManager.primaryIndex &&
                    window.located_on_workspace(workspace) &&
                    window.get_window_type() !== Meta.WindowType.DESKTOP,
            );
    }

    _applyShift() {
        const { primaryMonitor: monitor, panelBox, monitors } = Main.layoutManager;
        const { shift } = this;
        const bottom = monitor.y + monitor.height;
        const monitorBelow = monitors.some(other => other.y === bottom);

        // Only move the panel - moving panelBox resizes every window
        Main.panel.translation_y = shift - panelBox.height;

        const divider = this._model.divider();
        const actors = this._windowActors();

        if (divider) {
            actors.push(divider);
        }

        for (const actor of actors) {
            if (!this._moved.has(actor)) {
                this._moved.add(actor);
                actor.connectObject('destroy', () => this._moved.delete(actor), this);
            }

            actor.translation_y = shift;

            if (monitorBelow) {
                actor.set_clip(0, 0, actor.width, Math.max(0, bottom - shift - actor.y));

                // Does nothing, but gnome won't draw what's behind the clip without an effect
                if (!actor.get_effect(CUT_OFF)) {
                    actor.add_effect_with_name(CUT_OFF, new Clutter.BrightnessContrastEffect());
                }
            }
        }
    }

    _update() {
        this._removeBarrier();
        this.drop();

        if (Main.layoutManager.primaryMonitor?.inFullscreen) {
            this._addBarrier();
        }
    }

    _addBarrier() {
        const { primaryMonitor: monitor, monitors } = Main.layoutManager;
        const hasMonitorAbove = monitors.some(
            other =>
                other.y + other.height === monitor.y &&
                other.x < monitor.x + monitor.width &&
                other.x + other.width > monitor.x,
        );

        this._barrier = new Meta.Barrier({
            backend: global.backend,
            x1: monitor.x,
            x2: monitor.x + monitor.width,
            y1: monitor.y,
            y2: monitor.y,
            directions: Meta.BarrierDirection.POSITIVE_Y,
        });

        if (hasMonitorAbove) {
            this._letThrough(this._barrier);
        }

        this._pressure = new PressureBarrier(
            PRESSURE,
            PRESSURE_TIMEOUT_MS,
            Shell.ActionMode.NORMAL,
        );
        this._pressure.setEventFilter(pressed);
        this._pressure.addBarrier(this._barrier);
        this._pressure.connect('trigger', () => {
            this._hiding = false;
            this._show();
        });
    }

    // Keep pushing and the pointer goes on to the monitor above
    _letThrough(barrier) {
        let since = 0;

        barrier.connect('left', () => (since = 0));
        barrier.connect('hit', (_barrier, event) => {
            since ||= event.time;

            if (
                event.time - since > PASS_MS ||
                Main.actionMode !== Shell.ActionMode.NORMAL ||
                pressed()
            ) {
                barrier.release(event);
            }
        });
    }

    _removeBarrier() {
        this._pressure?.destroy();
        this._barrier?.destroy();
        this._pressure = this._barrier = null;
    }

    _addButtons() {
        this._buttons = new St.BoxLayout({ visible: false });

        const add = (icon, name, action) => {
            const button = new St.Button({
                style_class: 'panel-button',
                style: 'padding: 0 4px;',
                accessible_name: name,
                child: new St.Icon({ icon_name: icon, style_class: 'system-status-icon' }),
            });

            button.connect('clicked', () => {
                const window = this._model.window() ?? this._fullscreenWindow();

                if (window) {
                    action(window);
                }
            });
            this._buttons.add_child(button);
        };

        add('view-restore-symbolic', 'Leave Fullscreen', window => this._model.leave(window));
        add('window-close-symbolic', 'Close', window => window.delete(global.get_current_time()));
        Main.panel._rightBox.add_child(this._buttons);
    }

    _fullscreenWindow() {
        const windows = this._windowActors()
            .map(actor => actor.meta_window)
            .filter(window => window.fullscreen);

        return windows.find(window => window.has_focus()) ?? windows.at(-1);
    }

    // Shows pictures of the bar and dock over the desktops, but not over the spaces
    beginSwitch(monitorGroup, isSpace) {
        this.drop();
        this._endSwitch?.();

        const { primaryMonitor: monitor, panelBox } = Main.layoutManager;
        const actors = desktopActors();
        const pictures = picturesOf(actors, monitor);
        // Look this up now, a space can close halfway through
        const isDesktop = monitorGroup._workspaceGroups.map(group => !isSpace(group.workspace));
        let ended = false;
        let laterId = 0;

        const movePictures = () => {
            if (!ended) {
                this._movePictures(pictures, monitorGroup, isDesktop);
            }
        };

        monitorGroup.connect('notify::progress', movePictures);
        movePictures();
        Main.uiGroup.insert_child_above(pictures, panelBox);
        actors.forEach(actor => (actor.opacity = 0));

        this._endSwitch = () => {
            if (laterId) {
                global.compositor.get_laters().remove(laterId);
            }

            ended = true;
            this._endSwitch = null;
            pictures.destroy();
            actors.forEach(actor => (actor.opacity = 255));
        };

        // Wait a frame, gnome only updates the real bar just before the next redraw
        monitorGroup.connect('destroy', () => {
            if (!ended) {
                laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
                    laterId = 0;
                    this._endSwitch?.();

                    return GLib.SOURCE_REMOVE;
                });
            }
        });
    }

    _movePictures(pictures, monitorGroup, isDesktop) {
        const { progress, baseDistance } = monitorGroup;
        const isRtl = monitorGroup.get_text_direction() === Clutter.TextDirection.RTL;
        const nearest = [Math.floor(progress), Math.ceil(progress)];
        const desktops = nearest.filter(index => isDesktop[index]);

        pictures.visible = desktops.length > 0;

        if (desktops.length === 1) {
            const distance = (desktops[0] - progress) * baseDistance;

            pictures.translation_x = Math.round(isRtl ? -distance : distance);
        } else {
            pictures.translation_x = 0;
        }
    }
}
