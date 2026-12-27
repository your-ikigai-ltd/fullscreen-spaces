# How it works

| File                               | What it does                                                                      |
| ---------------------------------- | --------------------------------------------------------------------------------- |
| `extension.js`                     | Turns everything on and off                                                       |
| `prefs.js`                         | The settings window                                                               |
| `modules/core/spaces.js`           | Knows all windows, and opens and closes their spaces                              |
| `modules/core/workspaces.js`       | Small helpers for workspaces                                                      |
| `modules/core/desktops.js`         | Keeps, adds and removes desktops                                                  |
| `modules/core/overrides.js`        | Replaces parts of GNOME Shell, see below                                          |
| `modules/windows/fullscreen.js`    | Makes windows fullscreen: the maximize button, the shortcut, and browsers         |
| `modules/windows/fill.js`          | Stretches a browser over the whole screen without telling it that it's fullscreen |
| `modules/windows/windowButtons.js` | Hides the window buttons in fullscreen                                            |
| `modules/windows/edgeDrag.js`      | Takes a window along when it's held at the edge of the screen                     |
| `modules/splitView/splitView.js`   | Who is in a Split View, and what happens when they come and go                    |
| `modules/splitView/split.js`       | A single Split View: the two halves and the divider                               |
| `modules/motion/motion.js`         | Swiping and switching between workspaces                                          |
| `modules/motion/transitions.js`    | Decides when to slide                                                             |
| `modules/motion/slide.js`          | Draws the slide in and out of fullscreen                                          |
| `modules/ui/topBar.js`             | The top bar over fullscreen windows                                               |
| `modules/ui/spacesBar.js`          | The bar in the overview                                                           |

## The weird bits

**The maximize button.** Apps draw their own, so I can't actually tell when you click it. It's a guess really - if a window gets
maximized while your pointer is near the corner with the buttons, it goes fullscreen instead.

**Browsers.** Chrome hides its toolbar as soon as it knows it's fullscreen. So I don't tell it, I just maximize it and stretch it over
the whole screen. F11 still goes to the browser, so in a space that hides the toolbar and pressing it again brings it back.

**Window buttons.** You can't hide the buttons of just one window, so in a space I take them out of GNOME's `button-layout` setting
and put them back when you leave. That setting is for every window though, so they stay if there's a dialog open, or a window on
another monitor. If GNOME crashes while they're hidden, they come back the next time the extension starts.

**The lock screen.** GNOME restarts the extension if one that was turned on before it gets turned off, and that happens every time
you lock the screen. Fullscreen windows are easy to find again after that, but a Split View or a stretched browser isn't, so those
get saved in the `before-restart` setting and only count for a second.

## What it replaces

These are all private parts of GNOME Shell, so any new version of GNOME could break them. Check them again before adding one to
`shell-version`.

| File            | Replaces                                                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `overrides.js`  | `WindowManager._shouldAnimate`, `_prepareAnimationInfo` and `insertWorkspace`, `WorkspaceTracker._checkWorkspaces`, `LayoutManager._updateActorVisibility`, `Monitor.inFullscreen` |
| `fullscreen.js` | The handler of the `toggle-fullscreen` key, for browsers                                                                                                                           |
| `motion.js`     | `WorkspaceAnimationController._prepareWorkspaceSwitch`, `animateSwitch` and `cancelSwitchAnimation`, how its `SwipeTracker` handles swipes, `WorkspaceSwitcherPopup.display`       |
| `spacesBar.js`  | The `ThumbnailsBox` in the overview                                                                                                                                                |
| `split.js`      | `set_builtin_struts` of the workspace with the Split View                                                                                                                          |

## Trying out a change

GNOME doesn't know what `@modules/` is, that's just to keep the imports tidy. `pack.sh` turns them into normal paths, so always
install it from the zip.

    ./pack.sh
    gnome-extensions install --force dist/*.zip

Then log out and back in, cause GNOME only loads new code when you log in.

Whatever you do, don't symlink the extension's folder to your clone. GNOME empties that folder when it installs an update from
extensions.gnome.org, and it'll follow the link and delete your clone, `.git` and all.

## Making a release

Run `./pack.sh` and you'll get a zip in `dist` with only the files it needs, that's the one to upload to
[extensions.gnome.org](https://extensions.gnome.org/upload/). `media/screenshot.png` is for the extension's page on there.
