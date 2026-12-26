"""
Programs for tests/typed-canvas.mjs, and what must hold after any edit on the canvas.

  python3 typed-canvas.py make <seed> <count>   prints [{board, text}]
  python3 typed-canvas.py judge                 reads [{before, after, python, was, ...}], prints what is wrong: [[n, why]]

It does not say what an edit should give, only what no edit may do to the lines
the student did not touch. Every statement holds a number of its own (4k + 1,
over 1000), so that a line is known by it before and after:

- the program is Python still (unless the student is halfway through typing some);
- each untouched line is there once, with the words it had;
- each name on it means the same variable, function, import or builtin, and no two become one;
- a name a block writes that the student did not choose is never one the program uses for something.
"""
import ast
import builtins
import json
import random
import re
import sys
import warnings

R = random.Random()
warnings.simplefilter('ignore', SyntaxWarning)
KNOWN = {
    'math': {'floor', 'sqrt', 'ceil', 'pi', 'fabs', 'log', 'exp', 'sin', 'cos', 'tan', 'trunc', 'e', 'inf', 'asin', 'acos', 'atan', 'atan2', 'degrees', 'radians', 'pow', 'log10', 'isclose', 'fmod'},
    'time': {'sleep', 'time', 'monotonic', 'sleep_ms', 'ticks_ms', 'ticks_diff'},
    'random': {'randint', 'random', 'choice', 'uniform', 'randrange', 'shuffle', 'seed'},
    'config': {'speed', 'limit'},
    'state_machine': {'StateMachine'},
}


# ------------------------------------------------------------------ programs

