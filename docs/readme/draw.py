"""Draws the pictures of the README and the profile page, each for GitHub's dark and light look.

    pip install fonttools brotli uharfbuzz
    python3 docs/readme/draw.py

GitHub shows an SVG without fonts, so every word is drawn as an outline from the fonts in src/ui/fonts.
Colours come from src/ui/tokens.css (see docs/BRAND.md). Nothing here is part of the app.
"""
import io
import re
from pathlib import Path

import uharfbuzz as hb
from fontTools.ttLib import TTFont

HERE = Path(__file__).resolve().parent
UI = HERE.parents[1] / "src" / "ui"

NIGHT = dict(bg="#080d1a", surface="#0d1426", raised="#121b31", inset="#050914", line="#1c2742", line2="#2c3a5c",
             text="#e8edf7", text2="#a9b6cf", text3="#8391ad", brass="#d8b46a", fill="#d8b46a", star="#bcd0f0",
             go="#3dd598", pause="#ff8f40", finish="#9da5ff", stop="#f4587c", on="#06101f", full="logo-full.svg")
DAY = dict(bg="#f3eee2", surface="#fbf8f0", raised="#f4efe3", inset="#ece5d5", line="#ddd4c0", line2="#bfb49b",
           text="#0e1a33", text2="#414c66", text3="#596276", brass="#7d580c", fill="#b08422", star="#1f3f7a",
           go="#0a6e46", pause="#a04506", finish="#4a40a8", stop="#a81846", on="#fffdf7", full="logo-full-day.svg")


def load(name):
    font = TTFont(UI / "fonts" / name)
    font.flavor = None
    data = io.BytesIO()
    font.save(data)
    return hb.Face(data.getvalue())


FACES = {"inter": load("InterVariable.woff2"), "brand": load("Michroma-Regular.ttf"), "mono": load("JetBrainsMono-Medium.woff2")}
FONTS = {}


def num(v):
    return f"{v:.1f}".rstrip("0").rstrip(".") if "." in f"{v:.1f}" else f"{v:.1f}"


def outline(text, size, face="inter", weight=400):
    """The outline of a line of text that starts at 0,0, and its width."""
    font = FONTS.get((face, weight))
    if not font:
        font = hb.Font(FACES[face])
        if face == "inter":
            font.set_variations({"wght": weight, "opsz": 32 if weight >= 600 else 20})
        FONTS[(face, weight)] = font
    k = size / FACES[face].upem
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"kern": True})
    out, x = [], 0

    def at(px, py):
        return f"{num((x + px) * k)} {num(-py * k)}"

    pen = hb.DrawFuncs()
    pen.set_move_to_func(lambda a, b, c: c.append(f"M{at(a, b)}"))
    pen.set_line_to_func(lambda a, b, c: c.append(f"L{at(a, b)}"))
    pen.set_quadratic_to_func(lambda a, b, p, q, c: c.append(f"Q{at(a, b)} {at(p, q)}"))
    pen.set_cubic_to_func(lambda a, b, p, q, r, s, c: c.append(f"C{at(a, b)} {at(p, q)} {at(r, s)}"))
    pen.set_close_path_func(lambda c: c.append("Z"))
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        font.draw_glyph(info.codepoint, pen, out)
        x += pos.x_advance
    return "".join(out), x * k


def text(x, y, words, size, fill, face="inter", weight=400, anchor="start", extra=""):
    d, width = outline(words, size, face, weight)
    x -= {"start": 0, "middle": width / 2, "end": width}[anchor]
    return f'<path transform="translate({num(x)} {num(y)})" fill="{fill}" d="{d}"{extra}/>'


def rect(x, y, w, h, r, fill, stroke="none", width=1.5, extra=""):
    return f'<rect x="{num(x)}" y="{num(y)}" width="{num(w)}" height="{num(h)}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{width}"{extra}/>'


