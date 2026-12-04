#!/usr/bin/env python3
"""Генерирует встроенную библиотеку ассетов FrameForge (фоны, оверлеи, стикеры, звуки),
файл assets/manifest.json и иконку приложения build/icon.png.

Запуск:  python tools/make_assets.py      (нужны: pip install pillow numpy)
Готовые файлы уже лежат в репозитории — скрипт нужен, только если вы хотите изменить набор."""
import json, math, os, wave
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
A = os.path.join(ROOT, 'assets')
for d in ('backgrounds', 'overlays', 'shapes', 'sounds'):
    os.makedirs(os.path.join(A, d), exist_ok=True)
os.makedirs(os.path.join(ROOT, 'build'), exist_ok=True)
rng = np.random.default_rng(7)


def hexrgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def gradient(w, h, stops, angle=135):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    a = math.radians(angle)
    t = (xx / w) * math.cos(a) + (yy / h) * math.sin(a)
    t = (t - t.min()) / (t.max() - t.min())
    pos = np.linspace(0, 1, len(stops))
    cols = np.array([hexrgb(s) for s in stops], np.float32)
    return np.stack([np.interp(t, pos, cols[:, c]) for c in range(3)], -1)


def save_rgb(arr, path):
    Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB').save(path, optimize=True)


# ---------- фоны ----------
bgs = [
    ('sunset', 'Закат', ['#ff9a5a', '#e0457b', '#5b3b9e'], 125),
    ('ocean', 'Океан', ['#2dd4bf', '#1d6fd1', '#0b1f5c'], 120),
    ('neon', 'Неон', ['#ff3cac', '#784ba0', '#2b86c5'], 135),
    ('midnight', 'Полночь', ['#1b2440', '#0a0d1a'], 90),
    ('mint', 'Мята', ['#d4fc79', '#96e6a1', '#4fb3a5'], 120),
]
items_bg = []
for key, name, stops, ang in bgs:
    save_rgb(gradient(960, 540, stops, ang), f'{A}/backgrounds/{key}.png')
    items_bg.append({'kind': 'image', 'name': name, 'file': f'backgrounds/{key}.png', 'dur': 5})
g = gradient(960, 540, ['#2b2f3a', '#15171e'], 100) + rng.normal(0, 7, (540, 960, 1))
save_rgb(g, f'{A}/backgrounds/graphite.png')
items_bg.append({'kind': 'image', 'name': 'Графит с зерном', 'file': 'backgrounds/graphite.png', 'dur': 5})

# ---------- оверлеи (1920x1080, прозрачные) ----------
W, H = 1920, 1080
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)


def rgba(rgb, alpha):
    return Image.fromarray(np.dstack([rgb, np.clip(alpha, 0, 255)]).astype(np.uint8), 'RGBA')


r = np.sqrt(((xx - W / 2) / (W / 2)) ** 2 + ((yy - H / 2) / (H / 2)) ** 2)
rgba(np.zeros((H, W, 3)), np.clip((r - 0.55) / 0.75, 0, 1) ** 1.6 * 235).save(f'{A}/overlays/vignette.png', optimize=True)

bar = int((H - W / 2.39) / 2)
im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
d.rectangle([0, 0, W, bar], fill=(0, 0, 0, 255)); d.rectangle([0, H - bar, W, H], fill=(0, 0, 0, 255))
im.save(f'{A}/overlays/letterbox.png', optimize=True)

rgba(np.zeros((H, W, 3)), np.clip((yy / H - 0.55) / 0.45, 0, 1) ** 1.3 * 200).save(f'{A}/overlays/bottom_shade.png', optimize=True)

r = np.sqrt(((xx - W * 0.92) / (W * 0.7)) ** 2 + ((yy - H * 0.1) / (H * 0.9)) ** 2)
col = np.dstack([np.full((H, W), 255.0), 150 + 40 * (1 - np.clip(r, 0, 1)), np.full((H, W), 70.0)])
rgba(col, np.clip(1 - r, 0, 1) ** 1.8 * 190).save(f'{A}/overlays/light_leak.png', optimize=True)

im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
d.rectangle([36, 36, W - 37, H - 37], outline=(255, 255, 255, 235), width=6)
im.save(f'{A}/overlays/frame.png', optimize=True)

