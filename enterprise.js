////////////////////////////////////////////////////////////////
//   Simple-Tiling – ENTERPRISE (GNOME Shell 40-41 non-ESM)   //
//                     © 2025 domoel – MIT                    //
////////////////////////////////////////////////////////////////


// ── GLOBAL IMPORTS ───────────────────────────
const { Meta, Shell, Gio, GLib, Clutter, St } = imports.gi;
const Main = imports.ui.main;
const ExtensionUtils = imports.misc.extensionUtils;

// ── CONST ────────────────────────────────────────────
// GNOME's own shortcuts on the keys of the default swap bindings
// (<Super>Left/Right/Up/Down). The half-tiling keys belong to Mutter, the
// maximize keys to the GNOME desktop schema. They are only turned off while
// one of our shortcuts uses the same keys.
const COLLIDING_WM_SHORTCUTS = [
    ['org.gnome.mutter.keybindings',     ['toggle-tiled-left', 'toggle-tiled-right']],
    ['org.gnome.desktop.wm.keybindings', ['maximize', 'unmaximize', 'toggle-maximized']],
];

// "<Ctrl><Super>Left" and "<Super><Primary>left" name the same shortcut.
const MODIFIER_ALIASES = { ctrl: 'control', primary: 'control', mod1: 'alt', mod4: 'super' };

function normalizeAccel(accel) {
    const mods = [];
    const key = accel.replace(/<([^>]+)>/g, (_m, mod) => {
        mod = mod.toLowerCase();
        mods.push(MODIFIER_ALIASES[mod] ?? mod);
        return '';
    });
    return [...new Set(mods)].sort().concat(key.toLowerCase()).join('+');
}