def logo(c, x, y, height, name=None):
    svg = (UI / "brand" / (name or c["full"])).read_text(encoding="utf8").strip()
    box = [float(v) for v in re.search(r'viewBox="([^"]+)"', svg)[1].split()]
    svg = re.sub(r"\bcut\d+\b", f"cut{int(x)}", svg)
    svg = re.sub(r' (role|aria-label)="[^"]*"', "", svg, count=2)
    return svg.replace("<svg ", f'<svg x="{x}" y="{y}" width="{num(box[2] * height / box[3])}" height="{height}" ', 1)


def sky(c, w, h, cx, cy):
    """The faint chart behind everything: a graticule and declination circles."""
    out = [rect(1, 1, w - 2, h - 2, 18, c["bg"], c["line2"])]
    out.append(f'<g fill="none" stroke="{c["line"]}" stroke-width="1" clip-path="url(#card)">')
    out += [f'<path d="M{x} 0V{h}"/>' for x in range(80, w, 80)]
    out += [f'<path d="M0 {y}H{w}"/>' for y in range(80, h, 80)]
    out += [f'<circle cx="{cx}" cy="{cy}" r="{r}"/>' for r in (170, 250, 340)]
    out.append("</g>")
    return "".join(out)


def page(name, w, h, title, desc, draw, style=""):
    for look, c in (("night", NIGHT), ("day", DAY)):
        body = draw(c)
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="t d">'
               f'<title id="t">{title}</title><desc id="d">{desc}</desc>'
               f'<defs><clipPath id="card"><rect x="1" y="1" width="{w - 2}" height="{h - 2}" rx="18"/></clipPath></defs>'
               + (f"<style>{style(c) if callable(style) else style}</style>" if style else "") + body + "</svg>\n")
        path = HERE / f"{name}-{look}.svg"
        path.write_text(svg, encoding="utf8", newline="\n")
        print(path.name, f"{len(svg) / 1024:.0f} KB")


# --- the header -------------------------------------------------------------------------------------------------------

def header(lines, sub):
    def draw(c):
        w, h, cx, cy = 1280, 400, 1020, 214
        out = [sky(c, w, h, cx, cy), logo(c, 72, 58, 72)]
        for i, line in enumerate(lines):
            out.append(text(72, 208 + i * 60, line, 50, c["text"], weight=650))
        for i, line in enumerate(sub):
            out.append(text(72, 318 + i * 34, line, 24, c["text2"]))
        out.append('<g clip-path="url(#card)">')
        for r, secs, size, tone in ((170, 60, 6, "star"), (250, 95, 5, "fill"), (340, 140, 4, "star")):
            start = {170: 205, 250: 160, 340: 188}[r]
            out.append(f'<g class="turn" style="animation-duration:{secs}s"><circle cx="{cx + r}" cy="{cy}" r="{size}" fill="{c[tone]}" transform="rotate({start} {cx} {cy})"/></g>')
        out.append("</g>")
        out.append(f'<circle cx="{cx}" cy="{cy}" r="128" fill="{c["surface"]}" stroke="{c["line2"]}" stroke-width="1.5"/>')
        out.append(logo(c, cx - 84, cy - 90, 168, "logo-mark-day.svg" if c is DAY else "logo-mark.svg"))
        return "".join(out)
    style = ".turn{transform-origin:1020px 214px;animation:turn 60s linear infinite}@keyframes turn{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.turn{animation:none}}"
    return draw, style


# --- the owner switch, moving -----------------------------------------------------------------------------------------

ANSWER = ["A lighthouse keeper once found that", "the light had learned to talk. It asked", "small things at first: what the ships", "carried, and why the gulls were angry."]
LOOP, STOP_AT, GO_ON, DONE = 14.0, 4.2, 7.6, 12.0      # seconds: writing, paused, writing again, finished
SIGNS = {
    "open": "M-7-9 10 0-7 9Z",
    "pause": "M-8-9h5V9h-5ZM3-9h5V9H3Z",
    "finish": "M-9-9 5 0-9 9ZM6-9h4V9H6Z",
    "stop": "M-8-8H8V8H-8Z",
}


def pct(seconds):
    return f"{seconds / LOOP * 100:.2f}%"