class Program:
    """A short program whose names are the ones blocks trip over: a loop's `i`, a module's, a builtin's, accents, capitals."""

    def __init__(self):
        self.last = 1001
        self.names = R.sample(['i', 'a', 'b', 'B', 'speed', 'list', 'tamaño', 'time', 'random', 'sleep2', 'k', 'item'], 4)
        top = []
        self.board = R.choice(['codebot', 'codex', 'codeair'])
        # (Its states and tasks are functions with a block of their own.)
        states = R.choice([['begin'], ['begin', 'land']]) if self.board == 'codeair' and R.random() < 0.7 else []
        self.sleep = R.choice(['sleep', 'time.sleep'])
        if self.sleep == 'time.sleep' and 'time' in self.names:
            self.sleep = 'sleep'
        top.append('from time import sleep' if self.sleep == 'sleep' else 'import time')
        self.randint = None
        if 'random' not in self.names and R.random() < 0.5:
            top.append('import random')
            self.randint = 'random.randint'
        if R.random() < 0.4:
            top.append('from math import floor')
        self.floor = 'floor' if 'from math import floor' in top else 'abs'
        if R.random() < 0.3 and 'speed' not in self.names:
            top.append('from config import speed')
        if states:
            top.append('from state_machine import StateMachine')
        self.functions = []
        parts = [f'{name} = {self.n()}' for name in self.names]
        for name in states:
            given = 'sm, event_type, event_data, st_time'
            own = R.choice([[], [], [f'global {self.names[2]}', f'{self.names[2]} = {self.n()}'], [f'{self.names[2]} = {self.n()}']])
            body = [*own, R.choice([f'if event_type == "enter":\n    {self.statement(2)}', f'print(st_time, {self.n()})', self.statement(1)]), *R.choice([[], [f'sm.next_state({R.choice(states)}, {self.n()})'], [self.statement(1)]])]
            parts.append(f'def {name}({given}):\n    ' + '\n'.join(body).replace('\n', '\n    '))
        if states and R.random() < 0.5:
            parts.append(f'def tick():\n    ' + self.statement(1).replace('\n', '\n    '))
            self.task = [f'sm.add_task(tick, {self.n()})']
        else:
            self.task = []
        for name in R.sample(['go', 'jump', 'floor2'], R.randint(0, 2)):
            given = R.choice(['', 'n', self.names[0], 'n, ' + self.names[1]])
            body = [self.statement(1, given)] + ([self.statement(1, given)] if R.random() < 0.5 else [])
            own = [f'{self.names[2]} = {self.n()}'] if R.random() < 0.3 else [f'global {self.names[2]}', f'{self.names[2]} = {self.n()}'] if R.random() < 0.3 else []
            back = [f'return {self.names[3]} + {self.n()}'] if R.random() < 0.3 else []
            text = '\n'.join([*own, *body, *back])
            parts.append(f'def {name}({given}):\n    ' + text.replace('\n', '\n    '))
            self.functions.append((name, [x.strip() for x in given.split(',') if x.strip()]))
        if R.random() < 0.2:
            parts.append(f'class Thing:\n    {self.names[0]} = {self.n()}\n\n    def go(self, {self.names[1]}):\n        print(self.{self.names[0]}, {self.names[1]}, {self.names[2]}, {self.n()})')
        parts += [self.statement(0) for _ in range(R.randint(2, 4))]
        for name, given in self.functions:
            args = [f'{g}={self.n()}' if R.random() < 0.4 else str(self.n()) for g in given]
            args.sort(key=lambda a: '=' in a)
            if all('=' in a for a in args) or not any('=' in a for a in args) or args[-1].startswith(given[-1] + '='):
                parts.append(f'{name}({", ".join(args)})' if args else f'if {self.n()}:\n    {name}()')
        if R.random() < 0.2:
            parts.append(f'while True:\n    print({self.names[0]}, {self.n()})\n    {self.sleep}({self.n()})')
        if states:
            parts += ['sm = StateMachine()', *self.task, *(f'if {self.n()}:\n    sm.add_state({name})' for name in states), f'print(sm, {self.n()})']
        if R.random() < 0.04: # (A long program is held to the same.)
            parts += [f'print({self.n()})' for _ in range(110)]
        self.text = '\n'.join([*top, *parts]) + '\n'

    def n(self):
        self.last += 4
        return self.last

    def statement(self, deep, given=''):
        v, w = R.choice(self.names), R.choice(self.names)
        inner = lambda: '\n    '.join(self.statement(deep + 1, given).split('\n'))
        kinds = [
            lambda: f'print({v}, {self.n()})', lambda: f'print({v} * {self.n()} + {w})', lambda: f'{v} = {w} + {self.n()}', lambda: f'{v} += {self.n()}',
            lambda: f'{self.sleep}({self.n()})', lambda: f'print({self.floor}({v} / {self.n()}))', lambda: f'print("a" + str({v}), {self.n()})',
            lambda: f'[print({v}, {self.n()}) for {w} in range(3)]', lambda: f'{v} = lambda n: n + {w} + {self.n()}', lambda: f'{v} = [{w}, {self.n()}]  # {w}',
            lambda: f'{v}, {w} = {self.n()}, {self.n()}',
        ]
        if self.randint:
            kinds.append(lambda: f'{v} = {self.randint}(1, {self.n()})')
        if deep < 2:
            kinds += [
                lambda: f'for i in range({self.n()}):\n    print("hi", {self.n()})', lambda: f'for i in range({self.n()}):\n    {inner()}',
                lambda: f'for i in range({self.n()}):\n    print(i, {self.n()})', lambda: f'for {v} in range({self.n()}):\n    print({v}, {self.n()})\n    {inner()}',
                lambda: f'if {v} > {self.n()}:\n    {inner()}', lambda: f'if {v} > {self.n()} and {w}:\n    {inner()}\nelif {w} == {self.n()}:\n    {inner()}\nelse:\n    {inner()}',
                lambda: f'with open({self.n()}) as {v}:\n    {inner()}', lambda: f'while {v} < {self.n()}:\n    {inner()}\n    {v} += {self.n()}', lambda: f'for {v} in [{self.n()}, {self.n()}]:\n    {inner()}',
            ]
        return R.choice(kinds)()


# ------------------------------------------------------------------ what a program's names are

SCOPES = (ast.FunctionDef, ast.Lambda, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp, ast.ClassDef)


def mark(value):
    return round((value - 1) / 4) * 4 + 1


def head(s):
    """A statement's own part: what is on its line, not the statements in it."""
    for field, value in ast.iter_fields(s):
        if field in ('body', 'orelse', 'finalbody', 'handlers') and not isinstance(s, (ast.Lambda, ast.IfExp)):
            continue
        for x in value if isinstance(value, list) else [value]:
            if isinstance(x, ast.AST):
                yield x


