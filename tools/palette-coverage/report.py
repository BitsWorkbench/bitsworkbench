"""Read coverage.json (from coverage.mjs) and write report.md beside it.

Python's own parser lists what each solution uses: calls, attributes, constants
and language features. A use is a gap in an objective when it shows up in that
objective's grey Python blocks. Gaps are ranked by how many objectives have
them grey. Standard library only.

Usage: python3 tools/palette-coverage/report.py [<dir with coverage.json>] [--min N]
(the directory defaults to coverage.mjs's own default)
"""
import ast
import collections
import json
import os
import re
import sys
import tempfile

LANG = {
    ast.FunctionDef: 'def', ast.Return: 'return', ast.ClassDef: 'class', ast.Try: 'try/except',
    ast.With: 'with', ast.Lambda: 'lambda', ast.Global: 'global', ast.JoinedStr: 'f-string',
    ast.ListComp: 'list comprehension', ast.Dict: 'dict literal', ast.Tuple: 'tuple', ast.Slice: 'slice',
    ast.IfExp: 'conditional expression', ast.While: 'while', ast.For: 'for', ast.Subscript: 'index [i]',
    ast.AugAssign: 'augmented assign (+=)',
}
BINOP = {ast.FloorDiv: '// floor division', ast.Mod: '% modulo', ast.Pow: '** power', ast.BitAnd: 'bitwise &',
         ast.BitOr: 'bitwise |', ast.BitXor: 'bitwise ^', ast.LShift: '<< shift', ast.RShift: '>> shift'}
# How each language feature looks in a grey block's text.
LANG_GREY = {k: re.compile(v, re.M) for k, v in {
    'def': r'^\s*def ', 'return': r'^\s*return\b', 'class': r'^\s*class ', 'try/except': r'^\s*(try:|except)',
    'with': r'^\s*with ', 'lambda': r'\blambda\b', 'global': r'^\s*global ', 'f-string': r'\bf["\']',
    'list comprehension': r'\[[^\]]* for ', 'dict literal': r'\{', 'tuple': r',', 'slice': r'\[[^\]]*:[^\]]*\]',
    'conditional expression': r' if .* else ', 'while': r'^\s*while ', 'for': r'^\s*for ', 'index [i]': r'\w\[',
    'augmented assign (+=)': r'[-+*/]=', 'tuple unpacking': r'^\s*\w+\s*,\s*\w+.*=', 'docstring': r'^\s*("""|\'\'\')',
    '// floor division': r'//', '% modulo': r'%', '** power': r'\*\*', 'bitwise &': r'&', 'bitwise |': r'\|',
    'bitwise ^': r'\^', '<< shift': r'<<', '>> shift': r'>>',
}.items()}


def dotted(n):
    parts = []
    while isinstance(n, ast.Attribute):
        parts.append(n.attr)
        n = n.value
    if isinstance(n, ast.Name):
        parts.append(n.id)
        return '.'.join(reversed(parts))
    return None


def uses(src):
    """{(kind, name): sample line} for what the code uses."""
    try:
        tree = ast.parse(src)
    except SyntaxError:
        return {}
    lines = src.split('\n')
    line = lambda n: lines[n.lineno - 1].strip() if hasattr(n, 'lineno') else ''
    imported, local, assigned, of_class = set(), set(), set(), {}
    for n in ast.walk(tree):
        if isinstance(n, ast.Import):
            imported.update(a.asname or a.name.split('.')[0] for a in n.names)
        elif isinstance(n, ast.ImportFrom):
            imported.update(a.asname or a.name for a in n.names if a.name != '*')
        elif isinstance(n, (ast.FunctionDef, ast.ClassDef)):
            local.add(n.name)
        elif isinstance(n, ast.arg):
            assigned.add(n.arg)
        elif isinstance(n, (ast.Assign, ast.For, ast.comprehension, ast.withitem)):
            targets = n.targets if isinstance(n, ast.Assign) else [getattr(n, 'target', None) or getattr(n, 'optional_vars', None)]
            for t in targets:
                for nm in ast.walk(t) if t is not None else []:
                    if isinstance(nm, ast.Name):
                        assigned.add(nm.id)
            # `sm = StateMachine()`: sm's methods are counted as StateMachine's.
            if isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name) and isinstance(n.value, ast.Call):
                f = dotted(n.value.func)
                if f and f.split('.')[-1][:1].isupper():
                    of_class[n.targets[0].id] = f.split('.')[-1]
    found = collections.OrderedDict()
    called = set()
    for n in ast.walk(tree):
        t = type(n)
        if t in LANG:
            found.setdefault(('language', LANG[t]), line(n))
        if isinstance(n, ast.BinOp) and type(n.op) in BINOP:
            found.setdefault(('language', BINOP[type(n.op)]), line(n))
        if isinstance(n, ast.Assign) and any(isinstance(t, ast.Tuple) for t in n.targets):
            found.setdefault(('language', 'tuple unpacking'), line(n))
        if isinstance(n, ast.Expr) and isinstance(n.value, ast.Constant) and isinstance(n.value.value, str):
            found.setdefault(('language', 'docstring'), line(n))
        if isinstance(n, ast.Call):
            called.add(id(n.func))
            f = dotted(n.func)
            if not f or (f in local):
                continue
            head = f.split('.')[0]
            if '.' in f and head in of_class:
                f = of_class[head] + '.' + f.split('.', 1)[1]
            elif '.' in f and head in assigned and head not in imported:
                f = '<value>.' + f.split('.')[-1]
            found.setdefault(('call', f), line(n))
    for n in ast.walk(tree):
        if isinstance(n, ast.Attribute) and id(n) not in called and isinstance(n.ctx, ast.Load):
            f = dotted(n)
            if f and f.split('.')[0] not in assigned:
                found.setdefault(('attribute', f), line(n))
        elif isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load) and n.id.isupper() and len(n.id) > 1 and n.id not in assigned:
            found.setdefault(('constant', n.id), line(n))
    return found