im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
m, L, t = 70, 120, 7
for sx in (m, W - m):
    for sy in (m, H - m):
        dx = 1 if sx == m else -1
        dy = 1 if sy == m else -1
        d.line([sx, sy, sx + dx * L, sy], fill=(255, 255, 255, 240), width=t)
        d.line([sx, sy, sx, sy + dy * L], fill=(255, 255, 255, 240), width=t)
d.ellipse([m + 40, m + 48, m + 64, m + 72], fill=(255, 60, 60, 255))
d.line([W / 2 - 24, H / 2, W / 2 + 24, H / 2], fill=(255, 255, 255, 200), width=3)
d.line([W / 2, H / 2 - 24, W / 2, H / 2 + 24], fill=(255, 255, 255, 200), width=3)
im.save(f'{A}/overlays/viewfinder.png', optimize=True)

im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
d.rectangle([110, 800, 1010, 940], fill=(20, 24, 38, 215)); d.rectangle([110, 800, 124, 940], fill=(79, 107, 255, 255))
im.save(f'{A}/overlays/lower_third_bar.png', optimize=True)

items_ov = [
    {'kind': 'image', 'name': 'Виньетка', 'file': 'overlays/vignette.png', 'dur': 5},
    {'kind': 'image', 'name': 'Кино-полосы', 'file': 'overlays/letterbox.png', 'dur': 5},
    {'kind': 'image', 'name': 'Тень снизу', 'file': 'overlays/bottom_shade.png', 'dur': 5},
    {'kind': 'image', 'name': 'Тёплый засвет', 'file': 'overlays/light_leak.png', 'dur': 3},
    {'kind': 'image', 'name': 'Белая рамка', 'file': 'overlays/frame.png', 'dur': 5},
    {'kind': 'image', 'name': 'Видоискатель', 'file': 'overlays/viewfinder.png', 'dur': 5},
    {'kind': 'image', 'name': 'Плашка для титров', 'file': 'overlays/lower_third_bar.png', 'dur': 4},
]

# ---------- стикеры (512x512) ----------
S, SS = 512, 4
WH = (255, 255, 255, 255)
DK = (30, 30, 30, 255)


def canvas():
    im = Image.new('RGBA', (S * SS, S * SS), (0, 0, 0, 0))
    return im, ImageDraw.Draw(im)


def done(im, name):
    im.resize((S, S), Image.LANCZOS).save(f'{A}/shapes/{name}.png', optimize=True)


def P(pts):
    return [(x * SS, y * SS) for x, y in pts]


def star_pts(n, ro, ri):
    pts = []
    for i in range(n * 2):
        rad = ro if i % 2 == 0 else ri
        a = -math.pi / 2 + i * math.pi / n
        pts.append((256 + rad * math.cos(a), 266 + rad * math.sin(a)))
    return pts


shapes = []
im, d = canvas(); d.polygon(P(star_pts(5, 230, 95)), fill=(255, 200, 40, 255), outline=WH, width=14 * SS); done(im, 'star'); shapes.append(('star', 'Звезда'))
im, d = canvas(); d.polygon(P(star_pts(12, 235, 170)), fill=(255, 214, 10, 255), outline=(255, 82, 82, 255), width=16 * SS); done(im, 'burst'); shapes.append(('burst', 'Взрыв'))
im, d = canvas()
pts = [(256 + 16 * math.sin(a) ** 3 * 13.2,
        240 - (13 * math.cos(a) - 5 * math.cos(2 * a) - 2 * math.cos(3 * a) - math.cos(4 * a)) * 13.2)
       for a in np.linspace(0, 2 * math.pi, 200)]
d.polygon(P(pts), fill=(255, 77, 109, 255), outline=WH, width=12 * SS); done(im, 'heart'); shapes.append(('heart', 'Сердце'))
im, d = canvas()
d.polygon(P([(60, 200), (300, 200), (300, 100), (470, 256), (300, 412), (300, 312), (60, 312)]), fill=(79, 107, 255, 255), outline=WH, width=12 * SS)
done(im, 'arrow'); shapes.append(('arrow', 'Стрелка'))
im, d = canvas(); d.ellipse([60 * SS, 60 * SS, 452 * SS, 452 * SS], outline=(255, 70, 90, 255), width=34 * SS); done(im, 'ring'); shapes.append(('ring', 'Кольцо'))
im, d = canvas(); d.ellipse([40 * SS, 40 * SS, 472 * SS, 472 * SS], fill=(46, 204, 113, 255), outline=WH, width=12 * SS)
d.line(P([(140, 270), (225, 355), (380, 175)]), fill=WH, width=44 * SS, joint='curve'); done(im, 'check'); shapes.append(('check', 'Галочка'))
im, d = canvas(); d.ellipse([40 * SS, 40 * SS, 472 * SS, 472 * SS], fill=(20, 24, 38, 235), outline=WH, width=12 * SS)
d.polygon(P([(200, 150), (200, 362), (372, 256)]), fill=WH); done(im, 'play'); shapes.append(('play', 'Кнопка Play'))
im, d = canvas(); d.rounded_rectangle([40 * SS, 60 * SS, 472 * SS, 350 * SS], radius=60 * SS, fill=WH, outline=DK, width=10 * SS)
d.polygon(P([(120, 340), (110, 450), (230, 345)]), fill=WH, outline=DK); d.rectangle([118 * SS, 332 * SS, 222 * SS, 352 * SS], fill=WH)
for i in range(3):
    d.ellipse([(160 + i * 80) * SS, 190 * SS, (190 + i * 80) * SS, 220 * SS], fill=DK)
