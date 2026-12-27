# How it works

| File               | What it does                                                                      |
| ------------------ | --------------------------------------------------------------------------------- |
| `extension.js`     | Turns everything on and off                                                       |
| `spaces.js`        | Knows all windows, and opens and closes their spaces                              |
| `fullscreen.js`    | Makes windows fullscreen: the maximize button, the shortcut, and browsers         |
| `fill.js`          | Stretches a browser over the whole screen without telling it that it's fullscreen |
| `splitView.js`     | Who is in a Split View, and what happens when they come and go                    |
| `split.js`         | A single Split View: the two halves and the divider                               |
| `transitions.js`   | Decides when to slide, `slide.js` draws it                                        |
| `motion.js`        | Swiping and switching between workspaces                                          |
| `topBar.js`        | The top bar over fullscreen windows                                               |
| `spacesBar.js`     | The bar in the overview                                                           |
| `desktops.js`      | Keeps, adds and removes desktops                                                  |
| `edgeDrag.js`      | Takes a window along when it's held at the edge of the screen                     |
| `windowButtons.js` | Hides the window buttons in fullscreen                                            |
| `overrides.js`     | Replaces parts of GNOME Shell, see below                                          |

## Things that are different than you'd expect

**The maximize button.** Apps draw their own, so there's no way to know for sure that it was clicked. The extension guesses from
where the pointer is: a window that gets maximized while the pointer is near the corner with the buttons goes fullscreen.

**Browsers.** Chrome hides its toolbar when it's told that it is fullscreen. So the extension only maximizes it, and stretches it
over the whole screen. F11 is handled by the browser itself: in a space it hides the toolbar, and pressing it again brings it back.

**Window buttons.** There's no way to hide the buttons of a single window, so in a space the extension takes them out of GNOME's
`button-layout` setting, which is for all windows, and puts them back when you leave. They stay while a dialog, or a window on
another monitor, is open beside the fullscreen one. If GNOME crashes in between, they come back the next time the extension starts.

**The lock screen.** GNOME restarts the extension whenever one that was turned on earlier gets turned off, and that happens on
every lock. Fullscreen windows are easy to find again after that, but a Split View or a stretched browser isn't. Those are kept in
the `before-restart` setting for a second.

## What it replaces

All of these are private parts of GNOME Shell, so they have to be checked again for each new version of GNOME.

| File            | Replaces                                                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `overrides.js`  | `WindowManager._shouldAnimate`, `_prepareAnimationInfo` and `insertWorkspace`, `WorkspaceTracker._checkWorkspaces`, `LayoutManager._updateActorVisibility`, `Monitor.inFullscreen` |
| `fullscreen.js` | The handler of the `toggle-fullscreen` key, for browsers                                                                                                                           |
| `motion.js`     | `WorkspaceAnimationController._prepareWorkspaceSwitch`, `animateSwitch` and `cancelSwitchAnimation`, how its `SwipeTracker` handles swipes, `WorkspaceSwitcherPopup.display`       |
| `spacesBar.js`  | The `ThumbnailsBox` in the overview                                                                                                                                                |
| `split.js`      | `set_builtin_struts` of the workspace with the Split View                                                                                                                          |

## Trying out a change

    ./pack.sh
    gnome-extensions install --force dist/*.zip

Then log out and in again, GNOME only loads new code at login.

Don't link the extension's folder to your clone. GNOME empties that folder when it installs an update from
extensions.gnome.org, and it would follow the link and delete your clone, `.git` and all.

## Making a release

`./pack.sh` puts a zip in `dist`, with only the files that the extension needs. That's the one to upload to
[extensions.gnome.org](https://extensions.gnome.org/upload/). `media/screenshot.png` is there for the page of the extension.
