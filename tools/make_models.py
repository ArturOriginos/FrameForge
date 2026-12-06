#!/usr/bin/env python3
"""Генератор встроенных 3D-моделей (GLB) для библиотеки FrameForge.

Создаёт в assets/models: куб, сферу, тор, конус, цилиндр, звезду, а также две анимированные модели
(вращающийся куб — анимация узлов; змейка — кости и скиннинг), и добавляет категорию «3D-модели»
в assets/manifest.json.   Запуск:  python tools/make_models.py     (нужен только numpy)
"""
import json, os, struct, math
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'models')
os.makedirs(OUT, exist_ok=True)


class Glb:
    def __init__(self):
        self.bin = bytearray(); self.views = []; self.acc = []; self.meshes = []; self.nodes = []
        self.mats = []; self.skins = []; self.anims = []

    def _view(self, data, target=None):
        while len(self.bin) % 4: self.bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': len(data)}
        if target: v['target'] = target
        self.bin += data
        self.views.append(v)
        return len(self.views) - 1

    def add(self, arr, ctype, atype, target=None, minmax=False):
        arr = np.ascontiguousarray(arr)
        a = {'bufferView': self._view(arr.tobytes(), target), 'componentType': ctype, 'count': int(arr.shape[0]), 'type': atype}
        if minmax:
            a['min'] = np.atleast_1d(arr.min(axis=0)).astype(float).tolist(); a['max'] = np.atleast_1d(arr.max(axis=0)).astype(float).tolist()
        self.acc.append(a)
        return len(self.acc) - 1

    def mat(self, rgb, metal=0.15, rough=0.45):
        self.mats.append({'pbrMetallicRoughness': {'baseColorFactor': [*rgb, 1.0], 'metallicFactor': metal, 'roughnessFactor': rough}, 'doubleSided': True})
        return len(self.mats) - 1

    def prim(self, pos, nrm, idx, mat, joints=None, weights=None):
        attrs = {'POSITION': self.add(pos.astype(np.float32), 5126, 'VEC3', 34962, True), 'NORMAL': self.add(nrm.astype(np.float32), 5126, 'VEC3', 34962)}
        if joints is not None:
            attrs['JOINTS_0'] = self.add(joints.astype(np.uint16), 5123, 'VEC4', 34962)
            attrs['WEIGHTS_0'] = self.add(weights.astype(np.float32), 5126, 'VEC4', 34962)
        # порядок вершин: лицевая сторона — против часовой (CCW); переворачиваем треугольники, смотрящие внутрь
        tri = idx.reshape(-1, 3).copy()
        P, Nn = pos.astype(np.float64), nrm.astype(np.float64)
        fn = np.cross(P[tri[:, 1]] - P[tri[:, 0]], P[tri[:, 2]] - P[tri[:, 0]])
        vn = Nn[tri[:, 0]] + Nn[tri[:, 1]] + Nn[tri[:, 2]]
        flip = (fn * vn).sum(axis=1) < 0
        tri[flip] = tri[flip][:, [0, 2, 1]]
        idx = tri.reshape(-1)
        ii = idx.astype(np.uint16 if idx.max() < 65535 else np.uint32)
        p = {'attributes': attrs, 'indices': self.add(ii.reshape(-1), 5123 if ii.dtype == np.uint16 else 5125, 'SCALAR', 34963), 'material': mat}
        self.meshes.append({'primitives': [p]})
        return len(self.meshes) - 1

    def save(self, path, scene_nodes):
        j = {'asset': {'version': '2.0', 'generator': 'FrameForge make_models.py'}, 'scene': 0, 'scenes': [{'nodes': scene_nodes}],
             'nodes': self.nodes, 'meshes': self.meshes, 'materials': self.mats, 'accessors': self.acc, 'bufferViews': self.views,
             'buffers': [{'byteLength': len(self.bin)}]}
        if self.skins: j['skins'] = self.skins
        if self.anims: j['animations'] = self.anims
        js = json.dumps(j, separators=(',', ':')).encode()
        js += b' ' * ((4 - len(js) % 4) % 4)
        b = bytes(self.bin) + b'\0' * ((4 - len(self.bin) % 4) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(b)))
            f.write(struct.pack('<II', len(js), 0x4E4F534A) + js)
            f.write(struct.pack('<II', len(b), 0x004E4942) + b)


