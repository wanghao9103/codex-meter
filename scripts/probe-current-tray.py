#!/usr/bin/python3
"""Inspect only the tray owned by a specified Codex Meter binary.

The default operation is read-only. --restore activates that application's
verified "打开 Codex Meter" menu item. No account values or other app menus are
printed or inspected.
"""
import argparse
import json
import os
from pathlib import Path

import dbus


def parse_item(value):
    """Accept GNOME's service@/path and KDE's service/path notation."""
    if '@' in value:
        service, object_path = value.split('@', 1)
    else:
        service, separator, rest = value.partition('/')
        object_path = '/' + rest if separator else '/StatusNotifierItem'
    if not service or not object_path.startswith('/'):
        raise ValueError('Invalid notifier item')
    return service, object_path


def executable_matches(pid, expected):
    # A process can remain alive after its original build was replaced.
    target = os.readlink('/proc/{}/exe'.format(pid))
    if target.endswith(' (deleted)'):
        target = target[:-10]
    return Path(target).resolve() == expected


def menu_entries(layout):
    entries = []
    if 'label' in layout[1]:
        entries.append(layout)
    for child in layout[2]:
        entries.extend(menu_entries(child))
    return entries


def probe(expected, restore=False):
    result = {
        'hostAvailable': False,
        'matchingTrayCount': 0,
        'uniqueTray': False,
        'requiredMenuActions': False,
        'hasQuotaField': False,
        'hasResetField': False,
        'restoreRequested': restore,
        'restoreSent': False,
        'lookupErrorCount': 0,
        'menuErrorCount': 0,
        'passed': False,
    }
    try:
        bus = dbus.SessionBus()
        host = dbus.Interface(
            bus.get_object('org.kde.StatusNotifierWatcher', '/StatusNotifierWatcher'),
            'org.freedesktop.DBus.Properties',
        )
        result['hostAvailable'] = bool(host.Get(
            'org.kde.StatusNotifierWatcher', 'IsStatusNotifierHostRegistered',
            timeout=3,
        ))
        items = host.Get(
            'org.kde.StatusNotifierWatcher', 'RegisteredStatusNotifierItems',
            timeout=3,
        )
        bus_api = dbus.Interface(
            bus.get_object('org.freedesktop.DBus', '/org/freedesktop/DBus'),
            'org.freedesktop.DBus',
        )
    except dbus.DBusException:
        result['lookupErrorCount'] += 1
        return result

    matches = set()
    for item in items:
        try:
            service, object_path = parse_item(str(item))
            pid = int(bus_api.GetConnectionUnixProcessID(service, timeout=3))
            # Do not read properties or menus of other applications.
            if executable_matches(pid, expected):
                owner = str(bus_api.GetNameOwner(service, timeout=3))
                matches.add((owner, object_path))
        except (dbus.DBusException, OSError, ValueError):
            result['lookupErrorCount'] += 1

    result['matchingTrayCount'] = len(matches)
    result['uniqueTray'] = len(matches) == 1
    if not result['uniqueTray']:
        return result

    service, object_path = next(iter(matches))
    try:
        properties = dbus.Interface(
            bus.get_object(service, object_path),
            'org.freedesktop.DBus.Properties',
        )
        menu_path = str(properties.Get('org.kde.StatusNotifierItem', 'Menu', timeout=3))
        menu = dbus.Interface(bus.get_object(service, menu_path), 'com.canonical.dbusmenu')
        _, layout = menu.GetLayout(
            dbus.Int32(0), dbus.Int32(-1), dbus.Array([], signature='s'),
            timeout=3,
        )
        entries = menu_entries(layout)
        labels = {str(entry[1]['label']) for entry in entries}
        result['requiredMenuActions'] = {
            '打开 Codex Meter', '立即刷新', '设置', '退出',
        }.issubset(labels)
        result['hasQuotaField'] = any('额度' in label and '剩余' in label for label in labels)
        result['hasResetField'] = any('重置' in label for label in labels)
        result['hasThemeMenu'] = {'显示模式', '深色', '浅色'}.issubset(labels)
        result['widgetTheme'] = next((
            'dark' if str(entry[1]['label']) == '深色' else 'light'
            for entry in entries
            if str(entry[1]['label']) in {'深色', '浅色'} and int(entry[1].get('toggle-state', 0)) == 1
        ), None)

        if restore and result['requiredMenuActions']:
            entry = next(entry for entry in entries if str(entry[1]['label']) == '打开 Codex Meter')
            menu.Event(entry[0], 'clicked', dbus.Int32(0), dbus.UInt32(0), timeout=3)
            result['restoreSent'] = True
    except (dbus.DBusException, KeyError, TypeError, ValueError, StopIteration):
        result['menuErrorCount'] += 1

    result['passed'] = all([
        result['hostAvailable'], result['uniqueTray'], result['requiredMenuActions'],
        result['hasQuotaField'], result['hasResetField'],
        not restore or result['restoreSent'],
    ])
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('binary', type=Path, help='Path to the expected Codex Meter executable')
    parser.add_argument('--restore', action='store_true', help='Activate only the matched app\'s open menu')
    args = parser.parse_args()
    outcome = probe(args.binary.resolve(), args.restore)
    print(json.dumps(outcome, ensure_ascii=False, indent=2))
    raise SystemExit(0 if outcome['passed'] else 1)