done(im, 'bubble'); shapes.append(('bubble', 'Облачко'))
im, d = canvas(); d.polygon(P([(300, 30), (130, 290), (240, 290), (200, 482), (390, 210), (275, 210)]), fill=(255, 214, 10, 255), outline=DK, width=12 * SS)
done(im, 'bolt'); shapes.append(('bolt', 'Молния'))
items_sh = [{'kind': 'image', 'name': n, 'file': f'shapes/{k}.png', 'dur': 3, 'scale': 28} for k, n in shapes]

# ---------- звуки ----------
SR = 44100


def t_(sec):
    return np.linspace(0, sec, int(SR * sec), endpoint=False)


def write(name, y, gain=0.8):
    y = np.asarray(y, np.float32)
    y = y / (np.max(np.abs(y)) + 1e-9) * gain
    with wave.open(f'{A}/sounds/{name}.wav', 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((y * 32767).astype('<i2').tobytes())


def env(t, a, d):
    return np.minimum(t / a, 1) * np.exp(-t / d)


t = t_(1.2); write('ding', (np.sin(2 * np.pi * 1318 * t) + 0.4 * np.sin(2 * np.pi * 2637 * t)) * env(t, 0.002, 0.28))
t = t_(0.25); f = 700 * np.exp(-t * 9) + 160; write('pop', np.sin(2 * np.pi * np.cumsum(f) / SR) * env(t, 0.002, 0.05))
t = t_(0.06); write('click', np.sin(2 * np.pi * 2200 * t) * np.exp(-t / 0.006) + rng.normal(0, 0.15, len(t)) * np.exp(-t / 0.004))
t = t_(1.3); n = rng.normal(0, 1, len(t)); out = np.zeros_like(n); lp = 0.0
for i in range(len(t)):
    a = 0.02 + 0.5 * math.sin(math.pi * i / len(t)) ** 2
    lp += a * (n[i] - lp); out[i] = lp
write('whoosh', out * np.sin(math.pi * t / 1.3) ** 1.5)
t = t_(1.6); y = np.zeros_like(t)
for i, fr in enumerate([523.25, 659.25, 783.99, 1046.5]):
    m = t >= i * 0.12
    tt = np.where(m, t - i * 0.12, 0)
    y += m * np.sin(2 * np.pi * fr * tt) * env(tt, 0.004, 0.35)
write('chime', y)
t = t_(1.8); f = 90 * np.exp(-t * 2.2) + 38
y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.55) + rng.normal(0, 0.5, len(t)) * np.exp(-t / 0.05)
write('impact', y)
t = t_(8.0); y = np.zeros_like(t)
for ci, chord in enumerate([[220, 261.6, 329.6], [174.6, 220, 261.6], [196, 246.9, 293.7], [164.8, 207.7, 246.9]]):
    seg = (t >= ci * 2) & (t < ci * 2 + 2)
    tt = t - ci * 2
    swell = np.clip(tt / 0.6, 0, 1) * np.clip((2 - tt) / 0.6, 0, 1)
    for fr in chord:
        y += seg * swell * (np.sin(2 * np.pi * fr * t) + 0.3 * np.sin(2 * np.pi * fr * 2.003 * t)) * 0.3
