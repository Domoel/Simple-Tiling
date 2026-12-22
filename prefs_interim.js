///////////////////////////////////////////////////////////////
//    Simple-Tiling – INTERIM MENU (GNOME Shell 42-44)       //
//                   © 2025 domoel – MIT                     //
///////////////////////////////////////////////////////////////

'use strict';

// ── GLOBAL IMPORTS ────────────────────────────────────────
// GNOME 42–44 ship libadwaita 1.1–1.3: Adw.SpinRow and Adw.SwitchRow (1.4)
// and Adw.EntryRow (1.2) are not available, so those rows use plain widgets.
const { Adw, Gdk, Gio, Gtk } = imports.gi;
const ExtensionUtils = imports.misc.extensionUtils;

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

function init() {}

function fillPreferencesWindow(window) {
    const settings = ExtensionUtils.getSettings();
    const page = new Adw.PreferencesPage();
    window.add(page);

    // ── WINDOW GAPS ────────────────────────────────────────────
    const groupGaps = new Adw.PreferencesGroup({
        title: 'Window Gaps',
        description: 'Adjust spacing between windows and screen edges.',
    });
    page.add(groupGaps);
    groupGaps.add(spinRow(settings, 'inner-gap', 'Inner Gap',
        'Space between tiled windows (pixels)', 0, 100));
    groupGaps.add(spinRow(settings, 'outer-gap-horizontal', 'Outer Gap (horizontal)',
        'Left / right screen edges (pixels)', 0, 100));
    groupGaps.add(spinRow(settings, 'outer-gap-vertical', 'Outer Gap (vertical)',
        'Top / bottom screen edges (pixels)', 0, 100));

    // ── WINDOW BEHAVIOR ────────────────────────────────────────
    const groupBehavior = new Adw.PreferencesGroup({ title: 'Window Behavior' });
    page.add(groupBehavior);
    groupBehavior.add(spinRow(settings, 'master-ratio', 'Master Window Width',
        'Percentage of the work area (20–80 %)', 20, 80, 5));

    const rowNewWindow = new Adw.ComboRow({
        title: 'Open new windows as',
        subtitle: 'Whether a new window starts as Master or Stack',
        model: new Gtk.StringList({
            strings: ['Stack Window (Default)', 'Master Window'],
        }),
    });
    groupBehavior.add(rowNewWindow);
    rowNewWindow.selected = settings.get_string('new-window-behavior') === 'master' ? 1 : 0;
    rowNewWindow.connect('notify::selected', () => {
        settings.set_string('new-window-behavior', rowNewWindow.selected === 1 ? 'master' : 'stack');
    });

    // ── ACTIVE WINDOW BORDER ───────────────────────────────────
    const groupBorder = new Adw.PreferencesGroup({
        title: 'Active Window Border',
        description: 'Highlight the focused tiled or floating window with a colored border.',
    });
    page.add(groupBorder);

    const rowBorderEnabled = new Adw.ActionRow({ title: 'Show Active Window Border' });
    const swBorderEnabled = new Gtk.Switch({ valign: Gtk.Align.CENTER });
    rowBorderEnabled.add_suffix(swBorderEnabled);
    rowBorderEnabled.set_activatable_widget(swBorderEnabled);
    groupBorder.add(rowBorderEnabled);
    settings.bind('focus-border-enabled', swBorderEnabled, 'active', Gio.SettingsBindFlags.DEFAULT);

    const rowBorderColor = new Adw.ActionRow({ title: 'Border Color' });
    const btnBorderColor = colorButton(settings, 'focus-border-color');
    rowBorderColor.add_suffix(btnBorderColor);
    rowBorderColor.set_activatable_widget(btnBorderColor);

    const borderRows = [
        spinRow(settings, 'focus-border-width', 'Border Width',
            'Thickness of the border (pixels)', 1, 20),
        spinRow(settings, 'focus-border-radius', 'Corner Radius',
            'Match the rounded corners of your windows (0 = square)', 0, 30),
        rowBorderColor,
    ];
    for (const row of borderRows) {
        groupBorder.add(row);
        settings.bind('focus-border-enabled', row, 'sensitive', Gio.SettingsBindFlags.GET);
    }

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

    const detectBtn = new Gtk.Button({
        icon_name: 'edit-find-symbolic',
        valign: Gtk.Align.CENTER,
        css_classes: ['flat', 'circular'],
        tooltip_text: 'Detect last focused window',
    });
    const addEntry = new Gtk.Entry({
        placeholder_text: 'Add exception…',
        hexpand: true,
        valign: Gtk.Align.CENTER,
    });
    const addBtn = new Gtk.Button({
        icon_name: 'list-add-symbolic',
        valign: Gtk.Align.CENTER,
        css_classes: ['flat', 'circular'],
    });
    const addBox = new Gtk.Box({
        spacing: 6,
        margin_top: 6,
        margin_bottom: 6,
        margin_start: 6,
        margin_end: 6,
    });
    addBox.append(detectBtn);
    addBox.append(addEntry);
    addBox.append(addBtn);
    const addRow = new Adw.PreferencesRow({ child: addBox, activatable: false });

    const exceptionRows = [];

    const refreshExceptions = () => {
        exceptionRows.forEach(r => groupExceptions.remove(r));
        exceptionRows.length = 0;
        if (addRow.get_parent())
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
        addEntry.placeholder_text = 'Click on a window…';
    });

    settings.connect('changed::pick-mode', () => {
        if (!settings.get_boolean('pick-mode')) {
            const appId   = settings.get_string('last-focused-app-id');
            const wmClass = settings.get_string('last-focused-wm-class');
            addEntry.text = appId || wmClass;
            addEntry.placeholder_text = 'Add exception…';
            detectBtn.sensitive = true;
        }
    });

    const doAdd = () => {
        const val = addEntry.text.trim().toLowerCase();
        if (!val) return;
        const current = settings.get_strv('exceptions');
        if (!current.includes(val))
            settings.set_strv('exceptions', [...current, val]);
        addEntry.text = '';
    };
    addBtn.connect('clicked', doAdd);
    addEntry.connect('activate', doAdd);
}

function spinRow(settings, key, title, subtitle, lower, upper, step = 1) {
    const row = new Adw.ActionRow({ title, subtitle });
    const spin = new Gtk.SpinButton({
        adjustment: new Gtk.Adjustment({ lower, upper, step_increment: step }),
        valign: Gtk.Align.CENTER,
    });
    settings.bind(key, spin, 'value', Gio.SettingsBindFlags.DEFAULT);
    row.add_suffix(spin);
    row.set_activatable_widget(spin);
    return row;
}

function colorButton(settings, key) {
    const button = new Gtk.ColorButton({ use_alpha: true, valign: Gtk.Align.CENTER });
    const rgba = new Gdk.RGBA();
    if (rgba.parse(settings.get_string(key)))
        button.set_rgba(rgba);
    button.connect('color-set', () => {
        settings.set_string(key, button.get_rgba().to_string());
    });
    return button;
}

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
