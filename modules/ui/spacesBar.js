// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { WorkspaceBackground } from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';
import { WorkspaceThumbnail } from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';

import { manager, now, workspaces } from '@modules/core/workspaces.js';

const THUMBNAIL_PART = 0.1;
const SPACING = 16;
const LABEL_GAP = 6;
const MARGIN = 24;
const OPEN_MS = 200;
const HOVER_MS = 150;

const lerp = (a, b, t) => a + (b - a) * t;
const fraction = name =>
    GObject.ParamSpec.double(name, null, null, GObject.ParamFlags.READWRITE, 0, 1, 0);

const Space = GObject.registerClass(
    {
        Properties: { presence: fraction('presence') },
    },
    class FullscreenSpacesSpace extends St.Widget {
        constructor(bar, workspace, presence) {
            super({
                style_class: 'fullscreen-spaces-space',
                reactive: true,
                track_hover: true,
                can_focus: true,
            });
            this.workspace = workspace;
            this._bar = bar;
            this._presence = presence;
            this.opacity = Math.round(255 * presence);
            this._delegate = this;

            const monitor = Main.layoutManager.primaryMonitor;

            this._thumbnail = new WorkspaceThumbnail(workspace, monitor.index);
            this._thumbnail.setPorthole(monitor.x, monitor.y, monitor.width, monitor.height);

            const background = new WorkspaceBackground(workspace, monitor);

            background.set_position(monitor.x, monitor.y);
            this._thumbnail._contents.insert_child_at_index(background, 0);
            Shell.util_set_hidden_from_pick(this._thumbnail, true);
            this._ring = new St.Widget({ style_class: 'fullscreen-spaces-ring', opacity: 0 });
            this._label = new St.Label({ style_class: 'fullscreen-spaces-label' });
            this._icon = new St.Icon();
            this._button = new St.Button({
                style_class: 'window-close fullscreen-spaces-corner',
                child: this._icon,
                opacity: 0,
                visible: false,
            });
            this._button.connect('clicked', () => this._bar.onButton(workspace));
            this.label_actor = this._label;

            for (const child of [this._thumbnail, this._ring, this._label, this._button]) {
                this.add_child(child);
            }

            const click = new Clutter.ClickGesture();

            click.connect('recognize', () => this._bar.goTo(workspace));
            this.add_action(click);
            this._draggable = DND.makeDraggable(this);
            this._draggable.connect('drag-begin', () => {
                this.dragged = true;
                this.opacity = 80;
            });
            this._draggable.connect('drag-end', () => {
                this.dragged = false;
                this.opacity = 255;
            });
            this.connect('notify::hover', () => this.updateButton());
            this.updateThumbnail();
        }

        get presence() {
            return this._presence;
        }

        set presence(presence) {
            this._presence = presence;
            this.opacity = Math.round(255 * presence);
            this.notify('presence');
            this.queue_relayout();
        }

        update({ name, isSpace }) {
            this._label.text = name;
            this.accessible_name = name;
            this._isSpace = isSpace;
            this._icon.icon_name = isSpace ? 'view-restore-symbolic' : 'window-close-symbolic';
            this._button.accessible_name = isSpace ? 'Leave Fullscreen' : 'Remove Desktop';

            if (this.workspace.active) {
                this._label.add_style_class_name('current');
            } else {
                this._label.remove_style_class_name('current');
            }

            this.updateButton();
        }

        updateThumbnail() {
            const { open } = this._bar;

            this._thumbnail.opacity = Math.round(255 * open);
            this._ring.visible = open > 0;
            this.queue_relayout();
        }

        set current(current) {
            this._ring.opacity = this._ring.has_style_class_name('drop-target')
                ? 255
                : Math.round(255 * current);
        }

        set isTarget(isTarget) {
            if (isTarget) {
                this._ring.add_style_class_name('drop-target');
            } else {
                this._ring.remove_style_class_name('drop-target');
            }

            this._bar.updateRings();
        }

        updateButton() {
            const isShown =
                this.hover &&
                this._bar.open > 0.5 &&
                !this.dragged &&
                this._bar.hasButton(this._isSpace);

            if (isShown) {
                this._button.show();
            }

            this._button.ease({
                opacity: isShown ? 255 : 0,
                duration: HOVER_MS,
                onComplete: () => (this._button.visible = isShown),
            });
        }

        getDragActor() {
            return new Clutter.Clone({ source: this, width: this.width, height: this.height });
        }

        getDragActorSource() {
            return this;
        }

        vfunc_key_press_event(event) {
            if (
                [Clutter.KEY_Return, Clutter.KEY_KP_Enter, Clutter.KEY_space].includes(
                    event.get_key_symbol(),
                )
            ) {
                this._bar.goTo(this.workspace);
                return Clutter.EVENT_STOP;
            }

            return super.vfunc_key_press_event(event);
        }

        vfunc_get_preferred_width() {
            const [, label] = this._label.get_preferred_width(-1);
            const width = this._presence * lerp(label, this._bar.thumbnailSize[0], this._bar.open);

            return [width, width];
        }

        vfunc_get_preferred_height() {
            const [, label] = this._label.get_preferred_height(-1);
            const height = lerp(
                label,
                this._bar.thumbnailSize[1] + LABEL_GAP + label,
                this._bar.open,
            );

            return [height, height];
        }

        vfunc_allocate(box) {
            this.set_allocation(box);

            const {
                open,
                thumbnailSize: [fullWidth, fullHeight],
            } = this._bar;
            const monitor = Main.layoutManager.primaryMonitor;
            const [width, height] = box.get_size();
            const place = (actor, x, y, w, h) => {
                const child = new Clutter.ActorBox();

                child.set_origin(Math.round(x), Math.round(y));
                child.set_size(Math.round(w), Math.round(h));
                actor.allocate(child);
            };
            const [, labelWidth] = this._label.get_preferred_width(-1);
            const [, labelHeight] = this._label.get_preferred_height(-1);
            const shown = open === 0 ? [0, 0] : [fullWidth * lerp(0.6, 1, open), fullHeight * open];
            const left = (width - shown[0]) / 2;

            // Don't show or hide anything in here, it breaks the whole overview layout
            this._thumbnail.setScale(shown[0] / monitor.width, shown[1] / monitor.height);
            place(this._thumbnail, left, 0, ...shown);
            place(this._ring, left - 3, -3, shown[0] + 6, shown[1] + 6);
            place(
                this._label,
                (width - Math.min(labelWidth, Math.max(width, fullWidth))) / 2,
                height - labelHeight,
                Math.min(labelWidth, Math.max(width, fullWidth)),
                labelHeight,
            );

            const [, buttonWidth] = this._button.get_preferred_width(-1);
            const [, buttonHeight] = this._button.get_preferred_height(-1);

            place(
                this._button,
                left - buttonWidth / 3,
                -buttonHeight / 3,
                buttonWidth,
                buttonHeight,
            );
        }
    },
);

