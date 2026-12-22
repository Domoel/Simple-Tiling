///////////////////////////////////////////////////////////////
//     Simple-Tiling – MODERN MENU (GNOME Shell 45+)         //
//                   © 2025 domoel – MIT                     //
///////////////////////////////////////////////////////////////

// ── GLOBAL IMPORTS ────────────────────────────────────────
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences, gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const KEYBINDINGS = [
    ['swap-master-window', 'Swap with master'],
    ['swap-left-window',   'Swap with window to the left'],
    ['swap-right-window',  'Swap with window to the right'],
    ['swap-up-window',     'Swap with window above'],
    ['swap-down-window',   'Swap with window below'],
    ['focus-left',         'Focus window to the left'],
    ['focus-right',        'Focus window to the right'],
    ['focus-up',           'Focus window above'],
    ['focus-down',         'Focus window below'],
    ['toggle-tiling',      'Toggle tiling on/off'],
    ['float-window',       'Float / unfloat focused window'],
    ['toggle-monocle',     'Toggle monocle mode'],
    ['monocle-next',       'Monocle: next window'],
    ['monocle-prev',       'Monocle: previous window'],
];

// Button showing the shortcut stored under `key`; a click lets the user record a new one.
function shortcutButton(settings, key, title) {
    const label = new Gtk.ShortcutLabel({ disabled_text: 'Disabled' });
    const sync = () => {
        label.accelerator = settings.get_strv(key)[0] ?? '';
    };
    sync();
    settings.connect(`changed::${key}`, sync);

    const button = new Gtk.Button({ child: label, css_classes: ['flat'], valign: Gtk.Align.CENTER });
    button.connect('clicked', () => recordShortcut(button, settings, key, title));
    return button;
}

function recordShortcut(parent, settings, key, title) {
    const dialog = new Gtk.Window({
        title,
        modal: true,
        resizable: false,
        transient_for: parent.get_root(),
    });
    dialog.set_child(new Gtk.Label({
        label: 'Press the new shortcut.\nEsc cancels, Backspace disables the shortcut.',
        justify: Gtk.Justification.CENTER,
        margin_top: 24,
        margin_bottom: 24,
        margin_start: 24,
        margin_end: 24,
    }));

    const controller = new Gtk.EventControllerKey();
    controller.connect('key-pressed', (_c, keyval, _keycode, state) => {
        let mods = state & Gtk.accelerator_get_default_mod_mask();
        // Super is often reported together with Hyper or Meta; keep only Super.
        if (mods & Gdk.ModifierType.SUPER_MASK)
            mods &= ~(Gdk.ModifierType.HYPER_MASK | Gdk.ModifierType.META_MASK);
        if (!mods && keyval === Gdk.KEY_Escape) {
            dialog.close();
        } else if (!mods && keyval === Gdk.KEY_BackSpace) {
            settings.set_strv(key, []);
            dialog.close();
        } else if (Gtk.accelerator_valid(keyval, mods) && (mods & ~Gdk.ModifierType.SHIFT_MASK)) {
            // A modifier other than Shift is required, so a global
            // shortcut can never swallow normal typing.
            settings.set_strv(key, [Gtk.accelerator_name(Gdk.keyval_to_lower(keyval), mods)]);
            dialog.close();
        }
        return Gdk.EVENT_STOP;
    });
    dialog.add_controller(controller);
    dialog.present();
}