def hexrgb(h):
    h = h.lstrip('#'); return [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]


def lin(c):  # sRGB → линейный цвет (glTF хранит baseColorFactor в линейном виде)
    return [x ** 2.2 for x in hexrgb(c)]


def cube(s=1.0):
    p, n, i = [], [], []
    for axis in range(3):
        for sign in (-1, 1):
            u, v = (axis + 1) % 3, (axis + 2) % 3
            for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                q = [0, 0, 0]; q[axis] = sign; q[u] = a; q[v] = b
                p.append([x * s * 0.5 for x in q]); nn = [0, 0, 0]; nn[axis] = sign; n.append(nn)
            k = len(p) - 4
            i += [k, k + 1, k + 2, k, k + 2, k + 3] if sign > 0 else [k, k + 2, k + 1, k, k + 3, k + 2]
    return np.array(p), np.array(n), np.array(i)


def sphere(r=0.5, lat=28, lon=48):
    p, n = [], []
    for a in range(lat + 1):
        th = math.pi * a / lat
        for b in range(lon + 1):
            ph = 2 * math.pi * b / lon
            d = [math.sin(th) * math.cos(ph), math.cos(th), math.sin(th) * math.sin(ph)]
            p.append([x * r for x in d]); n.append(d)
    i = []
    for a in range(lat):
        for b in range(lon):
            k = a * (lon + 1) + b
            i += [k, k + lon + 1, k + 1, k + 1, k + lon + 1, k + lon + 2]
    return np.array(p), np.array(n), np.array(i)


def torus(R=0.4, r=0.17, seg=56, tube=24):
    p, n = [], []
    for a in range(seg + 1):
        u = 2 * math.pi * a / seg
        for b in range(tube + 1):
            v = 2 * math.pi * b / tube
            cx, cz = math.cos(u), math.sin(u)
            p.append([(R + r * math.cos(v)) * cx, r * math.sin(v), (R + r * math.cos(v)) * cz])
            n.append([math.cos(v) * cx, math.sin(v), math.cos(v) * cz])
    i = []
    for a in range(seg):
        for b in range(tube):
            k = a * (tube + 1) + b
            i += [k, k + 1, k + tube + 1, k + 1, k + tube + 2, k + tube + 1]
    return np.array(p), np.array(n), np.array(i)


def cone(r=0.4, h=0.9, seg=48):
    p, n, i = [], [], []
    sl = math.hypot(r, h)
    for a in range(seg + 1):
        ph = 2 * math.pi * a / seg
        c, s = math.cos(ph), math.sin(ph)
        nn = [h / sl * c, r / sl, h / sl * s]
        p.append([0, h / 2, 0]); n.append(nn)
        p.append([r * c, -h / 2, r * s]); n.append(nn)
    for a in range(seg):
        k = a * 2
        i += [k, k + 3, k + 1]
    base = len(p)
    p.append([0, -h / 2, 0]); n.append([0, -1, 0])
    for a in range(seg + 1):
        ph = 2 * math.pi * a / seg
        p.append([r * math.cos(ph), -h / 2, r * math.sin(ph)]); n.append([0, -1, 0])
    for a in range(seg):
        i += [base, base + 1 + a, base + 2 + a]
    return np.array(p), np.array(n), np.array(i)


def cylinder(r=0.35, h=0.9, seg=48):
    p, n, i = [], [], []
    for a in range(seg + 1):
        ph = 2 * math.pi * a / seg
        c, s = math.cos(ph), math.sin(ph)
        p.append([r * c, h / 2, r * s]); n.append([c, 0, s])
        p.append([r * c, -h / 2, r * s]); n.append([c, 0, s])
    for a in range(seg):
        k = a * 2
        i += [k, k + 1, k + 2, k + 2, k + 1, k + 3]
    for sign in (1, -1):
        base = len(p)
        p.append([0, sign * h / 2, 0]); n.append([0, sign, 0])
        for a in range(seg + 1):
            ph = 2 * math.pi * a / seg
            p.append([r * math.cos(ph), sign * h / 2, r * math.sin(ph)]); n.append([0, sign, 0])
        for a in range(seg):
            i += [base, base + 2 + a, base + 1 + a] if sign > 0 else [base, base + 1 + a, base + 2 + a]
    return np.array(p), np.array(n), np.array(i)


