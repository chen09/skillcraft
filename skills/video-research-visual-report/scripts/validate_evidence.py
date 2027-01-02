#!/usr/bin/env python3
"""Validate an evidence record's references and declared provenance, not its truth."""
import argparse
import json
import sys
from pathlib import Path
from urllib.parse import urlparse


def validate(data):
    errors = []
    if not isinstance(data, dict):
        return ['Root must be an object']

    def index(name):
        rows = data.get(name, [])
        if not isinstance(rows, list):
            errors.append(name + ' must be an array')
            return {}
        result = {}
        for row in rows:
            if not isinstance(row, dict) or not isinstance(row.get('id'), str) or not row['id'].strip():
                errors.append(name + ': each item requires a nonempty string id')
                continue
            if row['id'] in result:
                errors.append(name + ': duplicate id ' + row['id'])
            result[row['id']] = row
        return result

    sources, claims, panels = (index(x) for x in ('sources', 'claims', 'panels'))
    if not claims:
        errors.append('No claims supplied')
    levels = {'search-only', 'abstract', 'section', 'full'}
    for sid, source in sources.items():
        url = urlparse(str(source.get('url', '')))
        if url.scheme not in ('http', 'https') or not url.netloc:
            errors.append(sid + ': original http(s) source URL required')
        for key in ('title', 'publisher', 'published_at', 'accessed_at', 'location'):
            if not str(source.get(key, '')).strip():
                errors.append(sid + ': missing ' + key)
        if source.get('read_level') not in levels:
            errors.append(sid + ': invalid read_level')
    for cid, claim in claims.items():
        kind, verdict = claim.get('kind'), claim.get('verdict')
        if kind not in {'fact', 'quote', 'interpretation', 'prediction'}:
            errors.append(cid + ': invalid kind')
        if verdict not in {'confirmed', 'partial', 'contradicted', 'uncertain', 'not-testable'}:
            errors.append(cid + ': invalid verdict')
        for key in ('speaker_statement', 'finding'):
            if not str(claim.get(key, '')).strip():
                errors.append(cid + ': missing ' + key)
        if kind == 'prediction' and verdict in {'confirmed', 'contradicted'}:
            errors.append(cid + ': future prediction cannot be a confirmed/contradicted outcome; split attributed statement from outcome')
        evidence = claim.get('evidence', [])
        if not isinstance(evidence, list):
            errors.append(cid + ': evidence must be an array')
            evidence = []
        read_relations = set()
        for item in evidence:
            if not isinstance(item, dict):
                errors.append(cid + ': evidence item must be an object')
                continue
            sid = item.get('source_id')
            source = sources.get(sid)
            if source is None:
                errors.append(cid + ': unknown source ' + str(sid))
            relation = item.get('relation')
            if relation not in {'supports', 'contradicts', 'context'}:
                errors.append(cid + ': invalid evidence relation')
            if not item.get('locator') or not item.get('note'):
                errors.append(cid + ': evidence locator and note required')
            if source and source.get('read_level') in {'abstract', 'section', 'full'}:
                read_relations.add(relation)
        required = {'confirmed': 'supports', 'partial': 'supports', 'contradicted': 'contradicts'}.get(verdict)
        if required and required not in read_relations:
            errors.append(cid + ': verdict needs opened evidence with relation ' + required)
        if 'numeric_context' in claim:
            context = claim['numeric_context']
            if not isinstance(context, dict) or any(not context.get(k) for k in ('period', 'unit', 'basis')):
                errors.append(cid + ': numeric_context requires period, unit and basis')
    for pid, panel in panels.items():
        if not isinstance(panel.get('claim_ids', []), list) or not isinstance(panel.get('source_ids', []), list):
            errors.append(pid + ': claim_ids and source_ids must be arrays')
            continue
        for cid in panel.get('claim_ids', []):
            if cid not in claims:
                errors.append(pid + ': unknown claim ' + str(cid))
        for sid in panel.get('source_ids', []):
            if sid not in sources:
                errors.append(pid + ': unknown source ' + str(sid))
        for cid in panel.get('claim_ids', []):
            for item in claims.get(cid, {}).get('evidence', []):
                if isinstance(item, dict) and item.get('relation') in {'supports', 'contradicts'} and item.get('source_id') not in panel.get('source_ids', []):
                    errors.append(pid + ': missing citation for ' + cid + ': ' + str(item.get('source_id')))
    generation = data.get('generation', {})
    if not isinstance(generation, dict):
        errors.append('generation must be an object')
    else:
        if generation.get('model_verified') and str(generation.get('observed_model', '')).strip().lower() in {'', 'unknown'}:
            errors.append('Verified model requires an observed product/model label')
        if generation.get('requested_route') == 'images2.5' and generation.get('actual_route') not in {'chatgpt-images25-browser', 'none'} and generation.get('alternative_authorized') is not True:
            errors.append('Images 2.5 substitution requires explicit alternative authorization')
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('record', type=Path)
    args = parser.parse_args()
    try:
        errors = validate(json.loads(args.record.read_text(encoding='utf-8')))
    except (OSError, ValueError, TypeError) as error:
        errors = [str(error)]
    if errors:
        print('\n'.join('ERROR: ' + x for x in errors), file=sys.stderr)
        return 1
    print('Evidence structure and declared provenance: OK. Source truth and visual QA require review.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