const BORDER_COLOR_RE      = /^(#[0-9a-f]{3,8}|rgba?\([\d.,\s%]+\))$/i;
const DEFAULT_BORDER_COLOR = '#3584e4';

const TILING_DELAY_MS    = 20;   // Change Tiling Window Delay
const CENTERING_DELAY_MS = 5;    // Change Centered Window Delay

const KEYBINDINGS = {
    'swap-master-window': (self) => self._swapWithMaster(),
    'swap-left-window':   (self) => self._swapInDirection('left'),
    'swap-right-window':  (self) => self._swapInDirection('right'),
    'swap-up-window':     (self) => self._swapInDirection('up'),
    'swap-down-window':   (self) => self._swapInDirection('down'),
    'focus-left':         (self) => self._focusInDirection('left'),
    'focus-right':        (self) => self._focusInDirection('right'),
    'focus-up':           (self) => self._focusInDirection('up'),
    'focus-down':         (self) => self._focusInDirection('down'),
    'toggle-tiling':      (self) => self.tiler._toggleTiling(),
    'float-window':       (self) => self.tiler._floatFocused(),
    'toggle-monocle':     (self) => self.tiler._toggleMonocle(),
    'monocle-next':       (self) => self.tiler._monocleNext(),
    'monocle-prev':       (self) => self.tiler._monoclePrev(),
};

// ── HELPER FUNCTION ────────────────────────────────────────
function getPointerXY() {
    if (global.get_pointer) {
        const [x, y] = global.get_pointer();
        return [x, y];
    }
    const ev = Clutter.get_current_event();
    if (ev) {
        const coords = ev.get_coords();
        if (Array.isArray(coords)) return coords;
    }
    const device = Clutter.get_default_backend().get_default_seat().get_pointer();
    return device ? device.get_position() : [0, 0];
}

// ── INTERACTIONHANDLER ───────────────────────────────────
class InteractionHandler {
    constructor(tiler) {
        this.tiler              = tiler;
        this._settings          = this.tiler.settings;
        this._wmKeys            = [];
        this._grabOpIds         = [];
        this._settingsChangedId = null;
    }

    enable() {
        this._loadWmShortcutKeys();
        this._syncWmShortcuts();
        this._bindAllShortcuts();
        this._settingsChangedId =
            this._settings.connect('changed', (_s, key) => {
                if (key in KEYBINDINGS) this._onSettingsChanged();
            });

        this._grabOpIds.push(
            global.display.connect('grab-op-begin',
                (_, win) => { if (this.tiler.windows.includes(win))
                                  this.tiler.grabbedWindow = win; })
        );
        this._grabOpIds.push(
            global.display.connect('grab-op-end', () => this._onGrabEnd())
        );
    }

    disable() {
        this._restoreWmShortcuts();
        this._unbindAllShortcuts();

        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = null;
        }
        this._grabOpIds.forEach(id => global.display.disconnect(id));
        this._grabOpIds = [];
        this._settings  = null;
    }

    _bind(key, handler) {
        Main.wm.addKeybinding(
            key,
            this._settings,
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL,
            (..._args) => handler(this)
        );
    }

    _bindAllShortcuts()   { for (const [k, h] of Object.entries(KEYBINDINGS)) this._bind(k, h); }
    _unbindAllShortcuts() { for (const k in KEYBINDINGS) Main.wm.removeKeybinding(k); }

    _onSettingsChanged() {
        this._syncWmShortcuts();
        this._unbindAllShortcuts();
        this._bindAllShortcuts();
    }

    // Finds the GNOME shortcuts that may collide with ours. Creating
    // Gio.Settings for a missing schema aborts the whole shell, so look
    // the schema up first.
    _loadWmShortcutKeys() {
        const source = Gio.SettingsSchemaSource.get_default();
        this._wmKeys = [];
        for (const [schemaId, keys] of COLLIDING_WM_SHORTCUTS) {
            const schema = source.lookup(schemaId, true);
            if (!schema) continue;
            const settings = new Gio.Settings({ settings_schema: schema });
            for (const key of keys.filter(k => schema.has_key(k)))
                this._wmKeys.push({ settings, key, id: `${schemaId}/${key}` });
        }
    }

    // Turns off the GNOME shortcuts that use the same keys as one of ours and
    // gives back those that no longer do. The originals live in our own
    // settings: GNOME Shell does not call disable() on logout, so they have
    // to outlive the session. An empty backup means "restore the default".
    _syncWmShortcuts() {
        // Up to 8.3, toggle-maximized (<Alt>F10) was always turned off and the
        // original was lost when a session ended without disable(). Reset it
        // once, on the first run of a version that keeps a backup.
        if (this._settings.get_user_value('wm-shortcut-backup') === null) {
            for (const { settings, key } of this._wmKeys) {
                if (key === 'toggle-maximized' && settings.get_user_value(key) &&
                    !settings.get_strv(key).length)
                    settings.reset(key);
            }
        }

        const ours = new Set(Object.keys(KEYBINDINGS)
            .flatMap(k => this._settings.get_strv(k))
            .map(normalizeAccel));
        const collides = accels => accels.some(a => ours.has(normalizeAccel(a)));
        const backup = this._settings.get_value('wm-shortcut-backup').deepUnpack();

        for (const { settings, key, id } of this._wmKeys) {
            const current = settings.get_strv(key);
            // Changed by the user while it was turned off: their value wins.
            if (id in backup && current.length)
                delete backup[id];

            if (id in backup) {
                const original = backup[id].length
                    ? backup[id] : settings.get_default_value(key).deepUnpack();
                if (!collides(original)) {
                    this._restoreWmKey(settings, key, backup[id]);
                    delete backup[id];
                }
            } else if (collides(current)) {
                backup[id] = settings.get_user_value(key) ? current : [];
                settings.set_strv(key, []);
            }
        }
        this._settings.set_value('wm-shortcut-backup', new GLib.Variant('a{sas}', backup));
    }

    _restoreWmShortcuts() {
        const backup = this._settings.get_value('wm-shortcut-backup').deepUnpack();
        for (const { settings, key, id } of this._wmKeys) {
            if (!(id in backup)) continue;
            // Keep shortcuts the user changed while the extension was active.
            if (!settings.get_strv(key).length)
                this._restoreWmKey(settings, key, backup[id]);
            delete backup[id];
        }
        this._settings.set_value('wm-shortcut-backup', new GLib.Variant('a{sas}', backup));
        this._wmKeys = [];
    }

    _restoreWmKey(settings, key, saved) {
        if (saved.length) settings.set_strv(key, saved);
        else settings.reset(key);
    }

    _focusInDirection(direction) {
        const src = global.display.get_focus_window();
        if (!src || !this.tiler.windows.includes(src)) return;
        const tgt = this._findTargetInDirection(src, direction);
        if (tgt) tgt.activate(global.get_current_time());
    }

    _swapWithMaster() {
        const w = this.tiler.windows;
        if (w.length < 2) return;
        const foc = global.display.get_focus_window();
        if (!foc || !w.includes(foc)) return;
        const idx = w.indexOf(foc);
        if (idx > 0) [w[0], w[idx]] = [w[idx], w[0]];
        else         [w[0], w[1]]   = [w[1], w[0]];
        this.tiler.tileNow();
        w[0]?.activate(global.get_current_time());
    }

    _swapInDirection(direction) {
        const src = global.display.get_focus_window();
        if (!src || !this.tiler.windows.includes(src)) return;
        let tgt = null;
        const idx = this.tiler.windows.indexOf(src);
        if (idx === 0 && direction === 'right' && this.tiler.windows.length > 1)
            tgt = this.tiler.windows[1];
        else
            tgt = this._findTargetInDirection(src, direction);
        if (!tgt) return;
        const tidx = this.tiler.windows.indexOf(tgt);
        [this.tiler.windows[idx], this.tiler.windows[tidx]] =
            [this.tiler.windows[tidx], this.tiler.windows[idx]];
        this.tiler.tileNow();
        src.activate(global.get_current_time());
    }

    _findTargetInDirection(src, dir) {
        const sRect = src.get_frame_rect(), cand = [];
        for (const win of this.tiler.windows) {
            if (win === src) continue;
            const r = win.get_frame_rect();
            if (dir === 'left'  && r.x < sRect.x) cand.push(win);
            if (dir === 'right' && r.x > sRect.x) cand.push(win);
            if (dir === 'up'    && r.y < sRect.y) cand.push(win);
            if (dir === 'down'  && r.y > sRect.y) cand.push(win);
        }
        if (!cand.length) return null;
        let best = null, min = Infinity;
        for (const w of cand) {
            const r = w.get_frame_rect();
            const dev = (dir === 'left' || dir === 'right')
                ? Math.abs(sRect.y - r.y) : Math.abs(sRect.x - r.x);
            if (dev < min) { min = dev; best = w; }
        }
        return best;
    }

    _onGrabEnd() {
        const grabbed = this.tiler.grabbedWindow;
        if (!grabbed) return;
        const tgt = this._findTargetUnderPointer(grabbed);
        if (tgt) {
            const a = this.tiler.windows.indexOf(grabbed);
            const b = this.tiler.windows.indexOf(tgt);
            [this.tiler.windows[a], this.tiler.windows[b]] =
                [this.tiler.windows[b], this.tiler.windows[a]];
        }
        this.tiler.queueTile();
        this.tiler.grabbedWindow = null;
    }

    _findTargetUnderPointer(exclude) {
        const [x, y] = getPointerXY();
        const wins = global.get_window_actors()
            .map(a => a.meta_window)
            .filter(w => w && w !== exclude && this.tiler.windows.includes(w) && (() => {
                const f = w.get_frame_rect();
                return x >= f.x && x < f.x + f.width && y >= f.y && y < f.y + f.height;
            })());
        if (wins.length) return wins[wins.length - 1];

        let best = null, max = 0;
        const sRect = exclude.get_frame_rect();
        for (const w of this.tiler.windows) {
            if (w === exclude) continue;
            const r = w.get_frame_rect();
            const ovX = Math.max(0, Math.min(sRect.x + sRect.width, r.x + r.width) - Math.max(sRect.x, r.x));
            const ovY = Math.max(0, Math.min(sRect.y + sRect.height, r.y + r.height) - Math.max(sRect.y, r.y));
            const area = ovX * ovY;
            if (area > max) { max = area; best = w; }
        }
        return best;
    }
}

