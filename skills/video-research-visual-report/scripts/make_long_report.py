#!/usr/bin/env python3
"""Assemble accepted panels in order; preserve originals and record transforms."""
import argparse
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path


def colour(value):
    try:
        parts = tuple(int(x) for x in value.split(','))
        if len(parts) != 3 or any(x < 0 or x > 255 for x in parts):
            raise ValueError()
        return parts
    except ValueError:
        raise argparse.ArgumentTypeError('Expected three RGB values from 0 to 255')


def command(*args):
    result = subprocess.run([str(x) for x in args], capture_output=True, text=True)
    if result.returncode:
        raise ValueError(result.stderr.strip() or 'Image conversion failed')
    return result.stdout.strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('images', nargs='+', type=Path)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--canvas-width', type=int, default=1800)
    parser.add_argument('--inner-width', type=int, default=1480)
    parser.add_argument('--separator', type=int, default=34)
    parser.add_argument('--bg', type=colour, default=(246, 244, 238))
    parser.add_argument('--sep-color', type=colour, default=(226, 223, 214))
    parser.add_argument('--allow-upscale', action='store_true')
    parser.add_argument('--preview', type=Path)
    parser.add_argument('--preview-width', type=int, default=540)
    parser.add_argument('--manifest', type=Path)
    parser.add_argument('--max-pixels', type=int, default=120000000)
    args = parser.parse_args()
    try:
        if args.canvas_width < 1 or not 1 <= args.inner_width <= args.canvas_width:
            raise ValueError('Require canvas-width >= inner-width > 0')
        if args.separator < 0 or args.preview_width < 1 or args.max_pixels < 1:
            raise ValueError('Separator must be nonnegative; preview width and pixel limit must be positive')
        inputs = [p.expanduser().resolve(strict=True) for p in args.images]
        outputs = [p.expanduser().resolve() for p in (args.out, args.preview, args.manifest) if p is not None]
        if len(set(outputs)) != len(outputs) or set(inputs) & set(outputs):
            raise ValueError('Outputs must be distinct and cannot overwrite an input')
        formats = {'.png', '.jpg', '.jpeg', '.webp'}
        if args.out.suffix.lower() not in formats or (args.preview and args.preview.suffix.lower() not in formats):
            raise ValueError('Image output extension must be PNG, JPG or WebP')
        try:
            from PIL import Image
            backend = 'pillow'
        except ImportError:
            Image = None
            backend = 'imagemagick'
            if not shutil.which('magick'):
                raise ValueError('Use an environment with Pillow or ImageMagick; neither is available')
        sizes = []
        for path in inputs:
            if Image:
                with Image.open(path) as im:
                    if getattr(im, 'n_frames', 1) != 1:
                        raise ValueError('Use a single accepted still per panel: ' + str(path))
                    sizes.append(im.size)
            else:
                result = command('magick', 'identify', '-format', '%w %h\n', path).splitlines()
                if len(result) != 1:
                    raise ValueError('Use a single accepted still per panel: ' + str(path))
                sizes.append(tuple(map(int, result[0].split())))
        width = args.inner_width if args.allow_upscale else min(args.inner_width, min(w for w, h in sizes))
        heights = [max(1, round(h * width / w)) for w, h in sizes]
        total = sum(heights) + args.separator * (len(inputs) - 1)
        if total * args.canvas_width > args.max_pixels:
            raise ValueError('Long image exceeds max-pixels; split into chapters or reduce dimensions')
        for path in outputs:
            path.parent.mkdir(parents=True, exist_ok=True)
        transforms = []
        y, side = 0, (args.canvas_width - width) // 2
        with tempfile.TemporaryDirectory(prefix='long-report-', dir=str(args.out.parent)) as temporary:
            temp = Path(temporary)
            result = temp / ('long' + args.out.suffix.lower())
            if Image:
                canvas = Image.new('RGB', (args.canvas_width, total), args.sep_color)
                resampling = getattr(Image, 'Resampling', Image).LANCZOS
            else:
                pages = []
            for index, (path, original, height) in enumerate(zip(inputs, sizes, heights)):
                if Image:
                    with Image.open(path) as original_image:
                        rgba = original_image.convert('RGBA')
                        flattened = Image.new('RGBA', rgba.size, args.bg + (255,))
                        flattened.alpha_composite(rgba)
                        image = flattened.convert('RGB').resize((width, height), resampling)
                    page = Image.new('RGB', (args.canvas_width, height), args.bg)
                    page.paste(image, (side, 0))
                    canvas.paste(page, (0, y))
                else:
                    page = temp / ('%04d.miff' % index)
                    bg = 'rgb(%s)' % ','.join(map(str, args.bg))
                    command('magick', path, '-background', bg, '-alpha', 'remove', '-alpha', 'off', '-resize', '%sx%s!' % (width, height), '-gravity', 'center', '-extent', '%sx%s' % (args.canvas_width, height), page)
                    pages.append(page)
                    if index < len(inputs) - 1 and args.separator:
                        separator = temp / ('sep%04d.miff' % index)
                        command('magick', '-size', '%sx%s' % (args.canvas_width, args.separator), 'xc:rgb(%s)' % ','.join(map(str, args.sep_color)), separator)
                        pages.append(separator)
                transforms.append({'order': index, 'input': str(path), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'original_size': list(original), 'content_size': [width, height], 'offset': [side, y]})
                y += height + (args.separator if index < len(inputs) - 1 else 0)
            if Image:
                canvas.save(result, quality=92)
            else:
                command('magick', *pages, '-append', '-quality', '92', result)
            if args.preview:
                pw = min(args.preview_width, args.canvas_width)
                ph = max(1, round(total * pw / args.canvas_width))
                preview_result = temp / ('preview' + args.preview.suffix.lower())
                if Image:
                    canvas.resize((pw, ph), resampling).save(preview_result, quality=90)
                else:
                    command('magick', result, '-resize', '%sx%s!' % (pw, ph), '-quality', '90', preview_result)
                shutil.copyfile(preview_result, args.preview)
            shutil.copyfile(result, args.out)
        manifest = {'output': str(args.out.resolve()), 'size': [args.canvas_width, total], 'backend': backend, 'upscaling_allowed': args.allow_upscale, 'separator': args.separator, 'panels': transforms}
        if args.manifest:
            args.manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(json.dumps(manifest, ensure_ascii=False))
        return 0
    except (OSError, ValueError) as error:
        parser.exit(1, 'error: %s\n' % error)


if __name__ == '__main__':
    raise SystemExit(main())
