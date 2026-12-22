///////////////////////////////////////////////////////////////////
//  Simple-Tiling – ENTERPRISE MENU (GNOME Shell 40-41 non-ESM)  //
//                     © 2025 domoel – MIT                       //
///////////////////////////////////////////////////////////////////

'use strict';

// ── GLOBAL IMPORTS ────────────────────────────────────────
// GNOME 40/41 show preferences in a plain GTK 4 window without
// libadwaita, so this menu is built from GTK widgets only.
const { Gdk, Gio, Gtk } = imports.gi;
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

function buildPrefsWidget() {
    const settings = ExtensionUtils.getSettings();
    const content = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        margin_top: 24,
        margin_bottom: 24,
        margin_start: 24,
        margin_end: 24,
    });

    // ── WINDOW GAPS ────────────────────────────────────────────
    const listGaps = addSection(content, 'Window Gaps',
        'Adjust spacing between windows and screen edges.');
    addRow(listGaps, 'Inner Gap', 'Space between tiled windows (pixels)',
        spinButton(settings, 'inner-gap', 0, 100));
    addRow(listGaps, 'Outer Gap (horizontal)', 'Left / right screen edges (pixels)',
        spinButton(settings, 'outer-gap-horizontal', 0, 100));
    addRow(listGaps, 'Outer Gap (vertical)', 'Top / bottom screen edges (pixels)',
        spinButton(settings, 'outer-gap-vertical', 0, 100));

    // ── WINDOW BEHAVIOR ────────────────────────────────────────
    const listBehavior = addSection(content, 'Window Behavior');
    addRow(listBehavior, 'Master Window Width', 'Percentage of the work area (20–80 %)',
        spinButton(settings, 'master-ratio', 20, 80, 5));

    const comboNewWindow = new Gtk.ComboBoxText();
    comboNewWindow.append('stack', 'Stack Window (Default)');
    comboNewWindow.append('master', 'Master Window');
    comboNewWindow.set_active_id(settings.get_string('new-window-behavior'));
    comboNewWindow.connect('changed', () => {
        settings.set_string('new-window-behavior', comboNewWindow.get_active_id());
    });
    addRow(listBehavior, 'Open new windows as', 'Whether a new window starts as Master or Stack',
        comboNewWindow);

    // ── ACTIVE WINDOW BORDER ───────────────────────────────────
    const listBorder = addSection(content, 'Active Window Border',
        'Highlight the focused tiled or floating window with a colored border.');
    const swBorderEnabled = new Gtk.Switch();
    settings.bind('focus-border-enabled', swBorderEnabled, 'active', Gio.SettingsBindFlags.DEFAULT);
    addRow(listBorder, 'Show Active Window Border', null, swBorderEnabled);

    const borderRows = [
        addRow(listBorder, 'Border Width', 'Thickness of the border (pixels)',
            spinButton(settings, 'focus-border-width', 1, 20)),
        addRow(listBorder, 'Corner Radius', 'Match the rounded corners of your windows (0 = square)',
            spinButton(settings, 'focus-border-radius', 0, 30)),
        addRow(listBorder, 'Border Color', null, colorButton(settings, 'focus-border-color')),
    ];
    for (const row of borderRows)
        settings.bind('focus-border-enabled', row, 'sensitive', Gio.SettingsBindFlags.GET);

    // ── KEYBINDINGS ────────────────────────────────────────────
    const listKeys = addSection(content, 'Keybindings',
        'Click a shortcut to change it. Esc cancels, Backspace disables the shortcut.');
    for (const [key, title] of KEYBINDINGS)
        addRow(listKeys, title, null, shortcutButton(settings, key, title));

    // ── EXCEPTIONS ─────────────────────────────────────────────
    const listExceptions = addSection(content, 'Exceptions',
        'Apps excluded from tiling. To detect an app automatically: click 🔍, then click on the target window. Or type the WM_CLASS (X11) / App ID (Wayland) manually. Values are matched case-insensitively.');

    const detectBtn = new Gtk.Button({
        icon_name: 'edit-find-symbolic',
        css_classes: ['flat'],
        tooltip_text: 'Detect last focused window',
    });
    const addEntry = new Gtk.Entry({ placeholder_text: 'Add exception…', hexpand: true });
    const addBtn = new Gtk.Button({ icon_name: 'list-add-symbolic', css_classes: ['flat'] });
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
    // The entry row stays last; exception rows are inserted above it.
    listExceptions.append(new Gtk.ListBoxRow({ child: addBox, activatable: false }));

    const exceptionRows = [];

    const refreshExceptions = () => {
        exceptionRows.forEach(r => listExceptions.remove(r));
        exceptionRows.length = 0;

        for (const exc of settings.get_strv('exceptions')) {
            const btn = new Gtk.Button({ icon_name: 'list-remove-symbolic', css_classes: ['flat'] });
            btn.connect('clicked', () => {
                settings.set_strv('exceptions',
                    settings.get_strv('exceptions').filter(e => e !== exc));
            });
            const row = new Gtk.ListBoxRow({ child: rowBox(exc, null, btn), activatable: false });
            listExceptions.insert(row, exceptionRows.length);
            exceptionRows.push(row);
        }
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

    return new Gtk.ScrolledWindow({
        child: content,
        hscrollbar_policy: Gtk.PolicyType.NEVER,
        propagate_natural_width: true,
        propagate_natural_height: true,
        max_content_height: 700,
        vexpand: true,
    });
}

function addSection(parent, title, description = null) {
    parent.append(new Gtk.Label({
        label: `<b>${title}</b>`,
        use_markup: true,
        xalign: 0,
        margin_top: 12,
    }));
    if (description) {
        parent.append(new Gtk.Label({
            label: description,
            xalign: 0,
            wrap: true,
            max_width_chars: 60,
            css_classes: ['dim-label'],
        }));
    }
    const list = new Gtk.ListBox({ selection_mode: Gtk.SelectionMode.NONE });
    parent.append(new Gtk.Frame({ child: list }));
    return list;
}

function rowBox(title, subtitle, widget) {
    const labels = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        hexpand: true,
        valign: Gtk.Align.CENTER,
    });
    labels.append(new Gtk.Label({ label: title, xalign: 0 }));
    if (subtitle)
        labels.append(new Gtk.Label({ label: subtitle, xalign: 0, wrap: true, css_classes: ['dim-label'] }));
    widget.valign = Gtk.Align.CENTER;
    const box = new Gtk.Box({
        spacing: 12,
        margin_top: 8,
        margin_bottom: 8,
        margin_start: 12,
        margin_end: 12,
    });
    box.append(labels);
    box.append(widget);
    return box;
}

function addRow(list, title, subtitle, widget) {
    const row = new Gtk.ListBoxRow({ child: rowBox(title, subtitle, widget), activatable: false });
    list.append(row);
    return row;
}

function spinButton(settings, key, lower, upper, step = 1) {
    const spin = new Gtk.SpinButton({
        adjustment: new Gtk.Adjustment({ lower, upper, step_increment: step }),
    });
    settings.bind(key, spin, 'value', Gio.SettingsBindFlags.DEFAULT);
    return spin;
}

function colorButton(settings, key) {
    const button = new Gtk.ColorButton({ use_alpha: true });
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