// ── FOCUS BORDER ─────────────────────────────────────────
// Draws a colored frame around the focused tiled or floating window.
// The frame is a plain St widget in the window group, kept directly
// above the focused window's actor and sized to its frame rect.
class FocusBorder {
    constructor(tiler, settings) {
        this._tiler      = tiler;
        this._settings   = settings;
        this._border     = null;
        this._window     = null;
        this._windowIds  = [];
        this._signals    = [];
        this._showBorder = false;
        this._width      = 0;
    }

    enable() {
        this._border = new St.Widget({ reactive: false, visible: false });
        global.window_group.add_child(this._border);
        this._loadSettings();

        this._connect(this._settings, 'changed', (_s, key) => {
            if (!key.startsWith('focus-border-')) return;
            this._loadSettings();
            this.update();
        });
        this._connect(global.display, 'notify::focus-window', () => this._trackFocusWindow());
        this._connect(global.display, 'restacked', () => this.update());
        this._connect(global.workspace_manager, 'active-workspace-changed', () => this.update());
        this._connect(Main.overview, 'showing', () => this.update());
        this._connect(Main.overview, 'hidden',  () => this.update());
        this._trackFocusWindow();
    }

    disable() {
        this._untrackWindow();
        this._signals.forEach(([obj, id]) => obj.disconnect(id));
        this._signals  = [];
        this._border.destroy();
        this._border   = null;
        this._settings = null;
    }