def within(s):
    """Everything in a statement's own part."""
    for x in head(s):
        yield from ast.walk(x)


class Names:
    """Every statement by its number, with what each name in it is."""

    def __init__(self, text):
        compile(text, 'program', 'exec') # (Python that reads as Python may still not run: a `global` of an input.)
        self.tree = ast.parse(text)
        self.lines = {} # number -> [(shape, [(name, what it is)], names it gives a value, loops around it, statement)]
        self.numbers = set()
        self.modules, self.imported, self.stars = {}, {}, []
        for s in ast.walk(self.tree):
            if isinstance(s, ast.Import):
                for a in s.names:
                    self.imported[a.asname or a.name.split('.')[0]] = f'module {a.name}'
            if isinstance(s, ast.ImportFrom):
                for a in s.names:
                    if a.name == '*':
                        self.stars.append(s.module)
                    else:
                        self.imported[a.asname or a.name] = f'{s.module}.{a.name}' if s.module not in KNOWN or a.name in KNOWN[s.module] else f'no {s.module}.{a.name}'
        self.params = {s.name: [a.arg for a in s.args.args] for s in self.tree.body if isinstance(s, ast.FunctionDef)}
        top = self.own(self.tree)[0]
        for f in ast.walk(self.tree):
            if isinstance(f, ast.FunctionDef):
                own, globals_ = self.own(f)
                top |= {n.id for n in ast.walk(f) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store) and n.id in globals_}
        self.top = top
        self.uses = {}
        self.walk(self.tree.body, [], ())

    def early(self):
        """The functions used before the line that makes them, through the functions called too."""
        made = {s.name: s for s in self.tree.body if isinstance(s, ast.FunctionDef)}
        there, out = set(), set()

        def needs(s, seen):
            for n in ast.walk(s):
                if isinstance(n, ast.Name) and n.id in made and n.id not in seen:
                    seen.add(n.id)
                    if n.id not in there:
                        out.add(n.id)
                    needs(made[n.id], seen)

        for s in self.tree.body:
            if isinstance(s, ast.FunctionDef):
                there.add(s.name)
            else:
                needs(s, set())
        return out

    @staticmethod
    def own(scope):
        names, globals_ = set(), set()

        def see(n):
            if isinstance(n, ast.Global):
                globals_.update(n.names)
            if isinstance(n, (ast.FunctionDef, ast.ClassDef)):
                names.add(n.name)
            if isinstance(n, SCOPES):
                return
            if isinstance(n, ast.arg):
                names.add(n.arg)
            if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
                names.add(n.id)
            for c in ast.iter_child_nodes(n):
                see(c)

        for c in ast.iter_child_nodes(scope):
            see(c)
        return names - globals_, globals_

    def means(self, name, scopes):
        for k, (at, kind, own, globals_) in enumerate(reversed(scopes)):
            if name in globals_:
                break
            if name in own and (kind != 'class' or k == 0):
                return f'own of {at}: {name}'
        if name in self.top:
            return f'variable {name}'
        if name in self.imported:
            return self.imported[name]
        if hasattr(builtins, name):
            return f'builtin {name}'
        return f'star {name}' if self.stars else f'nothing {name}'

    def shape(self, s, scopes):
        """The statement's own part with a blank for each name, and the names in order."""
        found = []

        def see(n, scopes):
            if isinstance(n, ast.Name):
                found.append((n.id, self.means(n.id, scopes)))
                return '_'
            if isinstance(n, ast.arg):
                found.append((n.arg, self.means(n.arg, scopes)))
                return '_'
            if isinstance(n, ast.Constant):
                return repr(n.value)
            if isinstance(n, SCOPES):
                own, globals_ = self.own(n)
                scopes = [*scopes, (f'{type(n).__name__}', 'function', own, globals_)]
            if isinstance(n, ast.Call):
                callee = n.func.id if isinstance(n.func, ast.Name) else None
                keys = []
                for k in n.keywords:
                    if callee in self.params and k.arg in self.params[callee]:
                        # (Which input it is, whatever the input is called.)
                        keys.append((f'input {self.params[callee].index(k.arg)}', see(k.value, scopes)))
                    else:
                        keys.append((k.arg, see(k.value, scopes)))
                return ['Call', see(n.func, scopes), [see(a, scopes) for a in n.args], keys]
            return [type(n).__name__, *((f, [see(x, scopes) if isinstance(x, ast.AST) else x for x in (v if isinstance(v, list) else [v])]) for f, v in ast.iter_fields(n) if f not in ('ctx', 'type_comment', 'kind'))]

        if isinstance(s, (ast.FunctionDef, ast.ClassDef)):
            found.append((s.name, self.means(s.name, scopes)))
        return json.dumps([type(s).__name__, *[see(x, scopes) for x in head(s) if not isinstance(x, ast.arguments)]]), found

    def walk(self, body, scopes, loops):
        for s in body:
            for n in ([n for n in ast.walk(s)] if isinstance(s, ast.ClassDef) else within(s)):
                if isinstance(n, ast.Constant) and type(n.value) in (int, float) and n.value > 1000:
                    self.numbers.add(mark(n.value))
            numbers = [mark(n.value) for n in within(s) if isinstance(n, ast.Constant) and type(n.value) in (int, float) and n.value > 1000]
            key = min(numbers) if numbers else None
            shape, names = self.shape(s, scopes)
            gives = [(n.id, self.means(n.id, scopes)) for n in within(s) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)] if not isinstance(s, (ast.FunctionDef, ast.ClassDef)) else []
            line = {'shape': shape, 'names': names, 'gives': gives, 'loops': loops, 'in': scopes[-1][0] if scopes else '', 's': s, 'mark': key, 'of': self}
            self.lines.setdefault(key, []).append(line)
            for _, what in names:
                self.uses.setdefault(what, []).append(line)
            inside, around = scopes, loops
            if isinstance(s, (ast.FunctionDef, ast.ClassDef)):
                own, globals_ = self.own(s)
                inside, around = [*scopes, (s.name, 'class' if isinstance(s, ast.ClassDef) else 'function', own, globals_)], ()
            if isinstance(s, (ast.For, ast.While)):
                around = (*loops, key)
            for field in ('body', 'orelse', 'finalbody'):
                self.walk(getattr(s, field, []), inside, around)


