#!/usr/bin/env python3
"""Makes renderer/land.json from world-atlas 2.0.2 countries-50m.json (Natural Earth, public domain).
Usage: map.py countries-50m.json land.json. Points are in hundredths of a degree, stored as steps."""
import json, sys
t = json.load(open(sys.argv[1])); sx, sy = t['transform']['scale']; tx, ty = t['transform']['translate']
arcs = []
for a in t['arcs']:
    x = y = 0; p = []
    for dx, dy in a: x += dx; y += dy; p.append((x * sx + tx, y * sy + ty))
    arcs.append(p)
line = lambda r: [q for i in r for q in (arcs[i] if i >= 0 else arcs[~i][::-1])]
def pack(p):
    o = []; a = b = 0
    for x, y in p:
        x, y = round(x * 100), round(y * 100)
        if o and (x, y) == (a, b): continue
        o += [x - a, y - b]; a, b = x, y
    return o
def polys(g):
    if g['type'] == 'GeometryCollection': return [p for q in g['geometries'] for p in polys(q)]
    return [g['arcs']] if g['type'] == 'Polygon' else g.get('arcs', [])
land = []
for poly in polys(t['objects']['land']):
    for ring in poly:
        p = line(ring); xs = [q[0] for q in p]; ys = [q[1] for q in p]
        if max(max(xs) - min(xs), max(ys) - min(ys)) < .08: continue
        r = pack(p)
        if len(r) >= 8: land.append(r)
use = {}
for g in t['objects']['countries']['geometries']:
    for poly in polys(g):
        for ring in poly:
            for i in ring: i = i if i >= 0 else ~i; use[i] = use.get(i, 0) + 1
border = [pack(arcs[i]) for i, n in use.items() if n > 1]
json.dump({'land': land, 'border': border}, open(sys.argv[2], 'w'), separators=(',', ':'))
print(len(land), 'shapes', len(border), 'borders')