    _connect(obj, signal, callback) {
        this._signals.push([obj, obj.connect(signal, callback)]);
    }

    _loadSettings() {
        this._showBorder = this._settings.get_boolean('focus-border-enabled');
        this._width      = this._settings.get_int('focus-border-width');
        const radius     = this._settings.get_int('focus-border-radius');
        let color        = this._settings.get_string('focus-border-color').trim();
        if (!BORDER_COLOR_RE.test(color)) color = DEFAULT_BORDER_COLOR;
        // The border sits outside the window frame, so its outer radius is
        // the window's corner radius plus the border width.
        const outerRadius = radius > 0 ? radius + this._width : 0;
        this._border.set_style(
            `border: ${this._width}px solid ${color}; border-radius: ${outerRadius}px;`);
    }

    _trackFocusWindow() {
        const win = global.display.get_focus_window();
        if (win !== this._window) {
            this._untrackWindow();
            if (win) {
                this._window    = win;
                this._windowIds = [
                    win.connect('position-changed',   () => this.update()),
                    win.connect('size-changed',       () => this.update()),
                    win.connect('notify::minimized',  () => this.update()),
                    win.connect('notify::fullscreen', () => this.update()),
                    win.connect('unmanaged',          () => { this._untrackWindow(); this.update(); }),
                ];
            }
        }
        this.update();
    }

    _untrackWindow() {
        if (this._window)
            this._windowIds.forEach(id => this._window.disconnect(id));
        this._windowIds = [];
        this._window    = null;
    }