def switch_style(c):
    a, b = pct(STOP_AT), pct(GO_ON)
    e = pct(STOP_AT + .01), pct(GO_ON + .01)
    words = sum(len(line.split()) for line in ANSWER)
    cut = 14
    out = [f".a,.p,.o,.m{{animation:{LOOP}s linear infinite}}.p{{opacity:0}}",
           f"@keyframes o{{0%,{a}{{opacity:1}}{e[0]},{b}{{opacity:0}}{e[1]},100%{{opacity:1}}}}.o{{animation-name:o}}",
           f"@keyframes p{{0%,{a}{{opacity:0}}{e[0]},{b}{{opacity:1}}{e[1]},100%{{opacity:0}}}}.p{{animation-name:p}}",
           f"@keyframes m{{0%,{a}{{stroke-dashoffset:0}}{pct(STOP_AT + .7)},{b}{{stroke-dashoffset:100}}{pct(GO_ON + .9)},100%{{stroke-dashoffset:0}}}}.m{{stroke-dasharray:100 200;animation-name:m}}"]
    for i in range(words):
        t = .3 + i * (STOP_AT - .5) / cut if i < cut else GO_ON + 1 + (i - cut) * (DONE - GO_ON - 1.2) / (words - cut)
        out.append(f"@keyframes w{i}{{0%,{pct(t)}{{opacity:0}}{pct(t + .01)},98%{{opacity:1}}100%{{opacity:0}}}}.w{i}{{animation-name:w{i}}}")
    out.append("@media(prefers-reduced-motion:reduce){.a,.p,.o,.m{animation:none}}")
    return "".join(out)


def switch(c):
    w, h = 1280, 400
    out = [sky(c, w, h, 214, 214)]
    # the memory dial, a 220 degree arc like the one on the Dashboard
    arc = "M92.2 258.3A129.6 129.6 0 1 1 335.8 258.3"
    out.append(f'<path d="{arc}" fill="none" stroke="{c["inset"]}" stroke-width="28"/><path d="{arc}" fill="none" stroke="{c["line2"]}" stroke-width="28" stroke-dasharray="1.5 40"/>')
    out.append(f'<path class="m" d="{arc}" pathLength="160" fill="none" stroke="{c["fill"]}" stroke-width="28"/>')
    for cls, big, small, tone in (("o", "In use", "Writing an answer", "text"), ("p", "Free", "The place is kept", "text")):
        out.append(f'<g class="{cls}">' + text(214, 226, big, 38, c[tone], weight=650, anchor="middle") + text(214, 256, small, 19, c["text2"], anchor="middle") + "</g>")
    out.append(text(214, 332, "GRAPHICS CARD MEMORY", 17, c["text3"], weight=650, anchor="middle"))
    # the four keys
    x0, y0, kw, kh, gap = 408, 60, 192, 88, 12
    keys = [("open", "Open", "Carry on", "go"), ("pause", "Pause", "Stop now", "pause"), ("finish", "Finish", "End, then hold", "finish"), ("stop", "Stop", "End all work", "stop")]
    out.append(rect(x0 - 12, y0 - 12, 4 * kw + 3 * gap + 24, kh + 24, 16, c["inset"], c["line2"]))

    def key(i, on):
        sign, name, note, tone = keys[i]
        x = x0 + i * (kw + gap)
        fill, ink, ink2, mark = (c[tone], c["on"], c["on"], c["on"]) if on else (c["surface"], c["text"], c["text2"], c[tone])
        return (rect(x, y0, kw, kh, 10, fill, c[tone] if on else c["line"]) + f'<path transform="translate({x + 32} {y0 + 45})" d="{SIGNS[sign]}" fill="{mark}"/>'
                + text(x + 58, y0 + 40, name, 21, ink, weight=650) + text(x + 58, y0 + 65, note, 17, ink2))
    out += [key(i, False) for i in range(4)]
    out.append(f'<g class="o">{key(0, True)}</g><g class="p">{key(1, True)}</g>')
    # the answer, word by word
    out.append(rect(396, 178, 828, 176, 14, c["surface"], c["line"]))
    out.append(rect(396, 192, 4, 148, 2, c["fill"]))
    i = 0
    for n, line in enumerate(ANSWER):
        x = 428
        for word in line.split():
            out.append(text(x, 222 + n * 36, word, 24, c["text"], extra=f' class="a w{i}"'))
            x += outline(word + " ", 24)[1]
            i += 1
    out.append(f'<g class="p">{text(1198, 330, "Paused at this word", 18, c["pause"], weight=650, anchor="end")}</g>')
    return "".join(out)