# ------------------------------------------------------------------ judging

def apart(p, a, b):
    """How two lines stand to each other: the loops around each that are not around the other, and which comes first."""
    x, y = p.lines[a][0], p.lines[b][0]
    shared = len([1 for i, j in zip(x['loops'], y['loops']) if i == j])
    return len(x['loops']) - shared, len(y['loops']) - shared, shared > 0, x['s'].lineno < y['s'].lineno


def sees(repeat, use, name):
    """Whether a line would see what a repeat left in its counter, or lose its own value to it."""
    if isinstance(use['s'], ast.For) and use['s'].target.id == name:
        return False # it sets its own before it is read
    if any(isinstance(l['s'], ast.For) and l['s'].target.id == name and l['mark'] in use['loops'] and l['mark'] not in repeat['loops'] and repeat['mark'] not in use['loops'] for l in repeat['of'].uses.get(use['named'], []) if l is not repeat):
        return False # a loop around it gives it that name's value
    if repeat['mark'] in use['loops'] or set(repeat['loops']) & set(use['loops']) or repeat['in'] != use['in']:
        return True
    only_sets = not isinstance(use['s'], ast.AugAssign) and sum(n == name for n, _ in use['names']) == sum(n == name for n, _ in use['gives'])
    return not only_sets and use['s'].lineno > repeat['s'].lineno