    update() {
        if (!this._showBorder) {
            this._border.hide();
            return;
        }
        const win   = this._window;
        const actor = win ? win.get_compositor_private() : null;
        if (!actor || actor.get_parent() !== global.window_group ||
            Main.overview.visible ||
            !this._tiler.isManagedWindow(win) ||
            !win.located_on_workspace(global.workspace_manager.get_active_workspace()) ||
            win.minimized || win.is_fullscreen() ||
            win.get_maximized() === Meta.MaximizeFlags.BOTH) {
            this._border.hide();
            return;
        }
        // St scales CSS pixels by the UI scale; the frame rect is in stage pixels.
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const w     = this._width * scale;
        const rect  = win.get_frame_rect();
        this._border.set_position(rect.x - w, rect.y - w);
        this._border.set_size(rect.width + 2 * w, rect.height + 2 * w);
        global.window_group.set_child_above_sibling(this._border, actor);
        this._border.show();
    }
}

// ── TILER ────────────────────────────────────────────────
class Tiler {
    constructor() {
        this.settings            = ExtensionUtils.getSettings();

        this.windows              = [];
        this.grabbedWindow        = null;
        this._windowSignalIds     = new Map();
        this._wsChangedId         = null;
        this._focusChangedId      = null;
        this._settingsChangedId   = null;
        this._wsAddedId           = null;
        this._wsRemovedId         = null;
        this._currentWorkspace    = null;
        this._tileInProgress      = false;

        this._innerGap           = this.settings.get_int('inner-gap');
        this._outerGapVertical   = this.settings.get_int('outer-gap-vertical');
        this._outerGapHorizontal = this.settings.get_int('outer-gap-horizontal');
        this._masterRatio        = this.settings.get_int('master-ratio');

        this._tilingDelay        = TILING_DELAY_MS;
        this._centeringDelay     = CENTERING_DELAY_MS;

        this._exceptions         = [];
        this._floatedWindows     = new Set();
        this._tilingEnabled      = true;
        this._monocleEnabled     = false;
        this._interactionHandler = new InteractionHandler(this);
        this._focusBorder        = new FocusBorder(this, this.settings);

        this._tileTimeoutId      = null;
        this._centerTimeoutIds   = [];
    }

    enable() {
        this._loadExceptions();
        this._workspaceManager = global.workspace_manager;

        this._wsChangedId = this._workspaceManager.connect(
            'active-workspace-changed', () => this._onActiveWorkspaceChanged()
        );
        this._connectToWorkspace();
        this._interactionHandler.enable();
        this._focusBorder.enable();
        this._focusChangedId   = global.display.connect(
            'notify::focus-window', () => this._onFocusChanged()
        );
        this._settingsChangedId = this.settings.connect(
            'changed', (_s, key) => this._onSettingsChanged(key)
        );
    }

    disable() {
        if (this._tileTimeoutId) {
            GLib.source_remove(this._tileTimeoutId);
            this._tileTimeoutId = null;
        }
        this._centerTimeoutIds.forEach(id => GLib.source_remove(id));
        this._centerTimeoutIds = [];

        this._focusBorder.disable();
        this._interactionHandler.disable();
        this._disconnectFromWorkspace();
        if (this._wsChangedId) {
            this._workspaceManager.disconnect(this._wsChangedId);
            this._wsChangedId = null;
        }
        if (this._focusChangedId) {
            global.display.disconnect(this._focusChangedId);
            this._focusChangedId = null;
        }
        if (this._settingsChangedId) {
            this.settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = null;
        }
        this.windows  = [];
        this.settings = null;
    }

    _onSettingsChanged(key) {
        // Keys owned by FocusBorder and InteractionHandler.
        if (key.startsWith('focus-border-') || key === 'wm-shortcut-backup') return;
        this._innerGap           = this.settings.get_int('inner-gap');
        this._outerGapVertical   = this.settings.get_int('outer-gap-vertical');
        this._outerGapHorizontal = this.settings.get_int('outer-gap-horizontal');
        this._masterRatio        = this.settings.get_int('master-ratio');
        this._exceptions         = this.settings.get_strv('exceptions').map(e => e.toLowerCase());
        if (key === 'exceptions')
            this._reEvaluateExceptions();
        else
            this.queueTile();
    }

