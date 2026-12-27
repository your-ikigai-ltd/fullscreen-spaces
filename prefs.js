// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SHORTCUT = 'toggle-fullscreen';

const ShortcutDialog = GObject.registerClass(
    class FullscreenSpacesShortcutDialog extends Adw.Dialog {
        constructor(onPicked) {
            const toolbarView = new Adw.ToolbarView({
                content: new Adw.StatusPage({
                    icon_name: 'preferences-desktop-keyboard-shortcuts-symbolic',
                    title: 'Press the New Shortcut',
                    description:
                        'It can’t be one that GNOME already uses. Backspace turns it off and Esc cancels.',
                }),
            });

            toolbarView.add_top_bar(new Adw.HeaderBar());
            super({ title: 'Fullscreen Shortcut', content_width: 400, child: toolbarView });
            this._onPicked = onPicked;

            const keys = new Gtk.EventControllerKey({
                propagation_phase: Gtk.PropagationPhase.CAPTURE,
            });

            keys.connect('key-pressed', (_keys, keyval, _keycode, state) =>
                this._onKey(keyval, state),
            );
            this.add_controller(keys);
        }

        _onKey(keyval, state) {
            const mods = state & Gtk.accelerator_get_default_mod_mask();
            const key = Gdk.keyval_to_lower(keyval);

            if (!mods && key === Gdk.KEY_Escape) {
                this.close();
            } else if (!mods && key === Gdk.KEY_BackSpace) {
                this._pick([]);
            } else if (this._isUsable(key, mods)) {
                this._pick([Gtk.accelerator_name(key, mods)]);
            }

            return Gdk.EVENT_STOP;
        }

        // A plain letter would get typed into every app
        _isUsable(key, mods) {
            const isFunctionKey = key >= Gdk.KEY_F1 && key <= Gdk.KEY_F35;

            return (
                Gtk.accelerator_valid(key, mods) &&
                (isFunctionKey || !!(mods & ~Gdk.ModifierType.SHIFT_MASK))
            );
        }

        _pick(accelerators) {
            this._onPicked(accelerators);
            this.close();
        }
    },
);

export default class FullscreenSpacesPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const page = new Adw.PreferencesPage();

        page.add(this._shortcutGroup(window));
        page.add(this._behaviourGroup());
        window.add(page);
    }

    _shortcutGroup(window) {
        const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.wm.keybindings' });
        const label = new Adw.ShortcutLabel({
            disabled_text: 'Not Set',
            valign: Gtk.Align.CENTER,
        });
        const showShortcut = () => (label.accelerator = settings.get_strv(SHORTCUT)[0] ?? '');

        settings.connect(`changed::${SHORTCUT}`, showShortcut);
        showShortcut();

        const row = new Adw.ActionRow({
            title: 'Fullscreen Shortcut',
            subtitle: 'The same one as in GNOME’s keyboard settings',
            activatable: true,
        });

        row.add_suffix(label);
        row.connect('activated', () =>
            new ShortcutDialog(accelerators => settings.set_strv(SHORTCUT, accelerators)).present(
                window,
            ),
        );

        const group = new Adw.PreferencesGroup();

        group.add(row);

        return group;
    }

    _behaviourGroup() {
        const settings = this.getSettings();
        const group = new Adw.PreferencesGroup();
        const add = (key, title, subtitle) => {
            const row = new Adw.SwitchRow({ title, subtitle });

            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        };

        add(
            'keep-desktops',
            'Keep Desktops',
            'Desktops stay until you remove them in the overview. Otherwise GNOME adds and removes them as needed.',
        );
        add(
            'new-windows-fullscreen',
            'New Windows Go Fullscreen',
            'A new window of a fullscreen app gets a space of its own. Otherwise it opens on the desktop.',
        );

        return group;
    }
}
