#!/usr/bin/python3
"""Read native X11 visibility for this application's widget only."""
import json
from pathlib import Path
import re
import subprocess
import sys

binary = Path(sys.argv[1]).resolve()

def command(*args):
    result = subprocess.run(args, text=True, capture_output=True, timeout=3)
    return result.stdout if result.returncode == 0 else ''

ids = re.findall(r'0x[0-9a-fA-F]+', command('xprop', '-root', '_NET_CLIENT_LIST'))
widgets = []
for wid in ids:
    match = re.search(r'= (\d+)', command('xprop', '-id', wid, '_NET_WM_PID'))
    if not match:
        continue
    try:
        if Path('/proc', match[1], 'exe').resolve() != binary:
            continue
    except OSError:
        continue
    title = command('xprop', '-id', wid, '_NET_WM_NAME')
    if '悬浮额度' not in title:
        continue
    info = command('xwininfo', '-id', wid)
    props = command('xprop', '-id', wid, '_NET_WM_STATE', '_NET_WM_DESKTOP')
    def number(name):
        found = re.search(name + r':\s*(-?\d+)', info)
        return int(found[1]) if found else None
    widgets.append({
        'mapped': 'Map State: IsViewable' in info,
        'above': '_NET_WM_STATE_ABOVE' in props,
        'sticky': '_NET_WM_STATE_STICKY' in props,
        'allWorkspaces': bool(re.search(r'_NET_WM_DESKTOP\(CARDINAL\) = 4294967295', props)),
        'boundsPixels': {key: number(name) for key, name in [('x', 'Absolute upper-left X'), ('y', 'Absolute upper-left Y'), ('width', 'Width'), ('height', 'Height')]},
    })
result = {'widgetCount': len(widgets), 'widgets': widgets, 'passed': len(widgets) == 1 and all(widgets[0][k] for k in ['mapped', 'above', 'sticky', 'allWorkspaces'])}
print(json.dumps(result, ensure_ascii=False, indent=2))
sys.exit(0 if result['passed'] else 1)