def star(R=0.5, r=0.22, d=0.16):
    pts = []
    for k in range(10):
        a = math.pi / 2 + k * math.pi / 5
        rr = R if k % 2 == 0 else r
        pts.append([rr * math.cos(a), rr * math.sin(a)])
    p, n, i = [], [], []
    for z, nz in ((d / 2, 1), (-d / 2, -1)):
        base = len(p)
        p.append([0, 0, z]); n.append([0, 0, nz])
        for q in pts:
            p.append([q[0], q[1], z]); n.append([0, 0, nz])
        for k in range(10):
            a, b = base + 1 + k, base + 1 + (k + 1) % 10
            i += [base, a, b] if nz > 0 else [base, b, a]
    for k in range(10):
        a, b = pts[k], pts[(k + 1) % 10]
        e = np.array([b[0] - a[0], b[1] - a[1]]); nn = np.array([e[1], -e[0]]); nn = nn / (np.linalg.norm(nn) or 1)
        base = len(p)
        for q, z in ((a, d / 2), (b, d / 2), (b, -d / 2), (a, -d / 2)):
            p.append([q[0], q[1], z]); n.append([nn[0], nn[1], 0])
        i += [base, base + 2, base + 1, base, base + 3, base + 2]
    return np.array(p), np.array(n), np.array(i)


def quat_axis(ax, ang):
    s = math.sin(ang / 2)
    return [ax[0] * s, ax[1] * s, ax[2] * s, math.cos(ang / 2)]


def make_static(name, geom, color, metal=0.15, rough=0.45):
    g = Glb()
    m = g.mat(lin(color), metal, rough)
    g.nodes.append({'name': name, 'mesh': g.prim(*geom[:3], m)})
    g.save(os.path.join(OUT, name + '.glb'), [0])


def make_cube_spin():
    g = Glb()
    m = g.mat(lin('#ff7a45'), 0.1, 0.4)
    g.nodes.append({'name': 'Куб', 'mesh': g.prim(*cube(0.8), m)})
    T = np.linspace(0, 2, 9).astype(np.float32)
    ax = np.array((0.3, 1, 0.2)); ax /= np.linalg.norm(ax)
    rot = np.array([quat_axis(ax, 2 * math.pi * t / 2) for t in T], dtype=np.float32)
    pos = np.array([[0, 0.18 * abs(math.sin(math.pi * t)), 0] for t in T], dtype=np.float32)
    ti, ro, po = g.add(T, 5126, 'SCALAR', None, True), g.add(rot, 5126, 'VEC4'), g.add(pos, 5126, 'VEC3')
    g.anims.append({'name': 'Вращение и подскок', 'samplers': [{'input': ti, 'output': ro, 'interpolation': 'LINEAR'}, {'input': ti, 'output': po, 'interpolation': 'LINEAR'}],
                    'channels': [{'sampler': 0, 'target': {'node': 0, 'path': 'rotation'}}, {'sampler': 1, 'target': {'node': 0, 'path': 'translation'}}]})
    g.save(os.path.join(OUT, 'cube_spin.glb'), [0])


