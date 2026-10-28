#!/usr/bin/python3
"""Isolated integration host; never register this on the user's desktop bus."""
import json
import sys
import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
if sys.argv[1] == 'host':
    name = dbus.service.BusName('org.kde.StatusNotifierWatcher', bus)

    class Watcher(dbus.service.Object):
        items = []

        @dbus.service.method('org.kde.StatusNotifierWatcher', in_signature='s', sender_keyword='sender')
        def RegisterStatusNotifierItem(self, service, sender=None):
            item = str(sender) + str(service) if str(service).startswith('/') else str(service) + '/StatusNotifierItem'
            if item not in self.items:
                self.items.append(item)
            self.StatusNotifierItemRegistered(item)

        @dbus.service.method('org.kde.StatusNotifierWatcher', in_signature='s')
        def RegisterStatusNotifierHost(self, host):
            pass

        @dbus.service.signal('org.kde.StatusNotifierWatcher', signature='s')
        def StatusNotifierItemRegistered(self, item):
            pass

        @dbus.service.method('org.freedesktop.DBus.Properties', in_signature='ss', out_signature='v')
        def Get(self, interface, prop):
            return self.GetAll(interface)[prop]

        @dbus.service.method('org.freedesktop.DBus.Properties', in_signature='s', out_signature='a{sv}')
        def GetAll(self, interface):
            return {'RegisteredStatusNotifierItems': dbus.Array(self.items, signature='s'), 'IsStatusNotifierHostRegistered': dbus.Boolean(True), 'ProtocolVersion': dbus.Int32(0)}

    watcher = Watcher(bus, '/StatusNotifierWatcher')
    print('READY', flush=True)
    GLib.MainLoop().run()
else:
    host = dbus.Interface(bus.get_object('org.kde.StatusNotifierWatcher', '/StatusNotifierWatcher'), 'org.freedesktop.DBus.Properties')
    items = host.Get('org.kde.StatusNotifierWatcher', 'RegisteredStatusNotifierItems')
    assert len(items) == 1, f'Expected one tray, got {len(items)}'
    service, item_path = str(items[0]).split('/', 1)
    props = dbus.Interface(bus.get_object(service, '/' + item_path), 'org.freedesktop.DBus.Properties')
    menu_path = props.Get('org.kde.StatusNotifierItem', 'Menu')
    menu = dbus.Interface(bus.get_object(service, menu_path), 'com.canonical.dbusmenu')
    _, layout = menu.GetLayout(dbus.Int32(0), dbus.Int32(-1), dbus.Array([], signature='s'))
    entries = [child for child in layout[2] if 'label' in child[1]]
    labels = [str(child[1]['label']) for child in entries]
    assert all(label in labels for label in ['打开 Codex Meter', '立即刷新', '设置', '退出']), labels
    assert any('周额度' in label for label in labels), labels
    assert any('重置' in label for label in labels), labels
    if sys.argv[1] == 'restore':
        entry = next(child for child in entries if str(child[1]['label']) == '打开 Codex Meter')
        menu.Event(entry[0], 'clicked', dbus.Int32(0), dbus.UInt32(0))
    print(json.dumps({'singleTray': True, 'menuQuotaAndReset': True, 'restoreSent': sys.argv[1] == 'restore'}))