# --- how Atlas works --------------------------------------------------------------------------------------------------

ICONS = {      # 24 unit grid, round strokes
    "you": "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c1-4.5 4-6 8-6s7 1.500 8 6",
    "people": "M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM2.500 20c.7-4 3-5.500 6.500-5.500s5.800 1.500 6.500 5.500M16 4.500a3.500 3.500 0 0 1 0 6.200M17.500 14.800c2.300.6 3.500 2.200 4 5.200",
    "pcs": "M3 5h12v9H3ZM6 18h6M9 14v4M18 8h3v12h-6v-3",
    "chat": "M4 5h16v11H11l-4.500 4v-4H4Z",
    "picture": "M4 5h16v14H4ZM4 16l5-5 4 4 2.500-2.500L20 17M15.500 9.500h.01",
    "video": "M3 6h12v12H3ZM15 10.500l6-3.500v10l-6-3.500",
    "ask": "M12 3 20 6v6c0 4.500-3.200 7.500-8 9-4.800-1.500-8-4.500-8-9V6ZM8.500 12l2.500 2.500 4.500-5",
    "list": "M9 6h11M9 12h11M9 18h11M4 6l1 1 1.500-2M4 12l1 1 1.500-2M4 18l1 1 1.500-2",
    "lock": "M6 11h12v9H6ZM8.500 11V8a3.500 3.500 0 0 1 7 0v3M12 14.500v2",
    "turn": "M19.500 12a7.500 7.500 0 1 1-2.300-5.400M19.500 3.500v4h-4",
    "card": "M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM9 13.500V21l3-2 3 2v-7.500M10 9l1.500 1.500L14 8",
}


def icon(name, x, y, size, stroke):
    return f'<path transform="translate({num(x)} {num(y)}) scale({num(size / 24)})" d="{ICONS[name]}" fill="none" stroke="{stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'


def box(c, x, y, w, h, sign, name, notes, tone="brass", edge="line2"):
    out = rect(x, y, w, h, 12, c["surface"], c[edge]) + icon(sign, x + 20, y + 20, 32, c[tone]) + text(x + 66, y + 40, name, 22, c["text"], weight=650)
    return out + "".join(text(x + 66, y + 66 + i * 24, n, 18, c["text2"]) for i, n in enumerate(notes))


def works(c):
    w, h = 1280, 560
    out = [sky(c, w, h, 640, 250)]
    heads = ((196, "WHO ASKS"), (640, "ATLAS DECIDES"), (1084, "WHAT RUNS"))
    out += [text(x, 56, t, 17, c["brass"], weight=650, anchor="middle") for x, t in heads]
    left = [("you", "You", ["Your work goes first"]), ("people", "Family and friends", ["Invited with a one-time code"]), ("pcs", "Your linked PCs", ["Share models and work"])]
    right = [("chat", "Text models", ["Questions, writing and code"]), ("picture", "Picture models", ["Described in your words"]), ("video", "Video models", ["Short, without sound"])]
    ys = [86, 200, 314]
    lines, moving = [], []
    for y, l, r in zip(ys, left, right):
        out += [box(c, 40, y, 316, 92, *l), box(c, 924, y, 316, 92, *r)]
        m = y + 46
        lines += [f"M356 {m}C420 {m} 420 246 484 246", f"M796 246C860 246 860 {m} 924 {m}"]
    out += [f'<path d="{d}" fill="none" stroke="{c["line2"]}" stroke-width="2.500"/>' for d in lines]
    out += [f'<path class="go" d="{d}" pathLength="100" fill="none" stroke="{c["go"]}" stroke-width="2.500" stroke-linecap="round" style="animation-delay:{(i % 2) * .9 + (i // 2) * .7:.1f}s"/>' for i, d in enumerate(lines)]
    out.append(rect(484, 86, 312, 320, 16, c["raised"], c["fill"], 2))
    out.append(logo(c, 608, 104, 64, "logo-mark-day.svg" if c is DAY else "logo-mark.svg"))
    out.append(text(640, 206, "One queue, one card", 24, c["text"], weight=650, anchor="middle"))
    for i, t in enumerate(["Measures free graphics memory", "Picks a model and says why", "Lets big models take turns"]):
        out.append(text(640, 240 + i * 27, t, 18, c["text2"], anchor="middle"))
    out.append(rect(504, 322, 272, 64, 10, c["inset"], c["line2"]))
    for i, (sign, tone) in enumerate((("open", "go"), ("pause", "pause"), ("finish", "finish"), ("stop", "stop"))):
        out.append(f'<path transform="translate({545 + i * 64} 344) scale(.95)" d="{SIGNS[sign]}" fill="{c[tone]}"/>')
    out.append(text(640, 376, "You hold the switch", 16, c["text2"], anchor="middle"))
    out.append(rect(40, 438, 1200, 86, 12, c["surface"], c["line2"]))
    out.append(icon("ask", 62, 463, 36, c["go"]))
    out.append(text(118, 476, "Atlas asks you first", 22, c["text"], weight=650))
    out.append(text(118, 503, "before a model changes a file, runs a command or uses the internet. You can allow more, folder by folder.", 18, c["text2"]))
    return "".join(out)


