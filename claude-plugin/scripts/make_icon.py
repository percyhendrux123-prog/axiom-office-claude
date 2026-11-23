"""Draw the Axiom Office listing icon: one node above three, joined by stone lines; the top node is the one brass mark.

Run with: env -u PYTHONPATH /usr/bin/python3 claude-plugin/scripts/make_icon.py
"""
import os
from PIL import Image, ImageDraw

SIZE = 1024
INK, STONE, BRASS = "#121316", "#F2EEE6", "#8C7350"
OUT = os.path.join(os.path.dirname(os.path.realpath(__file__)), "..", "office", ".claude-plugin", "icon.png")


def main():
    scale = 4  # draw large, then shrink for clean edges
    img = Image.new("RGB", (SIZE * scale, SIZE * scale), INK)
    d = ImageDraw.Draw(img)
    line = 14 * scale
    top = (SIZE // 2, 330)
    bottoms = [(SIZE // 2 - 270, 700), (SIZE // 2, 700), (SIZE // 2 + 270, 700)]
    # stone lines from the top node to each specialist (drawn first, so the nodes sit on them)
    for x, y in bottoms:
        d.line([(top[0] * scale, top[1] * scale), (x * scale, y * scale)], fill=STONE, width=line)
    # specialists: ink-filled rings with a stone outline
    r = 84
    for x, y in bottoms:
        box = [(x - r) * scale, (y - r) * scale, (x + r) * scale, (y + r) * scale]
        d.ellipse(box, fill=INK, outline=STONE, width=line)
    # the orchestrator: the one brass mark
    R = 104
    box = [(top[0] - R) * scale, (top[1] - R) * scale, (top[0] + R) * scale, (top[1] + R) * scale]
    d.ellipse(box, fill=BRASS)
    img = img.resize((SIZE, SIZE), Image.LANCZOS)
    img.save(OUT, optimize=True)
    print("wrote", os.path.relpath(OUT))


if __name__ == "__main__":
    main()
