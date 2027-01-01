# Evidence record and reproducible checks

Keep `evidence.json` in the current report workspace, not inside the skill. Reuse it to drive the claim audit and panel citations. Store long source notes separately when useful.

## Minimal record

The following is a structural example, not a real finding. Replace the example URL and text with actually retrieved content.

```json
{
  "episode": {"title": "Programme title", "input": "audio.m4a", "transcript_status": "machine", "event_period": "2026-10-12/2026-10-16", "verified_at": "2026-10-18", "timezone": "Asia/Tokyo"},
  "sources": [
    {"id": "S01", "title": "Original source", "url": "https://example.org/document", "publisher": "Publisher", "published_at": "2026-10-16", "accessed_at": "2026-10-18", "type": "primary", "read_level": "section", "location": "Table 2"}
  ],
  "claims": [
    {"id": "C01", "speaker_statement": "The programme's material claim", "kind": "fact", "verdict": "partial", "finding": "Evidence supports only the specified period", "evidence": [{"source_id": "S01", "relation": "supports", "locator": "Table 2, row A", "note": "Explain the match and limitation"}]}
  ],
  "panels": [
    {"id": "01", "title": "One evidence-led conclusion", "claim_ids": ["C01"], "source_ids": ["S01"]}
  ],
  "generation": {"requested_route": "auto", "actual_route": "builtin-imagegen", "observed_model": "unknown", "model_verified": false, "alternative_authorized": false}
}
```

Use these fields:

- Source `type`: `primary`, `news`, `paper`, `report`, `commentary` or `community`. `read_level`: `search-only`, `abstract`, `section` or `full`. For papers, add `authors`, `version`, `review_status`, `method`, `sample`, `result`, `supports` and `limits` as appropriate. Record unknown dates explicitly rather than inventing them.
- Claim `kind`: `fact`, `quote`, `interpretation` or `prediction`. `verdict`: `confirmed`, `partial`, `contradicted`, `uncertain` or `not-testable`. Preserve attribution even when the claim itself is wrong.
- Evidence `relation`: `supports`, `contradicts` or `context`. Use a page, table, section, line or reliable timestamp as `locator`. Explain what the source actually establishes in `note`.
- For quantitative claims add `numeric_context` with `period`, `unit` and `basis`; include currency/denominator and source inputs when relevant. For a calculation add `calculation` with `formula`, `inputs` and `assumptions`.
- Put unresolved gaps in `finding`, not in a fabricated source. An inaccessible original can remain in the source inventory but cannot be the sole verifying evidence.
- Keep prompt paths, original image paths/hashes, observed product label and transformations in generation/panel provenance. Do not publish account identifiers or private browser details with the public report.
- Generation routes: `requested_route` is `auto` or `images2.5`; `actual_route` is `chatgpt-images25-browser`, `builtin-imagegen`, `other` or `none`. A verified model requires observed evidence, not a requested prompt label. For the named website route, follow its owning skill's product-label requirements.

## Run checks

```bash
python3 scripts/validate_evidence.py /absolute/report/evidence.json
python3 scripts/make_long_report.py \
  /absolute/report/00.png /absolute/report/01.png /absolute/report/02.png \
  --out /absolute/report/long.png --canvas-width 1080 --inner-width 960 \
  --preview /absolute/report/preview.jpg --manifest /absolute/report/long.manifest.json
```

Run from the skill directory or use absolute script paths. The merger needs Pillow or ImageMagick (`magick` on PATH); it does not install dependencies. Its manifest records input hashes, original/output dimensions, order and transforms. A dependency or validation error must remain visible.

The evidence validator catches broken IDs, missing citation locations, search-only confirmation, unsupported certainty, and an unauthorized Images 2.5 substitution. It does not authenticate documents, verify the prose against a source, perform OCR, prove research completeness or check image quality. Inspect those separately.