    _reEvaluateExceptions() {
        const workspace = this._workspaceManager.get_active_workspace();
        this.windows.slice().forEach(win => {
            if (this._isException(win)) {
                this._onWindowRemoved(null, win);
                this._centerWindow(win);
            }
        });
        workspace.list_windows().forEach(win => {
            if (!this.windows.includes(win) && this._isTileable(win))
                this._onWindowAdded(workspace, win);
        });
        this.queueTile();
    }

    _onFocusChanged() {
        if (!this.settings.get_boolean('pick-mode')) return;
        const win = global.display.get_focus_window();
        if (!win || win.get_window_type() !== Meta.WindowType.NORMAL) return;
        const appId = (win.get_gtk_application_id() || '').toLowerCase();
        if (appId === 'org.gnome.shell.extensions') return;
        this.settings.set_string('last-focused-wm-class',
            (win.get_wm_class() || '').toLowerCase());
        this.settings.set_string('last-focused-app-id', appId);
        this.settings.set_boolean('pick-mode', false);
    }

    _loadExceptions() {
        this._exceptions = this.settings.get_strv('exceptions')
            .map(e => e.toLowerCase());
    }

    _isException(win) {
        if (!win) return false;
        const wmClass = (win.get_wm_class() || '').toLowerCase();
        const appId   = (win.get_gtk_application_id() || '').toLowerCase();
        return this._exceptions.includes(wmClass) || this._exceptions.includes(appId);
    }

    _isTileable(win) {
        return (
            win &&
            !win.minimized &&
            !win.skip_taskbar &&
            !this._isException(win) &&
            !this._floatedWindows.has(win) &&
            win.get_window_type() === Meta.WindowType.NORMAL
        );
    }

    // Tiled or user-floated: the windows that get the active window border.
    isManagedWindow(win) {
        return this.windows.includes(win) || this._floatedWindows.has(win);
    }