write('pad', y * (1 + 0.08 * np.sin(2 * np.pi * 0.5 * t)), gain=0.6)
items_snd = [
    {'kind': 'audio', 'name': 'Дзинь', 'file': 'sounds/ding.wav'},
    {'kind': 'audio', 'name': 'Поп', 'file': 'sounds/pop.wav'},
    {'kind': 'audio', 'name': 'Клик', 'file': 'sounds/click.wav'},
    {'kind': 'audio', 'name': 'Свуш', 'file': 'sounds/whoosh.wav'},
    {'kind': 'audio', 'name': 'Успех', 'file': 'sounds/chime.wav'},
    {'kind': 'audio', 'name': 'Удар', 'file': 'sounds/impact.wav'},
    {'kind': 'audio', 'name': 'Спокойный фон (8 с)', 'file': 'sounds/pad.wav'},
]


# ---------- готовые заголовки (параметры текстового клипа) ----------
def T(name, text, **kw):
    props = dict(text=text, font='Segoe UI', size=9, bold=True, italic=False, color='#ffffff', outline=0,
                 outlineColor='#000000', bg=False, bgColor='#000000', bgOpacity=60, shadow='soft', align='center')
    tr = {'x': kw.pop('x', 0), 'y': kw.pop('y', 0)}
    props.update(kw)
    return {'kind': 'text', 'name': name, 'dur': 4, 'props': props, 'transform': tr}


items_tx = [
    T('Заголовок', 'Заголовок', size=13),
    T('Подзаголовок', 'Подзаголовок', size=6.5, bold=False, y=12),
    T('Плашка с именем', 'Имя Фамилия\nДолжность', size=5.2, bg=True, bgColor='#1d4ed8', bgOpacity=92, align='left', shadow='none', x=-22, y=34),
    T('Субтитры', 'Текст субтитров', size=5, bold=False, bg=True, bgColor='#000000', bgOpacity=62, shadow='none', y=38),
    T('Неон', 'NEON', font='Trebuchet MS', size=15, color='#5ff3ff', shadow='glow'),
    T('Комикс', 'ВАУ!', font='Impact', size=17, bold=False, color='#ffd200', outline=9, shadow='none'),
    T('Кино', 'ГЛАВА ПЕРВАЯ', font='Georgia', size=7, bold=False, italic=True, color='#f3e9d2'),
    T('Минимал', 'minimal', size=9, bold=False),
]

TR = [('fade', 'Растворение'), ('dipb', 'Через чёрный'), ('dipw', 'Белая вспышка'),
      ('slideL', 'Наезд слева'), ('slideR', 'Наезд справа'), ('slideU', 'Наезд сверху'), ('slideD', 'Наезд снизу'),
      ('pushL', 'Выталкивание влево'), ('pushR', 'Выталкивание вправо'), ('pushU', 'Выталкивание вверх'), ('pushD', 'Выталкивание вниз')]
items_tr = [{'kind': 'transition', 'name': n, 'type': t, 'dur': 1.0} for t, n in TR]

manifest = {'categories': [
    {'id': 'text', 'name': 'Заголовки', 'items': items_tx},
    {'id': 'trans', 'name': 'Переходы', 'items': items_tr},
    {'id': 'bg', 'name': 'Фоны', 'items': items_bg},
    {'id': 'overlay', 'name': 'Оверлеи', 'items': items_ov},
    {'id': 'shape', 'name': 'Стикеры', 'items': items_sh},
    {'id': 'sound', 'name': 'Звуки', 'items': items_snd},
]}
with open(f'{A}/manifest.json', 'w', encoding='utf-8') as fh:
    json.dump(manifest, fh, ensure_ascii=False, indent=1)

# ---------- иконка приложения ----------
N = 1024
bgc = Image.fromarray(np.clip(gradient(N, N, ['#5b7cff', '#2a2f8f'], 120), 0, 255).astype(np.uint8), 'RGB').convert('RGBA')
mask = Image.new('L', (N, N), 0)
ImageDraw.Draw(mask).rounded_rectangle([40, 40, N - 40, N - 40], radius=210, fill=255)
ic = Image.new('RGBA', (N, N), (0, 0, 0, 0)); ic.paste(bgc, (0, 0), mask)
d = ImageDraw.Draw(ic)
d.polygon([(400, 300), (400, 724), (770, 512)], fill=(255, 255, 255, 255))
d.rounded_rectangle([210, 300, 270, 724], radius=30, fill=(255, 255, 255, 235))
ic.resize((512, 512), Image.LANCZOS).save(os.path.join(ROOT, 'build', 'icon.png'))
print('OK:', sum(len(c['items']) for c in manifest['categories']), 'ассетов')
