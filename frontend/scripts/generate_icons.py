"""Derive app icons from the approved master; never redraw or recolor the characters.
Requires Pillow. Run: python frontend/scripts/generate_icons.py
"""
from pathlib import Path
from collections import deque
from math import hypot
import json
from PIL import Image, ImageFilter

FRONTEND = Path(__file__).resolve().parents[1]
MASTER = FRONTEND / 'branding/PartySync_AppIcon_Approved_Master.png'
OUT = FRONTEND / 'public'
source = Image.open(MASTER).convert('RGB')
w, h = source.size
if w != h:
    raise ValueError('Approved master must be square')
pixels = source.load()
# Only the connected near-black canvas outside the rounded purple tile is filled.
# Purple outlines and every character pixel are kept intact.
mask = Image.new('L', source.size)
marked = mask.load()
queue = deque([(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)])
while queue:
    x, y = queue.popleft()
    if not (0 <= x < w and 0 <= y < h) or marked[x, y]:
        continue
    r, g, b = pixels[x, y]
    if max(r, g, b) > 35:
        continue
    marked[x, y] = 255
    queue.extend(((x-1,y),(x+1,y),(x,y-1),(x,y+1)))
# Cover the 1–2 pixel antialias fringe of that outer canvas only.
mask = mask.filter(ImageFilter.MaxFilter(5))
background = Image.new('RGB', source.size)
bg = background.load()
for y in range(h):
    # Sample the existing purple background on the same row, clear of character artwork.
    top, bottom = pixels[w // 2, 0], pixels[w // 2, h - 1]
    t = y / (h - 1)
    color = tuple(round(a * (1-t) + b * t) for a, b in zip(top, bottom))
    for x in range(w):
        bg[x, y] = color
square = Image.composite(background, source, mask)
(OUT / 'icons').mkdir(exist_ok=True)
for name, size in [('icon-192.png',192),('icon-512.png',512),('apple-touch-icon.png',180)]:
    square.resize((size,size),Image.Resampling.LANCZOS).save(OUT / 'icons' / name,optimize=True)
# The white/lilac/yellow character artwork contrasts with the purple background.
# Fit all of its visible details plus outline margin inside the central 80% safe circle.
radius = max(hypot(x-w/2,y-h/2) for y in range(h) for x in range(w) if pixels[x,y][1] >= 65)
scale = min(1.0, (512 * .385) / (radius + 24))
art_size = round(w * scale)
maskable = background.resize((512,512),Image.Resampling.LANCZOS)
art = square.resize((art_size,art_size),Image.Resampling.LANCZOS)
maskable.paste(art,((512-art_size)//2,(512-art_size)//2))
maskable.save(OUT / 'icons/maskable-512.png',optimize=True)
for size in [16,32]:
    square.resize((size,size),Image.Resampling.LANCZOS).save(OUT / ('favicon-'+str(size)+'.png'),optimize=True)
square.save(OUT / 'favicon.ico',sizes=[(16,16),(32,32),(48,48)])
print(json.dumps({'master':str(MASTER),'sourceSize':[w,h],'maskableArtworkSize':art_size,'safeRadius':204.8,'artworkRadiusWithMargin':round((radius+24)*scale,2),'cornerPixelsFilled':mask.histogram()[255]},indent=2))
