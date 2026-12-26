#!/usr/bin/env python3
"""Extract paragraph, character and list styles from an Apple Pages template (.template / .pages)
into the JSON that the plugin's .docx writer uses to recreate the template's look.

Usage:
  uv run --with python-snappy python -I scripts/extract-template-styles.py "<template>" plugin/src/docx/template-styles.json

The .iwa format is undocumented protobuf; the field numbers below were reverse-engineered and checked
against Pages' own Word export.
"""
import json, struct, sys, zipfile

import snappy


def decompress(b: bytes) -> bytes:
    out, i = b'', 0
    while i < len(b):
        t = b[i]; n = int.from_bytes(b[i + 1:i + 4], 'little')
        chunk = b[i + 4:i + 4 + n]
        out += snappy.uncompress(chunk) if t == 0 else chunk
        i += 4 + n
    return out


def varint(b, i):
    r = s = 0
    while True:
        c = b[i]; i += 1; r |= (c & 0x7f) << s; s += 7
        if c < 0x80: return r, i


def parse(b):
    i, out = 0, []
    while i < len(b):
        k, i = varint(b, i); f, w = k >> 3, k & 7
        if w == 0: v, i = varint(b, i)
        elif w == 1: v = b[i:i + 8]; i += 8
        elif w == 5: v = b[i:i + 4]; i += 4
        elif w == 2: n, i = varint(b, i); v = b[i:i + n]; i += n
        else: raise ValueError('wire type')
        if f == 0: raise ValueError('field 0')
        out.append((f, w, v))
    return out


def fields(b):
    d = {}
    for f, w, v in parse(b): d.setdefault(f, []).append((w, v))
    return d


def f32(v): return struct.unpack('<f', v)[0]


def colour(b):
    d = fields(b)
    try:
        r, g, bl = (round(f32(d[k][0][1]) * 255) for k in (3, 4, 5))
        return '%02X%02X%02X' % (r, g, bl)
    except (KeyError, struct.error):
        return None


def objects(data):
    """Yields (id, type, payload) for each archived object in an .iwa stream."""
    i = 0
    while i < len(data):
        n, i = varint(data, i); info = parse(data[i:i + n]); i += n
        ident = next(v for f, w, v in info if f == 1)
        for f, w, v in info:
            if f != 2: continue
            mi = fields(v); typ = mi[1][0][1]; ln = mi[3][0][1]
            yield ident, typ, data[i:i + ln]
            i += ln


def font_family(ps):
    """'HelveticaNeue-Light' -> ('Helvetica Neue Light', set()); 'HelveticaNeue-BoldItalic' -> ('Helvetica Neue', {'bold','italic'})."""
    fam, _, face = ps.partition('-')
    spaced = ''
    for j, ch in enumerate(fam):
        if ch.isupper() and j and (fam[j - 1].islower()): spaced += ' '
        spaced += ch
    traits = set()
    if 'Bold' in face: traits.add('bold')
    if 'Italic' in face or 'Oblique' in face: traits.add('italic')
    for weight in ('UltraLight', 'Thin', 'Light', 'Medium', 'Heavy', 'Black'):
        if weight in face: spaced += ' ' + weight; break
    return spaced, traits


def char_props(b):
    d = fields(b); out = {}
    def num(k):
        return d[k][0][1] if k in d and d[k][0][0] == 0 else None
    if num(1) is not None: out['bold'] = bool(num(1))
    if num(2) is not None: out['italic'] = bool(num(2))
    if 3 in d: out['size'] = round(f32(d[3][0][1]), 2) if d[3][0][0] == 5 else d[3][0][1]
    if 5 in d:
        fam, traits = font_family(d[5][0][1].decode())
        out['font'] = fam
        for t in traits: out.setdefault(t, True)
    if 7 in d:
        c = colour(d[7][0][1])
        if c: out['color'] = c
    if num(11): out['underline'] = True
    if num(12): out['strike'] = True
    return out


def para_props(b):
    d = fields(b); out = {}
    if 10 in d: out['keepNext'] = bool(d[10][0][1])
    if 13 in d:
        sub = fields(d[13][0][1])
        if 2 in sub: out['lineMult'] = round(f32(sub[2][0][1]), 3)
    if 20 in d: out['spaceAfter'] = d[20][0][1] if d[20][0][0] == 0 else round(f32(d[20][0][1]), 2)
    if 21 in d: out['spaceBefore'] = d[21][0][1] if d[21][0][0] == 0 else round(f32(d[21][0][1]), 2)
    if 1 in d: out['align'] = {0: 'left', 1: 'right', 2: 'center', 3: 'both', 4: 'left'}.get(d[1][0][1], 'left')
    if 27 in d and d[27][0][1] < 10: out['outlineLevel'] = d[27][0][1]
    return out


NUM_FORMATS = {0: 'decimal', 1: 'decimal', 3: 'upperRoman', 4: 'lowerRoman', 9: 'upperLetter', 10: 'lowerLetter'}


def main(src, dst):
    with zipfile.ZipFile(src) as z:
        data = decompress(z.read('Index/DocumentStylesheet.iwa'))
    styles = {'source': src.rsplit('/', 1)[-1], 'paragraph': {}, 'character': {}, 'list': {}}
    for ident, typ, payload in objects(data):
        if typ not in (2021, 2022, 2023): continue
        top = fields(payload)
        sup = fields(top[1][0][1]) if 1 in top else {}
        name = sup[1][0][1].decode() if 1 in sup else ''
        if not name: continue
        if typ in (2021, 2022):
            entry = char_props(top[11][0][1]) if 11 in top else {}
            if typ == 2022 and 12 in top: entry.update(para_props(top[12][0][1]))
            styles['paragraph' if typ == 2022 else 'character'][name] = entry
        else:
            kinds = [v for w, v in top.get(11, [])]
            text_indent = [round(f32(v), 3) for w, v in top.get(12, [])]
            indent = [round(f32(v), 2) for w, v in top.get(13, [])]
            chars = [v.decode('utf-8', 'replace') for w, v in top.get(16, [])]
            fmts = [NUM_FORMATS.get(v, 'decimal') for w, v in top.get(15, [])]
            kind = {2: 'bullet', 3: 'number', 1: 'image'}.get(kinds[0] if kinds else 0, 'none')
            styles['list'][name] = {'kind': kind, 'chars': chars, 'formats': fmts,
                                    'indent': indent, 'textIndentEm': text_indent}
    with open(dst, 'w') as f:
        json.dump(styles, f, indent=1, ensure_ascii=False, sort_keys=True)
    print('%d paragraph, %d character, %d list styles -> %s' % (
        len(styles['paragraph']), len(styles['character']), len(styles['list']), dst))


if __name__ == '__main__':
    if len(sys.argv) != 3: sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
