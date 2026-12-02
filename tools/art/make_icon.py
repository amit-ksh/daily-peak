# App icon from a real gameplay screenshot (the home view at 390x780), so the icon
# is the actual in-game Wob and not a drawing of it.
#   npm run e2e  then  python tools/art/make_icon.py
import sys
from pathlib import Path

from PIL import Image

root = Path(__file__).resolve().parents[2]
shot = Path(sys.argv[1]) if len(sys.argv) > 1 else root / 'tools/e2e/shots/home-390x780.png'
img = Image.open(shot).convert('RGB')
w, h = img.size
# The home view centres the Wob in the area above the panel.
cx, cy, half = w // 2, int(h * 0.29), int(w * 0.33)
icon = img.crop((cx - half, cy - half, cx + half, cy + half)).resize((256, 256), Image.LANCZOS)
out = root / 'assets/icon.png'
out.parent.mkdir(exist_ok=True)
icon.save(out)
print(out, icon.size)
