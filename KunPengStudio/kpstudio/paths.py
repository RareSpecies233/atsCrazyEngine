# -*- coding: utf-8 -*-
"""Filesystem locations: project dirs, ATS user dir, Steam/workshop, ATS bin."""
from __future__ import annotations

import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, 'data')
WEB_DIR = os.path.join(ROOT, 'web')
OUTPUT_DIR = os.path.join(ROOT, 'output')
PROJECTS_DIR = os.path.join(ROOT, 'projects')
AUDIO_DIR = os.path.join(DATA_DIR, 'audio')
GAME_CHASSIS_DIR = os.path.join(DATA_DIR, 'game_chassis')
CHASSIS_CATALOG = os.path.join(DATA_DIR, 'chassis_catalog.json')

GAME_DIR_NAME = 'American Truck Simulator'
WORKSHOP_APPID = '270880'
GAME_EXE = 'amtrucks.exe'


def _reg(path: str, name: str) -> str | None:
    try:
        import winreg
        for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
            try:
                with winreg.OpenKey(root, path) as k:
                    v, _ = winreg.QueryValueEx(k, name)
                    return os.path.expandvars(str(v))
            except OSError:
                continue
    except Exception:
        pass
    return None


def user_documents() -> str:
    p = _reg(r'Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders', 'Personal')
    if p and os.path.isdir(p):
        return p
    home = os.path.expanduser('~')
    for cand in (os.path.join(home, 'Documents'),
                 os.path.join(home, 'OneDrive', 'Documents'),
                 os.path.join(home, 'OneDrive - Personal', 'Documents'),
                 os.path.join(home, 'OneDrive', '文档')):
        if os.path.isdir(cand):
            return cand
    return os.path.join(home, 'Documents')


def ats_user_dir() -> str:
    doc = user_documents()
    cands = [os.path.join(doc, GAME_DIR_NAME)]
    home = os.path.expanduser('~')
    cands += [os.path.join(home, 'OneDrive', 'Documents', GAME_DIR_NAME),
              os.path.join(home, 'OneDrive', '文档', GAME_DIR_NAME)]
    for c in cands:
        if os.path.isdir(c):
            return c
    return cands[0]


def ats_mod_dir() -> str:
    return os.path.join(ats_user_dir(), 'mod')


def steam_roots() -> list[str]:
    roots: list[str] = []
    for p, n in ((r'Software\Valve\Steam', 'SteamPath'),
                 (r'Software\Valve\Steam', 'InstallPath'),
                 (r'SOFTWARE\WOW6432Node\Valve\Steam', 'InstallPath')):
        v = _reg(p, n)
        if v:
            roots.append(os.path.normpath(v))
    roots += [r'C:\Program Files (x86)\Steam', r'C:\Program Files\Steam',
              r'D:\Steam', r'E:\Steam', r'Z:\Steam']
    out = []
    for r in roots:
        if r and os.path.isdir(r) and r not in out:
            out.append(r)
    return out


def steam_libraries() -> list[str]:
    out: list[str] = []
    for root in steam_roots():
        if root not in out:
            out.append(root)
        vdf = os.path.join(root, 'steamapps', 'libraryfolders.vdf')
        if os.path.isfile(vdf):
            try:
                txt = open(vdf, encoding='utf-8', errors='replace').read()
                for m in re.finditer(r'"path"\s*"([^"]+)"', txt):
                    lib = m.group(1).replace('\\\\', '\\')
                    if os.path.isdir(lib) and lib not in out:
                        out.append(lib)
            except OSError:
                pass
    return out


def workshop_dirs() -> list[str]:
    out: list[str] = []
    for lib in steam_libraries():
        c = os.path.join(lib, 'steamapps', 'workshop', 'content', WORKSHOP_APPID)
        if os.path.isdir(c) and c not in out:
            out.append(c)
    return out


def ats_install_dir() -> str | None:
    for lib in steam_libraries():
        c = os.path.join(lib, 'steamapps', 'common', GAME_DIR_NAME)
        if os.path.isfile(os.path.join(c, 'bin', 'win_x64', GAME_EXE)) or os.path.isdir(c):
            return c
    return None


def ats_bin_dir() -> str | None:
    install = ats_install_dir()
    if not install:
        return None
    bin_dir = os.path.join(install, 'bin', 'win_x64')
    return bin_dir if os.path.isdir(bin_dir) else None


def fmod_studio_dll() -> str | None:
    b = ats_bin_dir()
    if not b:
        return None
    p = os.path.join(b, 'fmodstudio.dll')
    return p if os.path.isfile(p) else None


def ensure_dirs() -> None:
    for d in (OUTPUT_DIR, PROJECTS_DIR, AUDIO_DIR, GAME_CHASSIS_DIR):
        os.makedirs(d, exist_ok=True)