    _centerWindow(win) {
        const timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._centeringDelay, () => {
            const index = this._centerTimeoutIds.indexOf(timeoutId);
            if (index > -1) this._centerTimeoutIds.splice(index, 1);

            if (!win || !win.get_display()) return GLib.SOURCE_REMOVE;
            if (win.get_maximized()) win.unmaximize(Meta.MaximizeFlags.BOTH);

            const monitorIndex = win.get_monitor();
            const workspace    = this._workspaceManager.get_active_workspace();
            const workArea     = workspace.get_work_area_for_monitor(monitorIndex);
            const frame        = win.get_frame_rect();

            win.move_frame(
                true,
                workArea.x + Math.floor((workArea.width  - frame.width)  / 2),
                workArea.y + Math.floor((workArea.height - frame.height) / 2)
            );

            if (win.get_display()) win.make_above();
            return GLib.SOURCE_REMOVE;
        });
        this._centerTimeoutIds.push(timeoutId);
    }

    _onWindowMinimizedStateChanged() {
        this.queueTile();
    }

    _onWindowAdded(workspace, win) {
        if (!this._tilingEnabled) return;
        if (this.windows.includes(win)) return;
        if (this._isException(win)) {
            this._centerWindow(win);
            return;
        }
        if (this._isTileable(win)) {
            if (this.settings.get_string('new-window-behavior') === 'master')
                this.windows.unshift(win);
            else
                this.windows.push(win);

            this._windowSignalIds.set(win, [
                win.connect('unmanaged',         () => this._onWindowRemoved(null, win)),
                win.connect('size-changed',      () => { if (!this.grabbedWindow) this.queueTile(); }),
                win.connect('notify::minimized', () => this._onWindowMinimizedStateChanged()),
            ]);
            this.queueTile();
        }
    }

    _onWindowRemoved(workspace, win) {
        this._floatedWindows.delete(win);
        const index = this.windows.indexOf(win);
        if (index > -1) this.windows.splice(index, 1);
        const ids = this._windowSignalIds.get(win);
        if (ids) {
            ids.forEach(id => win.disconnect(id));
            this._windowSignalIds.delete(win);
        }
        this.queueTile();
    }

    _onActiveWorkspaceChanged() {
        this._disconnectFromWorkspace();
        this._connectToWorkspace();
    }

    _connectToWorkspace() {
        const workspace = this._workspaceManager.get_active_workspace();
        this._currentWorkspace = workspace;
        workspace.list_windows().forEach(win => this._onWindowAdded(workspace, win));
        this._wsAddedId   = workspace.connect('window-added',
            (ws, win) => this._onWindowAdded(ws, win));
        this._wsRemovedId = workspace.connect('window-removed',
            (ws, win) => this._onWindowRemoved(ws, win));
        this.queueTile();
    }

    _disconnectFromWorkspace() {
        this._floatedWindows.clear();
        for (const win of this.windows) {
            const ids = this._windowSignalIds.get(win);
            if (ids) {
                ids.forEach(id => win.disconnect(id));
                this._windowSignalIds.delete(win);
            }
        }
        this.windows = [];
        if (this._currentWorkspace) {
            if (this._wsAddedId)   { this._currentWorkspace.disconnect(this._wsAddedId);   this._wsAddedId   = null; }
            if (this._wsRemovedId) { this._currentWorkspace.disconnect(this._wsRemovedId); this._wsRemovedId = null; }
            this._currentWorkspace = null;
        }
    }

    queueTile() {
        if (!this._tilingEnabled || this._tileInProgress || this._tileTimeoutId) return;
        this._tileInProgress = true;
        this._tileTimeoutId  = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._tilingDelay, () => {
            this._tileWindows();
            this._focusBorder.update();
            this._tileInProgress = false;
            this._tileTimeoutId  = null;
            return GLib.SOURCE_REMOVE;
        });
    }

    tileNow() {
        if (!this._tileInProgress) {
            this._tileWindows();
            this._focusBorder.update();
        }
    }

    _splitLayout(windows, area) {
        if (windows.length === 0) return;
        if (windows.length === 1) {
            windows[0].move_resize_frame(true, area.x, area.y, area.width, area.height);
            return;
        }
        const gap = Math.floor(this._innerGap / 2);
        const primaryWindows   = [windows[0]];
        const secondaryWindows = windows.slice(1);
        let primaryArea, secondaryArea;
        if (area.width > area.height) {
            const w = Math.floor(area.width / 2) - gap;
            primaryArea   = { x: area.x, y: area.y, width: w, height: area.height };
            secondaryArea = { x: area.x + w + this._innerGap, y: area.y,
                              width: area.width - w - this._innerGap, height: area.height };
        } else {
            const h = Math.floor(area.height / 2) - gap;
            primaryArea   = { x: area.x, y: area.y, width: area.width, height: h };
            secondaryArea = { x: area.x, y: area.y + h + this._innerGap,
                              width: area.width, height: area.height - h - this._innerGap };
        }
        this._splitLayout(primaryWindows, primaryArea);
        this._splitLayout(secondaryWindows, secondaryArea);
    }

    _tileWindows() {
        const windowsToTile = this.windows.filter(win => !win.minimized);
        if (windowsToTile.length === 0) return;

        const workspace = this._workspaceManager.get_active_workspace();

        // Group windows by monitor, preserving global ordering within each group.
        const byMonitor = new Map();
        for (const win of windowsToTile) {
            const idx = win.get_monitor();
            if (!byMonitor.has(idx)) byMonitor.set(idx, []);
            byMonitor.get(idx).push(win);
        }

        for (const [monitorIdx, wins] of byMonitor) {
            const workArea  = workspace.get_work_area_for_monitor(monitorIdx);
            const innerArea = {
                x:      workArea.x + this._outerGapHorizontal,
                y:      workArea.y + this._outerGapVertical,
                width:  workArea.width  - 2 * this._outerGapHorizontal,
                height: workArea.height - 2 * this._outerGapVertical,
            };

            wins.forEach(win => {
                if (win.get_maximized()) win.unmaximize(Meta.MaximizeFlags.BOTH);
            });

            if (this._monocleEnabled) {
                wins.forEach(win =>
                    win.move_resize_frame(true, innerArea.x, innerArea.y,
                                         innerArea.width, innerArea.height));
                continue;
            }

            if (wins.length === 1) {
                wins[0].move_resize_frame(true, innerArea.x, innerArea.y,
                                          innerArea.width, innerArea.height);
                continue;
            }

            const gap         = Math.floor(this._innerGap / 2);
            const masterWidth = Math.floor(innerArea.width * this._masterRatio / 100) - gap;
            wins[0].move_resize_frame(true, innerArea.x, innerArea.y, masterWidth, innerArea.height);
            const stackArea = {
                x:      innerArea.x + masterWidth + this._innerGap,
                y:      innerArea.y,
                width:  innerArea.width  - masterWidth - this._innerGap,
                height: innerArea.height,
            };
            this._splitLayout(wins.slice(1), stackArea);
        }
    }

    _toggleTiling() {
        this._tilingEnabled = !this._tilingEnabled;
        if (this._tilingEnabled) {
            const workspace = this._workspaceManager.get_active_workspace();
            workspace.list_windows().forEach(win => this._onWindowAdded(workspace, win));
        } else {
            this._monocleEnabled = false;
            for (const win of this.windows) {
                const ids = this._windowSignalIds.get(win);
                if (ids) {
                    ids.forEach(id => win.disconnect(id));
                    this._windowSignalIds.delete(win);
                }
            }
            this.windows = [];
            this._floatedWindows.clear();
            this._focusBorder.update();
        }
    }

    _floatFocused() {
        const win = global.display.get_focus_window();
        if (!win) return;
        if (this._floatedWindows.has(win)) {
            this._floatedWindows.delete(win);
            if (this._isTileable(win)) {
                const ws = this._workspaceManager.get_active_workspace();
                this._onWindowAdded(ws, win);
            }
        } else if (this.windows.includes(win)) {
            this.windows.splice(this.windows.indexOf(win), 1);
            this._floatedWindows.add(win);
            const ids = this._windowSignalIds.get(win);
            if (ids) {
                ids.forEach(id => win.disconnect(id));
                this._windowSignalIds.delete(win);
            }
            this.queueTile();
        }
    }

    _toggleMonocle() {
        if (!this._tilingEnabled) return;
        this._monocleEnabled = !this._monocleEnabled;
        this.tileNow();
    }

    _monocleNext() {
        if (!this._tilingEnabled || !this._monocleEnabled) return;
        const focused    = global.display.get_focus_window();
        const monitorIdx = focused ? focused.get_monitor() : -1;
        const wins       = this.windows.filter(w => !w.minimized &&
            (monitorIdx < 0 || w.get_monitor() === monitorIdx));
        if (wins.length < 2) return;
        wins[(wins.indexOf(focused) + 1) % wins.length].activate(global.get_current_time());
    }

    _monoclePrev() {
        if (!this._tilingEnabled || !this._monocleEnabled) return;
        const focused    = global.display.get_focus_window();
        const monitorIdx = focused ? focused.get_monitor() : -1;
        const wins       = this.windows.filter(w => !w.minimized &&
            (monitorIdx < 0 || w.get_monitor() === monitorIdx));
        if (wins.length < 2) return;
        const idx = wins.indexOf(focused);
        wins[(idx - 1 + wins.length) % wins.length].activate(global.get_current_time());
    }
}

// ── EXTENSION WRAPPER ──────────────────────────
let tiler;

function enable() {
    tiler = new Tiler();
    tiler.enable();
}

function disable() {
    if (tiler) {
        tiler.disable();
        tiler = null;
    }
}
