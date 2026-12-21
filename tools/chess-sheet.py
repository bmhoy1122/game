#!/usr/bin/env python3
"""체스말 그림 한 장(마젠타 배경에 킹·퀸·비숍·나이트·룩·폰이 한 줄) → couple-chess/art/pieces.webp

  python3 tools/chess-sheet.py 원본.png [couple-chess/art/pieces.webp]

시트는 6칸 × 2줄(백, 흑), 칸 160×224. 말은 칸 아래 가운데에 서고 받침 한가운데가 (80, 193) 에 온다
— couple-chess/index.html 의 CW·CH·AX·AY 와 같아야 한다. 흑은 따로 그리지 않고 백을 어둡게 물들여 만든다
(두 색의 모양이 완전히 같아진다). 원본은 힉스필드(nano_banana_3)로 뽑았다. 프롬프트는 CLAUDE.md 9장 체스 항목.
"""
import sys
import numpy as np
from PIL import Image

CW, CH, AX, AY = 160, 224, 80, 193
KING_H = 198          # 킹 키(px). 나머지는 원본 비율대로
SQUASH = 0.9          # 세로로 살짝 눌러 통통하게 — 뒷칸을 덜 가린다
BASE_DROP = 0.11      # 받침 한가운데에서 그림 맨 아래까지 = 받침 너비 × 이 값


def key(im):
    """마젠타 정도(min(R,B) - G)로 알파를 만든다. 가장자리의 분홍 기운도 걷어낸다."""
    a = np.asarray(im.convert('RGB')).astype(np.float32)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    m = np.minimum(r, b) - g                       # 배경 ≈ 255, 말(크림색) ≈ 음수~작은 값
    alpha = np.clip((150 - m) / 90, 0, 1)
    # 반투명 가장자리: 마젠타가 섞인 만큼 R·B 를 G 쪽으로 끌어내린다
    spill = np.clip(m, 0, None)
    r2 = np.where(m > 0, r - spill, r)
    b2 = np.where(m > 0, b - spill, b)
    out = np.dstack([r2, g, b2, alpha * 255]).clip(0, 255).astype(np.uint8)
    return Image.fromarray(out, 'RGBA')


def split(rgba):
    """알파를 세로로 더해 빈 열로 말 여섯 개를 가른다."""
    al = np.asarray(rgba)[..., 3] > 40
    cols = al.sum(axis=0) > 3
    runs, start = [], None
    for x, on in enumerate(cols):
        if on and start is None:
            start = x
        if not on and start is not None:
            runs.append((start, x)); start = None
    if start is not None:
        runs.append((start, len(cols)))
    runs = [r for r in runs if r[1] - r[0] > 40]
    if len(runs) != 6:
        sys.exit(f'말이 6개가 아니라 {len(runs)}개로 갈렸어요: {runs}')
    out = []
    for x0, x1 in runs:
        rows = np.where(al[:, x0:x1].sum(axis=1) > 0)[0]
        out.append(rgba.crop((x0, rows[0], x1, rows[-1] + 1)))
    return out


def darken(im):
    """크림색 말 → 짙은 흑단. 밝기만 남기고 어두운 보랏빛 회색 계단에 다시 얹는다."""
    a = np.asarray(im).astype(np.float32)
    lum = (0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]) / 255
    t = np.clip((lum - 0.35) / 0.65, 0, 1) ** 1.6    # 크림색 대부분이 밝아서 대비를 벌린다
    lo, hi = np.array([20, 17, 26]), np.array([150, 142, 164])
    rgb = lo + (hi - lo) * t[..., None]
    return Image.fromarray(np.dstack([rgb, a[..., 3]]).clip(0, 255).astype(np.uint8), 'RGBA')


def main():
    src = sys.argv[1]
    dst = sys.argv[2] if len(sys.argv) > 2 else 'couple-chess/art/pieces.webp'
    pieces = split(key(Image.open(src)))
    k = KING_H / (pieces[0].height * SQUASH)
    sheet = Image.new('RGBA', (CW * 6, CH * 2), (0, 0, 0, 0))
    for i, p in enumerate(pieces):
        # 알파를 곱한 상태로 줄여야 가장자리에 어두운 테가 안 생긴다
        pm = np.asarray(p).astype(np.float32)
        pm[..., :3] *= pm[..., 3:4] / 255
        w, h = max(1, round(p.width * k)), max(1, round(p.height * k * SQUASH))
        small = np.asarray(Image.fromarray(pm.clip(0, 255).astype(np.uint8), 'RGBA').resize((w, h), Image.LANCZOS)).astype(np.float32)
        al = np.maximum(small[..., 3:4], 1)
        small[..., :3] = small[..., :3] * 255 / al
        q = Image.fromarray(small.clip(0, 255).astype(np.uint8), 'RGBA')
        if w > CW:
            sys.exit(f'{i}번 말이 칸보다 넓어요 ({w}px)')
        # 받침 너비 = 아래쪽 15% 구간의 가장 넓은 줄
        low = np.asarray(q)[int(h * 0.85):, :, 3] > 40
        xs = np.where(low.any(axis=0))[0]
        base_w, base_cx = xs[-1] - xs[0] + 1, (xs[0] + xs[-1]) / 2
        x = round(AX - base_cx)
        y = round(AY + base_w * BASE_DROP - h)
        if y < 0 or y + h > CH:
            sys.exit(f'{i}번 말이 칸을 벗어나요 (y={y}, h={h})')
        sheet.alpha_composite(q, (i * CW + x, y))
        sheet.alpha_composite(darken(q), (i * CW + x, CH + y))
    sheet.save(dst, 'WEBP', quality=90, method=6)
    print('saved', dst, sheet.size)


main()