def judge(case):
    """What one edit did wrong, or None."""
    try:
        was = Names(case['before'])
    except SyntaxError:
        return None # an edit before this one did that, and is reported
    if case.get('unfinished'):
        return None # half-typed Python is the student's own: Run says what is wrong with it
    try:
        now = Names(case['after'])
    except SyntaxError as e:
        return f'no longer Python: {e.msg}'
    blocks, old = case['blocks'], {b['mark']: b for b in case['was'] if b['mark']}
    typed = [ast.unparse(s) for s in ast.parse(case['first']).body if isinstance(s, (ast.Import, ast.ImportFrom))]
    rest = iter([ast.unparse(s) for s in now.tree.body if isinstance(s, (ast.Import, ast.ImportFrom))])
    if not all(line in rest for line in typed):
        return "one of the program's own imports is gone or moved"

    # 1. Every line on the canvas is in the program, and no line that is not.
    there = {b['mark'] for b in blocks if b['on'] and b['mark'] in old and b['own'] == old[b['mark']]['own']}
    gone = {b['mark'] for b in case['was'] if b['on'] and b['mark']} - there
    for m in there:
        if m in was.numbers and m not in now.numbers:
            return f'the line with {m} is on the canvas and not in the program'

    # 2. A function is made before the lines that need it, and the lines that stayed where they were are in their order.
    more = now.early() - was.early()
    if more and not case.get('rename'):
        return f'{sorted(more)[0]} is used before the line that makes it'
    stayed = [b['mark'] for b in blocks if b['on'] and b['mark'] in old and b['own'] == old[b['mark']]['own'] and b['place'] == old[b['mark']]['place'] and len(was.lines.get(b['mark'], [])) == 1 == len(now.lines.get(b['mark'], [])) and not isinstance(was.lines[b['mark']][0]['s'], ast.FunctionDef)]
    if not case['takes'] and sorted(stayed, key=lambda m: was.lines[m][0]['s'].lineno) != sorted(stayed, key=lambda m: now.lines[m][0]['s'].lineno):
        return 'lines nobody moved are in another order'

    renames = case.get('rename')
    # An input taken off a function: its name there is the program's again, and a call that still gives it is the student's to change.
    fewer = case['kind'] == 'button' and renames
    fewer_calls = fewer or was.params.keys() ^ now.params.keys()
    words = (lambda shape: re.sub(r'\["(input \d+|[^"]*)", ("|\[)', r'["", \2', shape)) if fewer_calls else (lambda shape: shape)
    same = {} # what a name was -> what it is, over the lines nobody touched
    back = {}
    for b in blocks:
        m = b['mark']
        if not m or not b['on'] or m not in old or b['own'] != old[m]['own'] or m not in was.lines:
            continue
        afters = now.lines.get(m, [])
        whys = []
        # (A copy has the same number: either will do for either.)
        for before, after in [(x, y) for x in was.lines[m] for y in afters]:
            why = None
            # 3. The words it had.
            if words(after['shape']) != words(before['shape']) or len(after['names']) != len(before['names']):
                why = f"untouched words changed: {ast.unparse(before['s']).splitlines()[0]} -> {ast.unparse(after['s']).splitlines()[0]}"
            # 4. Each name what it was. (A line moved among others may find other names there: that is the student's move.)
            elif b['place'] == old[m]['place']:
                for (x, a), (y, c) in zip(before['names'], after['names']):
                    kind = lambda what: re.sub(r' \S+$', '', what) if what.startswith(('variable', 'own of')) else what
                    if b['type'] == 'controls_repeat_ext' and isinstance(before['s'], ast.For) and x == before['s'].target.id and re.fullmatch(re.escape(x.rstrip('0123456789')) + r'\d*', y):
                        continue # a counter nobody sees, by another name
                    if x != y and not renames:
                        why = f'{x} is written {y} on an untouched line'
                    elif a != c and not (renames and a.split(' ')[0] == c.split(' ')[0]):
                        lost = c.startswith(('nothing', 'builtin', 'star')) and a.startswith(('variable', 'own of')) and (gone or case['takes'])
                        found = a.startswith(('nothing', 'star')) and c.startswith(('module', 'star'))
                        # (Its own in the function no more, once the line that made it so is gone or sets another.)
                        lost = lost or (fewer or case['takes']) and a.startswith('own of') and c.startswith('variable')
                        # (`list` is written `list2`: that name was chosen where the line shows `list`.)
                        written = any(re.fullmatch(re.escape(name) + r'\d+', y) and name in b['shown'] and y not in b['shown'] for name in case['chose'])
                        chosen = (y in case['chose'] or written or y in now.params) and a.startswith(('nothing', 'star')) and c.startswith('variable')
                        if not (lost or found or chosen):
                            why = f'{x} was {a} and is {c}, on an untouched line'
                    elif len(was.lines[m]) == 1 == len(afters) and (same.setdefault(a, c) != c or back.setdefault(c, a) != a):
                        why = f'{a} and {back.get(c)} have become one, or one has become two'
                    if why:
                        break
            whys.append(why)
        if not whys and m in now.numbers:
            continue # it is part of a line written another way
        if whys and all(whys):
            return whys[0]

    # 5. A name nobody chose: a repeat's counter, a module a block needs, a name a function brings.
    mentioned = {n for lines in was.lines.values() for line in lines for n, _ in line['names']}
    shown = {}
    for b in blocks:
        shown.setdefault(b['mark'], set()).update(b['shown'])
    # (`sleep2` is how blocks write a variable called sleep, where that name is taken.)
    # (What a block from the palette comes with is on show, and nobody's choice.)
    new = {b['mark'] for b in blocks if b['id'] in case.get('given', [])}
    given = lambda line: line['mark'] in new
    free = lambda name, line: line['mark'] not in shown or any(name == x or re.fullmatch(re.escape(x) + r'\d+', name) for x in shown[line['mark']])
    # Which line it was, by its block: a number may be changed. (Cut and pasted, it is another block with its number.)
    first = {b['id']: b['mark'] for b in case['was']}
    # (An `elif`, or a line in a class, is no block of its own: its number is as typed.)
    earlier = {**{m: m for m in now.lines if m in was.lines}, **{b['mark']: first.get(b['id'], b['mark'] if b['mark'] in was.lines else None) for b in blocks}}
    for m, lines in now.lines.items():
        known = m and next((b for b in blocks if b['mark'] == m), None)
        if not known:
            continue
        untouched = m in old and known['own'] == old[m]['own']
        for line in lines:
            for name, what in line['gives']:
                if not given(line) and free(name, line) or known['grey']:
                    continue
                # (A line typed to read what the counter is left at has it kept: so it is for them all.)
                if any(l['mark'] in was.lines and (l['in'] != line['in'] or m in was.lines and l['s'].lineno > line['s'].lineno) and any(n == name for n, _ in l['names']) and not any(n == name for n, _ in l['gives']) for l in now.uses.get(what, [])):
                    continue
                for use in now.uses.get(what, []):
                    if use is line:
                        continue
                    if earlier.get(m) and earlier.get(use['mark']) and {earlier[m], earlier[use['mark']]} <= was.lines.keys() and apart(was, earlier[m], earlier[use['mark']]) == apart(now, m, use['mark']):
                        continue
                    # (It read what the repeat left before too: moved together, they do as they did.)
                    if any(l['s'].target.id == n and w == what for l in was.lines.get(earlier.get(m), []) if isinstance(l['s'], ast.For) and isinstance(l['s'].target, ast.Name) for u in was.lines.get(earlier.get(use['mark']), []) if u['in'] != l['in'] for n, w in u['names']):
                        continue
                    use['named'] = what
                    # (A copy has the number of the line it is of: which of them this is, is not known.)
                    if use['mark'] is None or len(now.lines[use['mark']]) > 1 or len(lines) > 1 or not sees(line, use, name):
                        continue
                    if any(n == name for n, _ in use['gives']) and not any(n == name for n, _ in use['names'][1:]) and not free(name, use):
                        # Two repeats side by side share a counter nobody sees; one in the other is Python's own way too.
                        continue
                    return f"a hidden {name} is given a value where {ast.unparse(use['s']).splitlines()[0]} uses {name}"
            if untouched or known['grey']:
                continue
            for name, what in line['names']:
                if what.startswith('no '):
                    return f'{what[3:]} does not exist'
                if name in mentioned - {'upRange', 'downRange'} and what.startswith(('variable', 'nothing')) and not free(name, line) and not any(name == n for n, _ in line['gives']) and what not in [w for l in was.lines.get(m, []) for _, w in l['names']]:
                    return f"a block writes {name} for itself, and in this program that is {what}: {ast.unparse(line['s']).splitlines()[0]}"
    return None


if __name__ == '__main__':
    if sys.argv[1] == 'make':
        R.seed(sys.argv[2])
        out = []
        while len(out) < int(sys.argv[3]):
            p = Program()
            try:
                compile(p.text, 'program', 'exec')
            except SyntaxError:
                continue
            out.append({'board': p.board, 'text': p.text})
        print(json.dumps(out))
    else:
        found = []
        for n, case in enumerate(json.load(sys.stdin)):
            why = judge(case)
            if why:
                found.append([n, why])
        print(json.dumps(found))