// Replaces ThumbnailsBox, so needs the same properties
export const SpacesBar = GObject.registerClass(
    {
        Properties: {
            open: fraction('open'),
            'expand-fraction': fraction('expand-fraction'),
            'should-show': GObject.ParamSpec.boolean(
                'should-show',
                null,
                null,
                GObject.ParamFlags.READABLE,
                true,
            ),
        },
    },
    class FullscreenSpacesBar extends St.Widget {
        constructor(model) {
            super({ reactive: true });
            this._delegate = this;
            this._model = model;
            this._open = 0;
            this._isOpen = false;
            this._drags = 0;
            this._spaces = [];
            this.expandFraction = 1;
            this.maxThumbnailScale = 1;

            this._add = new St.Button({
                style_class: 'fullscreen-spaces-add',
                can_focus: true,
                accessible_name: 'Add Desktop',
                child: new St.Icon({ icon_name: 'list-add-symbolic' }),
            });
            this._add.connect('clicked', () => model.desktops.add());
            this.add_child(this._add);
            this._replaceThumbnails();
            this._connectSignals();

            if (Main.overview.visible) {
                this._fill();
            }
        }

        _replaceThumbnails() {
            this._controls = Main.overview._overview.controls;
            this._replaced = this._controls._thumbnailsBox;
            this._controls.insert_child_above(this, this._replaced);
            this._replaced.hide();
            this._controls._thumbnailsBox = this;
            this._controls.layout_manager._workspacesThumbnails = this;
        }

        _connectSignals() {
            this._adjustment = this._controls._workspaceAdjustment;
            this._adjustment.connectObject('notify::value', () => this.updateRings(), this);

            Main.overview.connectObject(
                'showing',
                () => this._fill(),
                'hidden',
                () => this._clear(),
                'window-drag-begin',
                () => this._onDrag(1),
                'window-drag-end',
                () => this._onDrag(-1),
                'window-drag-cancelled',
                () => this._onDrag(-1),
                'item-drag-begin',
                () => this._onDrag(1),
                'item-drag-end',
                () => this._onDrag(-1),
                'item-drag-cancelled',
                () => this._onDrag(-1),
                this,
            );
            manager.connectObject(
                'notify::n-workspaces',
                () => this.updateSpaces(),
                'workspaces-reordered',
                () => this.updateSpaces(),
                'active-workspace-changed',
                () => this.updateSpaces(),
                this,
            );
            Main.layoutManager.overviewGroup.connectObject(
                'captured-event',
                (_actor, event) => {
                    if (event.type() === Clutter.EventType.MOTION) {
                        this._onPointer(event.get_coords()[1]);
                    }

                    return Clutter.EVENT_PROPAGATE;
                },
                this,
            );
            this.connect('destroy', () => this._onDestroy());
        }

        _onDestroy() {
            for (const object of [
                Main.overview,
                manager,
                Main.layoutManager.overviewGroup,
                this._adjustment,
            ]) {
                object.disconnectObject(this);
            }

            this._controls._thumbnailsBox = this._replaced;
            this._controls.layout_manager._workspacesThumbnails = this._replaced;

            if (Main.overview.visible) {
                this._controls._updateThumbnailsBox();
            }
        }

        get shouldShow() {
            return true;
        }

        setMonitorIndex() {
            this.queue_relayout();
        }

        get open() {
            return this._open;
        }

        set open(open) {
            this._open = open;
            this.notify('open');
            this._spaces.forEach(space => space.updateThumbnail());
            this.queue_relayout();
        }

        get thumbnailSize() {
            const { width, height } = Main.layoutManager.primaryMonitor;
            const count = Math.max(1, this._spaces.length);
            const room = width - 2 * (this._add.width + SPACING) - SPACING * count;
            const thumbnail = Math.min(width * THUMBNAIL_PART, room / count);

            return [thumbnail, (thumbnail * height) / width];
        }

        _setOpen(isOpen) {
            if (this._isOpen === isOpen) {
                return;
            }

            this._isOpen = isOpen;
            this.ease_property('open', isOpen ? 1 : 0, {
                duration: OPEN_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => this._spaces.forEach(space => space.updateButton()),
            });
        }

        _onPointer(y) {
            const [, top] = this.get_transformed_position();

            if (y <= top + this.height) {
                this._setOpen(true);
            } else if (y > top + this.height + MARGIN && this._drags === 0) {
                this._setOpen(false);
            }
        }

        _onDrag(change) {
            this._drags = Math.max(0, this._drags + change);
            this._target = null;

            if (this._drags > 0) {
                this._setOpen(true);
            } else {
                this._onPointer(global.get_pointer()[1]);
            }
        }

        _fill() {
            this._clear();
            this._isOpen = false;
            this.remove_transition('open');
            this.open = 0;
            this._isFilled = true;
            this.updateSpaces(false);
        }

        _clear() {
            this._isFilled = false;
            this._drags = 0;
            this._target = null;
            this._spaces.forEach(space => space.destroy());
            this._spaces = [];
        }

        updateSpaces(animate = true) {
            if (!this._isFilled) {
                return;
            }

            const all = workspaces();
            const oldPositions = new Map(this._spaces.map(space => [space, space.x]));

            this._removeOldSpaces(all);
            this._addNewSpaces(all, animate);
            this._sortSpaces(all);

            for (const space of this._spaces) {
                const index = all.indexOf(space.workspace);
                if (index === -1) {
                    continue;
                }

                const hasMoved = space.lastIndex !== undefined && space.lastIndex !== index;

                space.lastIndex = index;
                space.update({
                    name: this._model.nameOf(space.workspace),
                    isSpace: this._model.isSpace(space.workspace),
                });

                if (hasMoved && animate) {
                    space.cameFrom = oldPositions.get(space);
                }
            }

            this._add.visible = this._model.desktops.canChange;
            this._add.reactive = this._model.desktops.canAdd;
            this.updateRings();
            this.queue_relayout();
        }

        _removeOldSpaces(all) {
            for (const space of this._spaces) {
                if (all.includes(space.workspace) || space.isLeaving) {
                    continue;
                }

                space.isLeaving = true;
                space.reactive = false;
                space._thumbnail.workspaceRemoved();
                space.ease_property('presence', 0, {
                    duration: OPEN_MS,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onComplete: () => {
                        this._spaces = this._spaces.filter(other => other !== space);
                        space.destroy();
                    },
                });
            }
        }

        _addNewSpaces(all, animate) {
            for (const workspace of all) {
                if (this._spaces.some(space => space.workspace === workspace)) {
                    continue;
                }

                const space = new Space(this, workspace, animate ? 0 : 1);

                this.add_child(space);
                this._spaces.push(space);

                if (animate) {
                    space.ease_property('presence', 1, {
                        duration: OPEN_MS,
                        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    });
                }
            }
        }

        // Ones that are on their way out stay where they were
        _sortSpaces(all) {
            const placeOf = space => {
                const index = all.indexOf(space.workspace);

                return index === -1 ? space.lastIndex - 0.5 : index;
            };

            this._spaces.sort((a, b) => placeOf(a) - placeOf(b));
        }

        updateRings() {
            const all = workspaces();

            for (const space of this._spaces) {
                const index = all.indexOf(space.workspace);
                const distance = Math.abs(this._adjustment.value - index);

                space.current = index === -1 ? 0 : Math.max(0, 1 - distance);
            }
        }

        hasButton(isSpace) {
            return isSpace || this._model.desktops.canRemove;
        }

        onButton(workspace) {
            if (this._model.isSpace(workspace)) {
                this._model.leave(workspace);
            } else {
                this._model.desktops.remove(workspace);
            }
        }

        goTo(workspace) {
            if (!workspace.active) {
                workspace.activate(now());
            }

            Main.overview.hide();
        }

        handleDragOver(source, actor, x, _y, time) {
            const target = this._targetAt(x);

            if (source instanceof Space) {
                this._setTarget(null);
                this._reorder(source, target, x);

                return DND.DragMotionResult.MOVE_DROP;
            }

            const result = this._resultFor(source, actor, target, time);

            this._setTarget(result === DND.DragMotionResult.CONTINUE ? null : target);

            return result;
        }

        _reorder(source, target, x) {
            if (!(target instanceof Space) || target === source) {
                return;
            }

            const index = workspaces().indexOf(target.workspace);

            if (index !== -1 && this._passed(source, target, x)) {
                manager.reorder_workspace(source.workspace, index);
            }
        }

        acceptDrop(source, actor, x, _y, time) {
            if (source instanceof Space) {
                actor.destroy();
                return true;
            }

            const target = this._targetAt(x);
            const result = this._resultFor(source, actor, target, time);

            this._setTarget(null);

            if (result === DND.DragMotionResult.CONTINUE) {
                return false;
            }

            if (target === this._add) {
                this._openOnNewDesktop(source);
                return true;
            }

            if (this._model.isSpace(target.workspace)) {
                this._model.join(
                    source.metaWindow,
                    target.workspace,
                    x < target.x + target.width / 2,
                );

                return true;
            }

            return target._thumbnail.acceptDropInternal(source, actor, time);
        }

        _openOnNewDesktop({ metaWindow: window, app }) {
            const index = this._model.desktops.add().index();

            if (window) {
                const { primaryIndex } = Main.layoutManager;

                Main.moveWindowToMonitorAndWorkspace(window, primaryIndex, index, true);
            } else {
                app.open_new_window(index);
            }
        }

        _resultFor(source, actor, target, time) {
            const { CONTINUE, MOVE_DROP } = DND.DragMotionResult;
            const { metaWindow: window } = source;

            if (target === this._add) {
                return this._resultForNewDesktop(source);
            }

            if (!target || target.isLeaving) {
                return CONTINUE;
            }

            if (this._model.isSpace(target.workspace)) {
                const canJoin = window && this._model.canJoin(window, target.workspace);

                return canJoin ? MOVE_DROP : CONTINUE;
            }

            return target._thumbnail.handleDragOverInternal(source, actor, time);
        }

        _resultForNewDesktop({ metaWindow: window, app }) {
            const { CONTINUE, MOVE_DROP, COPY_DROP } = DND.DragMotionResult;

            if (!this._model.desktops.canAdd) {
                return CONTINUE;
            }

            if (window) {
                return MOVE_DROP;
            }

            return app?.can_open_new_window() ? COPY_DROP : CONTINUE;
        }

        // Wait for halfway, otherwise spaces of different widths just keep swapping
        _passed(source, target, x) {
            const middle = target.x + target.width / 2;
            return source.x < target.x ? x > middle : x < middle;
        }

        _targetAt(x) {
            if (this._add.visible && x >= this._add.x) {
                return this._add;
            }

            return (
                this._spaces.find(
                    space => x >= space.x - SPACING / 2 && x < space.x + space.width + SPACING / 2,
                ) ?? null
            );
        }

        _setTarget(target) {
            if (this._target === target) {
                return;
            }

            const mark = (actor, isTarget) => {
                if (actor instanceof Space) {
                    actor.isTarget = isTarget;
                } else if (isTarget) {
                    actor?.add_style_class_name('drop-target');
                } else {
                    actor?.remove_style_class_name('drop-target');
                }
            };

            mark(this._target, false);
            this._target = target;
            mark(target, true);
        }

        vfunc_get_preferred_width() {
            return [0, Main.layoutManager.primaryMonitor.width];
        }

        vfunc_get_preferred_height() {
            const heights = this._spaces.map(space => space.get_preferred_height(-1)[1]);
            const height = Math.ceil(Math.max(0, ...heights));

            return [height, height];
        }

        vfunc_allocate(box) {
            this.set_allocation(box);

            const [width, height] = box.get_size();
            const isRtl = this.get_text_direction() === Clutter.TextDirection.RTL;
            const place = (actor, x, w) => {
                const child = new Clutter.ActorBox();

                child.set_origin(Math.round(isRtl ? width - x - w : x), 0);
                child.set_size(Math.round(w), height);
                actor.allocate(child);
            };
            const widths = this._spaces.map(space => space.get_preferred_width(-1)[1]);
            const gaps = this._spaces.map(space => SPACING * space.presence);
            const total = [...widths, ...gaps].reduce((sum, part) => sum + part, 0);
            let x = (width - total) / 2;

            this._spaces.forEach((space, i) => {
                place(space, x + gaps[i] / 2, widths[i]);
                x += widths[i] + gaps[i];

                if (space.cameFrom !== undefined) {
                    space.remove_transition('translation-x');
                    space.translation_x += space.cameFrom - space.x;
                    space.ease({
                        translation_x: 0,
                        duration: OPEN_MS,
                        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    });
                    delete space.cameFrom;
                }
            });

            const [, addWidth] = this._add.get_preferred_width(-1);

            place(this._add, width - addWidth, addWidth);
        }
    },
);
