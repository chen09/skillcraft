# Output Format Guide

Choose output format by content shape.

## Short image set

Use when the episode has a simple argument or one main takeaway.

Typical size: 3-6 images.

## Long image

Use when the user wants social sharing or a single scrollable report.

Always include:

- A short explainer, separate `00` page or combined with the first panel
- safe side margins
- preview image
- edge/crop check

Prepare panels from the evidence record before invoking the merger. Keep the generation route separate from the typesetting/assembly route: a locally assembled panel is not evidence of which model generated its illustration.

Use `scripts/make_long_report.py` with explicit ordered image paths. Pillow is optional when ImageMagick is installed. Specify the desired canvas and inner widths. The helper preserves aspect ratios and limits upscaling by default; use `--allow-upscale` only for a justified derivative. Preserve the native originals and record transforms with `--manifest`.

Use unique scratch directories and sequential final assembly. Do not share temporary page filenames across rendering jobs. Read the measured raster/text height to position the next block; estimated character counts can miss wrapped source captions. After the last image revision, regenerate embedded HTML, the long image and any ZIP together.

Use exact local typography for evidence text. A generated mood illustration alone is not an information panel. Inspect each panel as well as the final preview; `scripts/check_image_edges.py` is an optional Pillow-based diagnostic and may flag intentional full-bleed art. It does not distinguish text from illustration or prove that inner text is unclipped.

## PPT-style pages

Use when the content is for presentation, internal review, or step-by-step speaking.

Rules:

- One core point per page
- Avoid dense paragraphs
- Use comparison, conclusion, and recommendation pages
- Page count should follow content, not a fixed target

## Multiple chapters

Use when one long image would become too tall or visually crowded.

Example:

- Part 1: claims and sources
- Part 2: evidence and disputes
- Part 3: conclusion and recommendations
