#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""KunPeng Powertrain Studio launcher.

    python run.py                 # open the studio (browser)
    python run.py --no-browser
    python run.py sources         # list detected mods
    python run.py selftest
"""
from __future__ import annotations

import argparse
import os
import sys
import threading
import time
import webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from kpstudio import __app_name__, __version__, paths, source  # noqa: E402


def cmd_gui(args) -> int:
    from kpstudio import server
    httpd = server.serve(args.port, args.host)
    url = f'http://{args.host}:{args.port}/'
    print('=' * 68)
    print(f'  {__app_name__}  {__version__}')
    print(f'  ATS 用户目录 : {paths.ats_user_dir()}')
    print(f'  mod 目录     : {paths.ats_mod_dir()}')
    print(f'  导出目录     : {paths.OUTPUT_DIR}')
    print(f'  项目目录     : {paths.PROJECTS_DIR}')
    print(f'  界面地址     : {url}')
    print('  关闭本窗口即退出 (Ctrl+C)')
    print('=' * 68)
    if not args.no_browser:
        threading.Thread(target=lambda: (time.sleep(0.6), webbrowser.open(url)),
                         daemon=True).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print('\n已退出')
    return 0


def cmd_sources(_args) -> int:
    srcs = source.discover_sources(force=True)
    for s in srcs:
        print(f'[{s.origin:8s}] {s.label}')
        print(f'           {s.path}')
    return 0


def cmd_selftest(_args) -> int:
    from kpstudio import selftest
    return selftest.main()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog='run.py', description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--version', action='version', version=__version__)
    sub = ap.add_subparsers(dest='cmd')
    g = sub.add_parser('gui', help='启动界面 (默认)')
    g.add_argument('--port', type=int, default=8765)
    g.add_argument('--host', default='127.0.0.1')
    g.add_argument('--no-browser', action='store_true')
    g.set_defaults(func=cmd_gui)
    s = sub.add_parser('sources', help='列出检测到的 mod')
    s.set_defaults(func=cmd_sources)
    st = sub.add_parser('selftest', help='运行自检')
    st.set_defaults(func=cmd_selftest)
    args = ap.parse_args(argv)
    if not getattr(args, 'cmd', None):
        args = ap.parse_args(['gui'] + (argv or []))
    return args.func(args)


if __name__ == '__main__':
    raise SystemExit(main())