def is_grey(kind, name, grey_text):
    if kind == 'language':
        pattern = LANG_GREY.get(name)
        return bool(pattern and pattern.search(grey_text))
    last = re.escape(name.split('.')[-1])
    return bool(re.search(r'(?<!\w)' + last + r'(?!\w)', grey_text))


def main():
    args = sys.argv[1:]
    least = 1
    if '--min' in args:
        i = args.index('--min')
        least = int(args[i + 1])
        del args[i:i + 2]
    out = args[0] if args else os.path.join(tempfile.gettempdir(), 'palette-coverage')
    data = json.load(open(os.path.join(out, 'coverage.json')))
    md = [f"# Palette coverage\n\nMade {data['made'][:10]} by tools/palette-coverage. "
          "An objective is taught in blocks when at most a quarter of its lines are grey Python blocks "
          "(src/learn/offer.js). Counts are objectives.\n"]
    for pack in data['packs']:
        coded = [o for o in pack['objectives'] if o['coded'] and 'error' not in o]
        titles = {o['mission']: o['missionTitle'] for o in pack['objectives']}
        taught = lambda objs: sum(1 for o in objs if o['share'] is not None and o['share'] <= 0.25)
        no_grey = sum(1 for o in coded if not o['grey'])
        md.append(f"## {pack['title']} ({pack['board']})\n")
        md.append(f"- Objectives with code: {len(coded)} of {len(pack['objectives'])}")
        md.append(f"- Taught in blocks: {taught(coded)}")
        md.append(f"- No grey block at all: {no_grey}\n")
        md.append('| Mission | Taught in blocks |\n|---|---|')
        by_mission = collections.OrderedDict()
        for o in coded:
            by_mission.setdefault(o['mission'], []).append(o)
        for m, objs in by_mission.items():
            md.append(f"| {m}. {titles[m]} | {taught(objs)} of {len(objs)} |")

        gaps = {}
        for o in coded:
            grey = '\n'.join(o['grey'])
            for (kind, name), sample in uses(o['solution']).items():
                g = gaps.setdefault((kind, name), dict(used=0, grey=[], sample='', missions=collections.Counter()))
                g['used'] += 1
                if is_grey(kind, name, grey):
                    g['grey'].append(f"{o['mission']}.{o['objective']}")
                    g['missions'][o['mission']] += 1
                    g['sample'] = g['sample'] or sample
        ranked = sorted(((k, g) for k, g in gaps.items() if len(g['grey']) >= least), key=lambda x: -len(x[1]['grey']))
        md.append('\n### Gaps, by objectives where it stays grey\n')
        md.append('| Kind | Used | Grey | Missions | Sample |\n|---|---|---|---|---|')
        for (kind, name), g in ranked:
            where = ', '.join(f"{titles[m]} {n}" for m, n in sorted(g['missions'].items()))
            sample = g['sample'][:90].replace('|', '\\|')
            md.append(f"| {kind} `{name}` | {g['used']} | {len(g['grey'])} | {where} | `{sample}` |")
        used = collections.Counter()
        for o in coded:
            used.update(o['types'].keys())
        unused = [b for b in pack['palette'] if not used[b] and b not in ('ocb_python', 'ocb_python_value')]
        md.append('\n### Palette blocks no objective uses\n')
        md.append(', '.join(f'`{b}`' for b in unused) or 'none')

        lost = [(o, g) for o in coded for g in o['goals'] if g['solution'] and not g['blocks']]
        md.append(f"\n### Code goals met by the solution but not by its blocks: {len(lost)} of {sum(len(o['goals']) for o in coded)}\n")
        for o, g in lost:
            md.append(f"- {o['mission']}.{o['objective']} {o['title']}: `{json.dumps(g['check'])[:160]}`")
        md.append('')
    with open(os.path.join(out, 'report.md'), 'w') as f:
        f.write('\n'.join(md) + '\n')
    print('wrote', os.path.join(out, 'report.md'))


if __name__ == '__main__':
    main()