export default class SimpleTilingPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        window.add(page);

        // ── WINDOW GAPS ────────────────────────────────────────────
        const groupGaps = new Adw.PreferencesGroup({
            title: 'Window Gaps',
            description: 'Adjust spacing between windows and screen edges.'
        });
        page.add(groupGaps);

        const rowInnerGap = new Adw.SpinRow({
            title: 'Inner Gap',
            subtitle: 'Space between tiled windows (pixels)',
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 100, step_increment: 1 }),
        });
        groupGaps.add(rowInnerGap);
        settings.bind('inner-gap', rowInnerGap, 'value', Gio.SettingsBindFlags.DEFAULT);

        const rowOuterH = new Adw.SpinRow({
            title: 'Outer Gap (horizontal)',
            subtitle: 'Left / right screen edges (pixels)',
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 100, step_increment: 1 }),
        });
        groupGaps.add(rowOuterH);
        settings.bind('outer-gap-horizontal', rowOuterH, 'value', Gio.SettingsBindFlags.DEFAULT);

        const rowOuterV = new Adw.SpinRow({
            title: 'Outer Gap (vertical)',
            subtitle: 'Top / bottom screen edges (pixels)',
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 100, step_increment: 1 }),
        });
        groupGaps.add(rowOuterV);
        settings.bind('outer-gap-vertical', rowOuterV, 'value', Gio.SettingsBindFlags.DEFAULT);

        // ── WINDOW BEHAVIOR ────────────────────────────────────────────
        const groupBehavior = new Adw.PreferencesGroup({ title: 'Window Behavior' });
        page.add(groupBehavior);

        const rowMasterRatio = new Adw.SpinRow({
            title: 'Master Window Width',
            subtitle: 'Percentage of the work area (20–80 %)',
            adjustment: new Gtk.Adjustment({ lower: 20, upper: 80, step_increment: 5 }),
        });
        groupBehavior.add(rowMasterRatio);
        settings.bind('master-ratio', rowMasterRatio, 'value', Gio.SettingsBindFlags.DEFAULT);

        const rowNewWindow = new Adw.ComboRow({
            title: 'Open new windows as',
            subtitle: 'Whether a new window starts as Master or Stack',
            model: new Gtk.StringList({
                strings: ['Stack Window (Default)', 'Master Window'],
            }),
        });
        groupBehavior.add(rowNewWindow);

        const currentBehavior = settings.get_string('new-window-behavior');
        rowNewWindow.selected = currentBehavior === 'master' ? 1 : 0;

        rowNewWindow.connect('notify::selected', () => {
            const newVal = rowNewWindow.selected === 1 ? 'master' : 'stack';
            settings.set_string('new-window-behavior', newVal);
        });

        // ── ACTIVE WINDOW BORDER ───────────────────────────────────
        const groupBorder = new Adw.PreferencesGroup({
            title: 'Active Window Border',
            description: 'Highlight the focused tiled or floating window with a colored border.',
        });
        page.add(groupBorder);

        const rowBorderEnabled = new Adw.SwitchRow({ title: 'Show Active Window Border' });
        groupBorder.add(rowBorderEnabled);
        settings.bind('focus-border-enabled', rowBorderEnabled, 'active', Gio.SettingsBindFlags.DEFAULT);

        const rowBorderWidth = new Adw.SpinRow({
            title: 'Border Width',
            subtitle: 'Thickness of the border (pixels)',
            adjustment: new Gtk.Adjustment({ lower: 1, upper: 20, step_increment: 1 }),
        });
        groupBorder.add(rowBorderWidth);
        settings.bind('focus-border-width', rowBorderWidth, 'value', Gio.SettingsBindFlags.DEFAULT);

        const rowBorderRadius = new Adw.SpinRow({
            title: 'Corner Radius',
            subtitle: 'Match the rounded corners of your windows (0 = square)',
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 30, step_increment: 1 }),
        });
        groupBorder.add(rowBorderRadius);
        settings.bind('focus-border-radius', rowBorderRadius, 'value', Gio.SettingsBindFlags.DEFAULT);

        const rowBorderColor = new Adw.ActionRow({ title: 'Border Color' });
        const btnBorderColor = new Gtk.ColorDialogButton({
            dialog: new Gtk.ColorDialog({ with_alpha: true }),
            valign: Gtk.Align.CENTER,
        });
        const borderRgba = new Gdk.RGBA();
        if (borderRgba.parse(settings.get_string('focus-border-color')))
            btnBorderColor.rgba = borderRgba;
        btnBorderColor.connect('notify::rgba', () => {
            settings.set_string('focus-border-color', btnBorderColor.rgba.to_string());
        });
        rowBorderColor.add_suffix(btnBorderColor);
        rowBorderColor.set_activatable_widget(btnBorderColor);
        groupBorder.add(rowBorderColor);

        for (const row of [rowBorderWidth, rowBorderRadius, rowBorderColor])
            settings.bind('focus-border-enabled', row, 'sensitive', Gio.SettingsBindFlags.GET);

        // ── KEYBINDINGS ────────────────────────────────────────────
        const groupKeys = new Adw.PreferencesGroup({
            title: 'Keybindings',
            description: 'Click a shortcut to change it. Esc cancels, Backspace disables the shortcut.',
        });
        page.add(groupKeys);

        for (const [key, title] of KEYBINDINGS) {
            const row = new Adw.ActionRow({ title });
            const button = shortcutButton(settings, key, title);
            row.add_suffix(button);
            row.set_activatable_widget(button);
            groupKeys.add(row);
        }

        // ── EXCEPTIONS ─────────────────────────────────────────────
        const groupExceptions = new Adw.PreferencesGroup({
            title: 'Exceptions',
            description: 'Apps excluded from tiling. To detect an app automatically: click 🔍, then click on the target window. Or type the WM_CLASS (X11) / App ID (Wayland) manually. Values are matched case-insensitively.',
        });
        page.add(groupExceptions);

        const addRow = new Adw.EntryRow({ title: 'Add exception…' });
        const detectBtn = new Gtk.Button({
            icon_name: 'edit-find-symbolic',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat', 'circular'],
            tooltip_text: 'Detect last focused window',
        });
        addRow.add_prefix(detectBtn);
        const addBtn = new Gtk.Button({
            icon_name: 'list-add-symbolic',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat', 'circular'],
        });
        addRow.add_suffix(addBtn);

        const exceptionRows = [];

        const refreshExceptions = () => {
            exceptionRows.forEach(r => groupExceptions.remove(r));
            exceptionRows.length = 0;
            groupExceptions.remove(addRow);

            for (const exc of settings.get_strv('exceptions')) {
                const row = new Adw.ActionRow({ title: exc });
                const btn = new Gtk.Button({
                    icon_name: 'list-remove-symbolic',
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat', 'circular'],
                });
                btn.connect('clicked', () => {
                    settings.set_strv('exceptions',
                        settings.get_strv('exceptions').filter(e => e !== exc));
                });
                row.add_suffix(btn);
                groupExceptions.add(row);
                exceptionRows.push(row);
            }

            groupExceptions.add(addRow);
        };

        refreshExceptions();
        settings.connect('changed::exceptions', refreshExceptions);

        detectBtn.connect('clicked', () => {
            settings.set_boolean('pick-mode', true);
            detectBtn.sensitive = false;
            addRow.title = 'Click on a window…';
        });

        settings.connect('changed::pick-mode', () => {
            if (!settings.get_boolean('pick-mode')) {
                const appId   = settings.get_string('last-focused-app-id');
                const wmClass = settings.get_string('last-focused-wm-class');
                addRow.text  = appId || wmClass;
                addRow.title = 'Add exception…';
                detectBtn.sensitive = true;
            }
        });

        addBtn.connect('clicked', () => {
            const val = addRow.text.trim().toLowerCase();
            if (!val) return;
            const current = settings.get_strv('exceptions');
            if (!current.includes(val))
                settings.set_strv('exceptions', [...current, val]);
            addRow.text = '';
        });
    }
}