FLOW = ".go{stroke-dasharray:9 200;stroke-dashoffset:9;animation:go 3.6s linear infinite both}@keyframes go{0%{stroke-dashoffset:9}45%,100%{stroke-dashoffset:-101}}@media(prefers-reduced-motion:reduce){.go{animation:none}}"


def proof(c):
    w, h = 1280, 250
    out = [sky(c, w, h, 640, 125)]
    steps = [("list", "1  Agree", ["You and Atlas write", "down what done means"]), ("lock", "2  Seal", ["A model writes an exam,", "fixed before work begins"]),
             ("turn", "3  Try", ["Each try is opened in", "a closed test room"]), ("card", "4  Card", ["It says what was checked", "and what was not"])]
    for i, (sign, name, notes) in enumerate(steps):
        x = 36 + i * 307
        out.append(rect(x, 38, 286, 174, 14, c["surface"], c["fill"] if i == 3 else c["line2"]))
        out.append(icon(sign, x + 22, 58, 40, c["brass"]))
        out.append(text(x + 76, 87, name, 24, c["text"], weight=650))
        out += [text(x + 24, 140 + n * 28, t, 20, c["text2"]) for n, t in enumerate(notes)]
        if i < 3:
            out.append(f'<path d="M{x + 291} 118l8 7-8 7" fill="none" stroke="{c["brass"]}" stroke-width="2.500" stroke-linecap="round" stroke-linejoin="round"/>')
    return "".join(out)


if __name__ == "__main__":
    draw, style = header(["Your own AI,", "on your own computer"], ["Ask questions, make pictures, or hand a model", "a whole project. You always keep the switch."])
    page("header", 1280, 400, "Atlas AI Command", "Your own AI, on your own computer. Ask questions, make pictures, or hand a model a whole project. You always keep the switch.", draw, style)
    draw, style = header(["We build software that", "runs on your computer"], ["NightCurrent Labs makes Atlas AI Command:", "free, open source, and yours to switch off."])
    page("profile", 1280, 400, "NightCurrent Labs", "We build software that runs on your computer. NightCurrent Labs makes Atlas AI Command: free, open source, and yours to switch off.", draw, style)
    page("switch", 1280, 400, "The owner switch", "Atlas writes an answer. Pause stops it at a word and empties the graphics card memory. Open carries on from the same word.", switch, switch_style)
    page("how-it-works", 1280, 560, "How Atlas works", "You, people you invited and your linked PCs ask. Atlas measures the graphics card, picks a model and says why. Text, picture and video models run. Atlas asks you before a model changes a file, runs a command or uses the internet.", works, FLOW)
    page("proof", 1280, 250, "How Proof works", "Agree on what done means, seal an exam, try until one passes, and get a card that says what was checked and what was not.", proof)