def make_snake():
    g = Glb()
    m = g.mat(lin('#3ecf8e'), 0.05, 0.35)
    rings, seg, length, rad, nj = 40, 20, 4.0, 0.28, 5
    pos, nrm, jnt, wgt = [], [], [], []
    for a in range(rings + 1):
        y = -length / 2 + length * a / rings
        taper = 0.55 + 0.45 * math.sin(math.pi * min(1, (a / rings) * 1.15 + 0.02))
        f = (y + length / 2) / length * (nj - 1)
        j0 = min(nj - 2, int(f)); w1 = f - j0
        for b in range(seg + 1):
            ph = 2 * math.pi * b / seg
            c, s = math.cos(ph), math.sin(ph)
            pos.append([rad * taper * c, y, rad * taper * s]); nrm.append([c, 0, s])
            jnt.append([j0, j0 + 1, 0, 0]); wgt.append([1 - w1, w1, 0, 0])
    idx = []
    for a in range(rings):
        for b in range(seg):
            k = a * (seg + 1) + b
            idx += [k, k + 1, k + seg + 1, k + 1, k + seg + 2, k + seg + 1]
    mesh = g.prim(np.array(pos), np.array(nrm), np.array(idx), m, np.array(jnt), np.array(wgt))
    # узлы: 0 — «тело» (mesh + skin), 1..5 — цепочка костей
    seg_len = length / (nj - 1)
    g.nodes.append({'name': 'Змейка', 'mesh': mesh, 'skin': 0})
    for k in range(nj):
        node = {'name': 'Кость %d' % k, 'translation': [0, -length / 2 if k == 0 else seg_len, 0]}
        if k < nj - 1: node['children'] = [len(g.nodes) + 1]
        g.nodes.append(node)
    joints = list(range(1, nj + 1))
    ibm = np.array([np.array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, length / 2 - k * seg_len, 0, 1], dtype=np.float32) for k in range(nj)])
    # матрица, обратная к позе привязки: смещение −(позиция кости)
    ibm = np.array([[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -(-length / 2 + k * seg_len), 0, 1] for k in range(nj)], dtype=np.float32)
    g.skins.append({'joints': joints, 'inverseBindMatrices': g.add(ibm, 5126, 'MAT4')})
    N = 17
    T = np.linspace(0, 2, N).astype(np.float32)
    ti = g.add(T, 5126, 'SCALAR', None, True)
    samplers, channels = [], []
    for k in range(nj):
        rot = np.array([quat_axis((0, 0, 1), 0.55 * math.sin(2 * math.pi * t / 2 - k * 0.9)) for t in T], dtype=np.float32)
        samplers.append({'input': ti, 'output': g.add(rot, 5126, 'VEC4'), 'interpolation': 'LINEAR'})
        channels.append({'sampler': k, 'target': {'node': joints[k], 'path': 'rotation'}})
    g.anims.append({'name': 'Извивание', 'samplers': samplers, 'channels': channels})
    g.save(os.path.join(OUT, 'snake.glb'), [0, 1])


items = [
    ('Куб', 'cube', cube(0.8), '#5b7cff'), ('Сфера', 'sphere', sphere(), '#ff5e7a'), ('Тор', 'torus', torus(), '#f2b24a'),
    ('Конус', 'cone', cone(), '#3ecf8e'), ('Цилиндр', 'cylinder', cylinder(), '#b36cff'), ('Звезда', 'star', star(), '#ffd24a'),
]
for ru, fn, geom, col in items:
    make_static(fn, geom, col, 0.2 if fn != 'star' else 0.5, 0.4 if fn != 'star' else 0.25)
make_cube_spin()
make_snake()

man_path = os.path.join(ROOT, 'assets', 'manifest.json')
man = json.load(open(man_path, encoding='utf-8'))
cat = {'id': 'model', 'name': '3D-модели', 'items': (
    [{'kind': 'model', 'name': ru, 'file': 'models/%s.glb' % fn, 'dur': 5} for ru, fn, _, _ in items]
    + [{'kind': 'model', 'name': 'Куб (анимация)', 'file': 'models/cube_spin.glb', 'dur': 4}, {'kind': 'model', 'name': 'Змейка (кости)', 'file': 'models/snake.glb', 'dur': 6}])}
man['categories'] = [c for c in man['categories'] if c['id'] != 'model']
# вставляем перед «Звуки», чтобы звуки остались последними
pos = next((k for k, c in enumerate(man['categories']) if c['id'] == 'sound'), len(man['categories']))
man['categories'].insert(pos, cat)
json.dump(man, open(man_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('OK: 3D-моделей', len(cat['items']), '→', OUT)
