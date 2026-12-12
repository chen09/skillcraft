# Contributing

> `<skill_dir>` is the directory that contains `SKILL.md`. Quote it in the commands below if its path contains spaces.

Thanks for improving this skill.

## Scope

Contributions are welcome for:

- parsing accuracy
- output traceability
- OCR/visual robustness
- docs and onboarding quality

## Contribution rules

1. Keep `SKILL.md` concise. Put details in companion files.
2. Preserve output artifact contracts.
3. Do not silently skip failures; log impact.
4. Do not log absolute local paths, secrets, or full environment dumps in shared artifacts.
5. Preserve unique artifact naming for same-basename source files.
6. Update `CHANGELOG.md` and `VERSION` on meaningful changes.

## Recommended validation

1. Run:

```bash
python "<skill_dir>/scripts/smoke_test.py"
```

2. Run a small pipeline case:

```bash
python "<skill_dir>/scripts/run_pipeline.py" --input-path "<input_path>" --output-root "<output_root>"
```

3. Verify final outputs with [`checklist.md`](checklist.md).

4. Confirm failure signaling:

```bash
python "<skill_dir>/scripts/run_pipeline.py" --input-path "<missing_path>" --output-root "<output_root>"
```

Expected: non-zero exit with a clear error and no empty success artifact set.

## Conversion probes

When adding a probe that converts a sample file, put a non-ASCII marker in a data row (not only cell `A1`, which can be consumed as a table header) and decode the output as strict UTF-8. Also run it once with a stub that makes the converter dependency fail, and require the probe to report `failed`.
