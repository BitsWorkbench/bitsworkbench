"""
Edits made in Python's own syntax tree, for tests/typed-changes.mjs to hold blocks against.

  python3 typed-changes.py make <seed> <count>   prints [{board, text, steps, wants}]: each step is one edit, for the
                                                 page to make in blocks; its want is the program with that edit made here
  python3 typed-changes.py by-name               reads programs, prints each with `from m import *` as the names it uses
  python3 typed-changes.py judge                 reads [{want, python, typed, run}], prints what is wrong: [[n, why]]

Two programs are the same here when every name in them means the same thing
(`sleep` after `from time import sleep` is `time.sleep`; a function's own
variable is not the program's), and when, run, they do the same.
In a want, `__is__math__ceil` is math.ceil, however the program comes to it.
"""
import ast
import builtins
import copy
import json
import math
import random
import sys
import types

R = random.Random()
COLOURS = ['BLACK', 'BROWN', 'RED', 'ORANGE', 'YELLOW', 'GREEN', 'BLUE', 'PURPLE', 'GRAY', 'WHITE', 'CYAN', 'MAGENTA', 'PINK', 'LIGHT_GRAY', 'TRANSPARENT', 'DARK_GRAY', 'DARK_GREEN', 'DARK_BLUE']
MODULES = {
    'math': [n for n in dir(math) if n[0] != '_'], 'time': ['sleep', 'monotonic', 'time', 'ticks_ms', 'sleep_ms', 'ticks_diff'],
    'random': ['randint', 'randrange', 'choice', 'random', 'uniform', 'shuffle'], 'colors': COLOURS, 'config': ['speed', 'limit'],
}
# A board's own modules: what they hold is theirs to say, and one brings what another does.
BOARDS = {'codex', 'botcore', 'codeair', 'flight', 'soundlib', 'songplayer', 'state_machine', 'colors'}
OPS = {'+': ast.Add, '-': ast.Sub, '*': ast.Mult, '/': ast.Div, '**': ast.Pow}
COMPARES = {'==': ast.Eq, '!=': ast.NotEq, '<': ast.Lt, '<=': ast.LtE, '>': ast.Gt, '>=': ast.GtE}
FUNCTIONS = (ast.FunctionDef, ast.Lambda, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)


# ------------------------------------------------------------------ what names mean

def bound_in(node):
    """The names a scope gives a value (not in the scopes inside it), and those it says are global."""
    names, globals_ = [], set()

    def see(n, top=False):
        if isinstance(n, ast.Global):
            globals_.update(n.names)
        if isinstance(n, (ast.FunctionDef, ast.ClassDef)) and not top:
            names.append(n.name)
            for d in n.decorator_list:
                see(d)
            return
        if isinstance(n, FUNCTIONS) and not top:
            return
        if isinstance(n, ast.arg):
            names.append(n.arg)
        if isinstance(n, ast.ExceptHandler) and n.name:
            names.append(n.name)
        if isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del)):
            names.append(n.id)
        for c in ast.iter_child_nodes(n):
            see(c)

    see(node, True)
    return [n for n in dict.fromkeys(names) if n not in globals_], globals_


class Meaning(ast.NodeTransformer):
    """Every name as what it means; brackets, `and` in `and`, `-3`, imports and `global` lines gone."""

    def __init__(self, tree):
        self.scopes = []
        self.used = set()
        own, _ = bound_in(tree)
        for f in ast.walk(tree):
            if isinstance(f, ast.FunctionDef):
                own += [n for n in bound_in(f)[1] if any(isinstance(x, ast.Name) and x.id == n and isinstance(x.ctx, ast.Store) for x in ast.walk(f))]
        self.own = set(own)
        self.imported, self.stars = {}, []
        for s in ast.walk(tree):
            if isinstance(s, ast.Import):
                for a in s.names:
                    self.imported[a.asname or a.name] = 'module ' + a.name
            if isinstance(s, ast.ImportFrom):
                for a in s.names:
                    if a.name == '*':
                        self.stars.append(s.module)
                    else:
                        self.imported[a.asname or a.name] = self.full(s.module, a.name)
        # A function on show as a block may have its inputs renamed, the calls that name them with it.
        self.functions = {s.name: [a.arg for a in s.args.args] for s in tree.body if isinstance(s, ast.FunctionDef)}

    @staticmethod
    def full(module, name):
        if module == 'builtins':
            return f'builtin {name}'
        if module in MODULES and name not in MODULES[module]:
            return f'no {module}.{name}'
        return f'lib.{name}' if module in BOARDS else f'{module}.{name}'

    def means(self, name):
        if name == 'ready':
            return name # the empty slots of a palette block
        if name.startswith('__is__'):
            return self.full(*name[6:].split('__'))
        for kind, names, _ in reversed(self.scopes):
            if name in names and (kind != 'class' or self.scopes[-1][0] == 'class'):
                return names[name]
            if name in _:
                break
        if name in self.own:
            return f'var {name}' + (f' + {self.imported[name]}' if name in self.imported else '')
        if name in self.imported:
            self.used.add(name)
            return self.imported[name]
        for module in reversed(self.stars):
            if module in MODULES and name in MODULES[module]:
                return self.full(module, name)
        if hasattr(builtins, name):
            return f'builtin {name}'
        return f'lib.{name}' if any(m in BOARDS and m != 'colors' for m in self.stars) else f'nothing {name}'

    def visit_Name(self, node):
        return ast.Name(self.means(node.id), node.ctx)

    def visit_Attribute(self, node):
        self.generic_visit(node)
        if isinstance(node.value, ast.Name) and node.value.id.startswith('module '):
            return ast.Name(self.full(node.value.id[7:], node.attr), node.ctx)
        return node

    def scope(self, node):
        names, globals_ = bound_in(node)
        kind = 'class' if isinstance(node, ast.ClassDef) else 'function'
        shown = isinstance(node, ast.FunctionDef) and not self.scopes
        inputs = [a.arg for a in node.args.args] if hasattr(node, 'args') else []
        said = {}
        for i, n in enumerate(names):
            said[n] = f'attribute {n}' if kind == 'class' else f'input {n}' if n in inputs and not shown else f'own {i}'
        self.scopes.append((kind, said, globals_))
        self.generic_visit(node)
        self.scopes.pop()
        return node

    def visit_arg(self, node):
        return ast.arg(self.means(node.arg))

    def visit_FunctionDef(self, node):
        name = self.means(node.name)
        node = self.scope(node)
        node.name = name
        return node

    def visit_ClassDef(self, node):
        name = self.means(node.name)
        node = self.scope(node)
        node.name = name
        return node

    visit_Lambda = visit_ListComp = visit_SetComp = visit_DictComp = visit_GeneratorExp = scope

    def visit_Call(self, node):
        inputs = self.functions.get(node.func.id) if isinstance(node.func, ast.Name) else None
        self.generic_visit(node)
        for k in node.keywords:
            if inputs and k.arg in inputs:
                k.arg = f'own {inputs.index(k.arg)}'
        return node

    def visit_BoolOp(self, node):
        self.generic_visit(node)
        node.values = [v for x in node.values for v in (x.values if isinstance(x, ast.BoolOp) and type(x.op) is type(node.op) else [x])]
        return node

    def visit_UnaryOp(self, node):
        self.generic_visit(node)
        if isinstance(node.op, ast.USub) and isinstance(node.operand, ast.Constant) and type(node.operand.value) in (int, float):
            return ast.Constant(-node.operand.value)
        return node

    def visit_AugAssign(self, node):
        self.generic_visit(node)
        # `x += -3` and `x -= 3`
        if isinstance(node.op, ast.Sub) and isinstance(node.value, ast.Constant) and type(node.value.value) in (int, float):
            node.op, node.value = ast.Add(), ast.Constant(-node.value.value)
        return node

    def gone(self, node):
        return None

    visit_Import = visit_ImportFrom = visit_Global = gone


def meaning(tree):
    m = Meaning(tree)
    tree = m.visit(copy.deepcopy(tree))
    for n in ast.walk(tree):
        for field in ('body', 'orelse'):
            if isinstance(getattr(n, field, None), list) and field == 'body' and not n.body and not isinstance(n, ast.Module):
                n.body = [ast.Pass()]
    return tree, m


def import_lines(tree):
    return [ast.unparse(s) for s in tree.body if isinstance(s, (ast.Import, ast.ImportFrom))]


def judge(case):
    want = ast.parse(case['want'])
    try:
        got = ast.parse(case['python'])
    except SyntaxError as e:
        return f'no longer Python: {e}'
    if case.get('loose'):
        # Against a palette's program, which brings what it needs in its own way.
        a, b = meaning(want)[0], meaning(got)[0]
        return None if ast.dump(a) == ast.dump(b) else 'another program'
    typed = import_lines(ast.parse(case['typed']))
    lines = import_lines(got)
    rest = iter(lines)
    if not all(line in rest for line in typed):
        return "the program's own imports are not all there, in their order"
    (a, _), (b, m) = meaning(want), meaning(got)
    if ast.dump(a) != ast.dump(b):
        return 'another program'
    for line in lines:
        if line in typed:
            continue
        added = ast.parse(line).body[0]
        if not all((n.asname or n.name) in m.used for n in added.names):
            return f'an import nothing uses: {line}'
    if case.get('run', True):
        does, did = run(want), run(got)
        if does != did:
            return f'does something else: {str(did)[-160:]} for {str(does)[-160:]}'
    return None


# ------------------------------------------------------------------ running

class Floats(ast.NodeTransformer):
    """(Whole numbers to great powers would take for ever.)"""

    def visit_Constant(self, node):
        return ast.Constant(float(node.value)) if type(node.value) is int else node


def run(tree):
    did = []

    class Thing:
        def __init__(self, path):
            self.path = path

        def __getattr__(self, name):
            if name[0] == '_':
                raise AttributeError(name)
            return Thing(f'{self.path}.{name}')

        def __call__(self, *a, **k):
            did.append((self.path, repr(a), repr(k)))
            return len(did)

        def __repr__(self):
            return self.path

    def module(name):
        if name in ('math', 'builtins'):
            return sys.modules[name]
        m = types.ModuleType(name)
        if name == 'config':
            m.speed, m.limit = 5.0, 9.0
        elif name in BOARDS:
            for n in [*COLOURS, *([] if name == 'colors' else ['display', 'pixels', 'motors', 'LEFT', 'RIGHT'])]:
                setattr(m, n, Thing(n))
        elif name in MODULES:
            for n in MODULES[name]:
                setattr(m, n, Thing(f'{name}.{n}'))
        else:
            raise ImportError(name)
        return m

    def said(*a, **k):
        did.append(('print', repr(a), repr(k)))

    names = {'__builtins__': {**vars(builtins), 'print': said, 'range': lambda *a: list(range(*map(int, a)))[:2], '__import__': lambda name, *a, **k: module(name)}, '__name__': '__main__'}
    for n in ast.walk(tree):
        if isinstance(n, ast.Name) and n.id.startswith('__is__'):
            of, name = n.id[6:].split('__')
            names[n.id] = getattr(module(of), name)
    try:
        exec(compile(ast.fix_missing_locations(Floats().visit(copy.deepcopy(tree))), 'program', 'exec'), names)
    except Exception as e:
        did.append((type(e).__name__,))
    return did


# ------------------------------------------------------------------ programs

class Program:
    """Every number in it is its own, so that the page and the tree find the same place by it."""

    def __init__(self):
        self.last = 1000
        self.board = R.choice(['codebot', 'codex'])
        self.vars = ['score', 'count', 'total', 'speed']
        self.top, self.parts = [], []
        self.floor = R.choice(['floor', 'math.floor'])
        self.sqrt = self.floor.replace('floor', 'sqrt')
        self.top.append('from math import floor, sqrt' if self.floor == 'floor' else 'import math')
        self.sleep = R.choice(['sleep', 'sleep', 'time.sleep'])
        self.top.append('from time import sleep' if self.sleep == 'sleep' else 'import time')
        self.randint = R.choice(['randint', 'random.randint'])
        self.top.append('from random import randint' if self.randint == 'randint' else 'import random')
        if self.board == 'codebot':
            self.top.append(R.choice(['from botcore import *', 'from botcore import motors, LEFT', 'from botcore import motors, LEFT, RIGHT']))
        else:
            self.top += R.choice([['from codex import *'], ['from codex import display', 'from colors import RED'], ['from codex import display, RED'], ['from codex import *', 'from colors import RED']])
        R.shuffle(self.top)
        for name in self.vars:
            self.parts.append(f'{name} = {self.n()}')
        if R.random() < 0.3:
            self.top.append('from config import limit')
            self.parts.append(f'limit = limit + {self.n()}')
            self.parts.append('print(limit)')
        if R.random() < 0.4:
            self.parts.append(f'GREEN = {self.n()}')
        if R.random() < 0.3:
            self.parts.append(f'def shown(speed):\n    total = {self.n()}\n    return lambda count: [speed, total, count, score]')
            self.parts.append(f'print(shown({self.n()})({self.n()}))')
        if R.random() < 0.4:
            self.parts.append(f'class Thing:\n    speed = {self.n()}\n\n    def move(self, speed, total=2):\n        print(self.speed, speed, total, score)')
            self.parts.append(f'Thing().move(speed={self.n()})')
        self.functions = []
        for name in R.sample(['go', 'spin'], R.randint(1, 2)):
            input = R.choice(['', 'amount', 'speed'])
            body = [f'global {R.choice(self.vars[:2])}'] if R.random() < 0.4 else []
            own = R.choice(self.vars[1:])
            body += [f'{own} = {self.n()}'] if own != input and not any(own in line for line in body) else []
            for _ in range(R.randint(1, 3)):
                body += self.statement(1).split('\n') if R.random() < 0.5 else [f'{own} += {self.n()}' if body and '=' in body[-1] and own != input else f'print({self.number(1)})']
            self.parts.append(f'def {name}({input}):\n' + '\n'.join('    ' + line for line in body))
            self.functions.append((name, input))
        for _ in range(R.randint(2, 4)):
            self.parts.append(self.statement())
        for name, input in self.functions:
            self.parts.append(f'{name}({self.number(2) if input else ""})')
        self.parts.append(R.choice([f'print(f"{{score}} {{count + {self.n()}}}")', 'print(score, count, total, speed)']))
        self.text = ast.unparse(ast.parse('\n'.join([*self.top, *self.parts]))) + '\n'

    def n(self):
        self.last += 2 # (`range(1003)` counts to 1002 on its block)
        return self.last

    def number(self, deep=0):
        if deep > 2 or R.random() < 0.25:
            return R.choice([str(self.n()), str(self.n()), R.choice(self.vars)])
        e = lambda: self.number(deep + 1)
        return R.choice([lambda: f'({e()} {R.choice(list(OPS)[:4])} {e()})', lambda: f'({e()} {R.choice(list(OPS))} {self.n()})', lambda: f'({R.choice(self.vars)} {R.choice(list(OPS))} {self.n()})', lambda: f'{R.choice([self.floor, self.sqrt, "abs"])}({e()})'])()

    def condition(self, deep=0):
        if deep > 1 or R.random() < 0.3:
            return f'({self.number(2)} {R.choice(list(COMPARES))} {self.n()})'
        return f'({self.condition(deep + 1)} {R.choice(["and", "or"])} {self.condition(deep + 1)})'

    def statement(self, deep=0):
        v = R.choice(self.vars)
        kinds = [
            lambda: f'{v} = {self.number()}', lambda: f'{v} += {self.n()}', lambda: f'print({self.number()})', lambda: f'print({self.number()})', lambda: f'print({self.condition()})', lambda: f'{self.sleep}({self.n()})',
            lambda: f'[{self.sleep}({self.n()}) for i in range(2)]', lambda: f'{v} = {{{self.randint}(1, {self.n()}): 1}}',
            lambda: f'print({self.randint}(1, {self.n()}))', lambda: f'display.print({self.n()}, RED)' if self.board == 'codex' else f'motors.run(LEFT, {self.n()})',
        ]
        if not deep:
            inner = lambda: '    ' + self.statement(1).replace('\n', '\n    ')
            kinds += [lambda: f'if {self.condition()}:\n{inner()}', lambda: f'if {self.condition()}:\n{inner()}\nelse:\n{inner()}', lambda: f'for i in range({self.n()}):\n{inner()}', lambda: f'for {v} in range({self.n()}):\n    print({v})\n{inner()}']
        return R.choice(kinds)()


# ------------------------------------------------------------------ edits

class Two(ast.NodeTransformer):
    """`a and b and c` as `(a and b) and c`, the way it is read."""

    def visit_BoolOp(self, node):
        self.generic_visit(node)
        out = node.values[0]
        for v in node.values[1:]:
            out = ast.BoolOp(type(node.op)(), [out, v])
        return out


class Signs(ast.NodeTransformer):
    """A number below nought as `-3` written out: `ast.unparse` gives a constant -3 no brackets under a power."""

    def visit_Constant(self, node):
        return ast.UnaryOp(ast.USub(), ast.Constant(-node.value)) if type(node.value) in (int, float) and node.value < 0 else node


def places(tree):
    """[number, the nodes it is in, innermost first, the function it is in]"""
    out = []

    def see(n, over, fn):
        if isinstance(n, ast.Constant) and type(n.value) is int and n.value > 1000:
            out.append((n, over, fn))
        for c in ast.iter_child_nodes(n):
            see(c, [n, *over], n.name if isinstance(n, ast.FunctionDef) and not over[:-1] else fn)

    see(tree, [], None)
    return out


def is_grey(over):
    return any(isinstance(n, (ast.ListComp, ast.Dict, ast.Lambda, ast.ClassDef, ast.JoinedStr)) for n in over)


def replaced(tree, old, new):
    class Swap(ast.NodeTransformer):
        def visit(self, node):
            return new if node is old else self.generic_visit(node)
    return Swap().visit(tree)


def named(node):
    f = node.func
    return f.id if isinstance(f, ast.Name) else f.attr if isinstance(f, ast.Attribute) else ''


def edit(tree, new_functions):
    """One edit to a copy of `tree`: (step, tree), or None where this kind has no place in it."""
    tree = copy.deepcopy(tree)
    kind = R.choice(['op', 'op', 'op', 'logic', 'compare', 'number', 'number', 'negative', 'negative', 'single', 'single', 'pick', 'pick', 'pick', 'read', 'grey', 'grey', 'colour', 'copy', 'rename', 'rename', 'function', 'delete', 'move', 'move'])
    all_places = places(tree)
    values = [p for p in all_places if not is_grey(p[1])]
    step = lambda n, fn, **k: {'kind': kind, 'at': n.value, 'in': fn if fn in new_functions else None, 'new': list(new_functions), **k}
    any_of = lambda l: R.choice(l) if l else None

    if kind in ('op', 'logic', 'compare'):
        of = {'op': ast.BinOp, 'logic': ast.BoolOp, 'compare': ast.Compare}[kind]
        spots = [(n, x, k, fn) for n, over, fn in values for k, x in enumerate([x for x in over if isinstance(x, (ast.BinOp, ast.BoolOp, ast.Compare))]) if isinstance(x, of)]
        if not spots:
            return None
        n, x, k, fn = R.choice(spots)
        if kind == 'op':
            to = R.choice([o for o in OPS if OPS[o] is not type(x.op)])
            x.op = OPS[to]()
        elif kind == 'logic':
            to = 'or' if isinstance(x.op, ast.And) else 'and'
            x.op = ast.Or() if to == 'or' else ast.And()
        else:
            to = R.choice([o for o in COMPARES if COMPARES[o] is not type(x.ops[0])])
            x.ops = [COMPARES[to]()]
        return step(n, fn, up=k, to=to), tree

    if kind in ('number', 'negative'):
        spot = any_of([p for p in values if kind == 'number' or not isinstance(p[1][0], ast.AugAssign)])
        if not spot:
            return None
        n, _, fn = spot
        to = R.choice([0.5, 7, 2000]) if kind == 'number' else R.choice([-3, -0.5])
        made = step(n, fn, to=to)
        n.value = to
        return made, tree

    if kind == 'single':
        spots = [(n, x, k, fn) for n, over, fn in values for k, x in enumerate([x for x in over if isinstance(x, ast.Call) and named(x) in ('floor', 'sqrt')])]
        if not spots:
            return None
        n, x, k, fn = R.choice(spots)
        rounds = named(x) == 'floor'
        to = R.choice(['ROUND', 'ROUNDUP'] if rounds else ['ABS', 'NEG', 'LN', 'EXP'])
        made = step(n, fn, up=k, to=to, type='math_round' if rounds else 'math_single')
        if to == 'NEG':
            return made, replaced(tree, x, ast.UnaryOp(ast.USub(), x.args[0]))
        x.func = ast.Name({'ROUND': '__is__builtins__round', 'ROUNDUP': '__is__math__ceil', 'ABS': '__is__math__fabs', 'LN': '__is__math__log', 'EXP': '__is__math__exp'}[to])
        return made, tree

    if kind == 'pick':
        spots = [(n, over[0], fn) for n, over, fn in values if isinstance(over[0], (ast.Assign, ast.AugAssign))]
        spots += [(n, over[1], fn) for n, over, fn in values if len(over) > 1 and isinstance(over[1], ast.For) and over[1].target.id != 'i' and over[1].iter is over[0]]
        if not spots:
            return None
        n, s, fn = R.choice(spots)
        target = s.targets[0] if isinstance(s, ast.Assign) else s.target
        to = R.choice([v for v in ('score', 'count', 'total', 'speed') if v != target.id])
        shared(tree, fn, [to])
        target.id = to
        return step(n, fn, to=to), tree

    if kind == 'read':
        spots = [(n, over[0], fn) for n, over, fn in values if isinstance(over[0], ast.BinOp) and isinstance(over[0].left, ast.Name) and over[0].right is n]
        if not spots:
            return None
        n, x, fn = R.choice(spots)
        to = R.choice([v for v in ('score', 'count', 'total', 'speed') if v != x.left.id])
        x.left.id = to
        return step(n, fn, to=to), tree

    if kind == 'grey':
        spots = [(n, x, fn) for n, over, fn in all_places for x in over if isinstance(x, (ast.ListComp, ast.Dict)) and not any(isinstance(y, (ast.Lambda, ast.ClassDef)) for y in over)]
        if not spots:
            return None
        n, x, fn = R.choice(spots)
        said = ast.unparse(x)
        to = R.choice(['[print(i) for i in range(2)]', '[score for i in range(2)]', f'[time.sleep({n.value}) for i in range(2)]'] if isinstance(x, ast.ListComp) else [f'{{len("abc"): {n.value}}}', f'{{total: {n.value}}}', f'{{random.choice([1, {n.value}]): 1}}'])
        return step(n, fn, code=said, to=to), replaced(tree, x, ast.parse(to).body[0].value)

    if kind == 'colour':
        spots = [(n, over[0], fn) for n, over, fn in values if isinstance(over[0], ast.Call) and named(over[0]) in ('print', 'run') and isinstance(over[0].func, ast.Attribute)]
        if not spots:
            return None
        n, x, fn = R.choice(spots)
        if named(x) == 'run':
            x.args[0] = ast.Name('__is__botcore__RIGHT')
            return step(n, fn, to='RIGHT', input='SIDE'), tree
        to = R.choice(['GREEN', 'GREEN', 'BLUE'])
        x.args[1] = ast.Name(f'__is__colors__{to}')
        return step(n, fn, to=to, input='COLOR'), tree

    if kind == 'copy':
        f = any_of([f for f in tree.body if isinstance(f, ast.FunctionDef) and f.name in ('go', 'spin') and f.name + '2' not in new_functions])
        if not f:
            return None
        two = copy.deepcopy(f)
        two.name = f.name + '2'
        # (Where it goes is no matter: nothing calls it yet. `judge` sets both programs' new functions last.)
        tree.body.append(two)
        return {'kind': kind, 'name': f.name, 'makes': two.name}, tree

    if kind == 'rename':
        own, _ = bound_in(tree)
        name = R.choice([v for v in ('score', 'count', 'total', 'speed', 'limit') if v in own] or ['score'])
        to = R.choice([x for x in ('velocity', 'velocity', 'top_mark', 'total', 'floor', 'Thing', 'go') if x != name])
        used = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)} | {n.name for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.ClassDef))} | {n.arg for n in ast.walk(tree) if isinstance(n, ast.arg)}
        used |= {a.asname or a.name for s in ast.walk(tree) if isinstance(s, (ast.Import, ast.ImportFrom)) for a in s.names}
        brought = {a.asname or a.name for s in ast.walk(tree) if isinstance(s, ast.ImportFrom) for a in s.names}
        made = {'kind': kind, 'name': name, 'to': to}
        if to in used or name in brought:
            return {**made, 'refused': True}, tree # another name already, or not only the variable's: it stays
        renamed(tree, name, to)
        return made, tree

    if kind == 'function':
        names = [f.name for f in tree.body if isinstance(f, ast.FunctionDef) and f.name in ('go', 'spin')]
        used = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
        if not names or 'jump' in used or any(isinstance(f, ast.FunctionDef) and f.name == 'jump' for f in tree.body):
            return None
        name = R.choice(names)
        for n in ast.walk(tree):
            if isinstance(n, ast.FunctionDef) and n.name == name:
                n.name = 'jump'
            if isinstance(n, ast.Name) and n.id == name:
                n.id = 'jump'
        return {'kind': kind, 'name': name, 'to': 'jump'}, tree

    if kind == 'move':
        # One plain statement, to right after another.
        spots = [(n, next(x for x in over if isinstance(x, ast.stmt)), fn) for n, over, fn in values]
        spots = [(n, s, fn) for n, s, fn in spots if isinstance(s, (ast.Assign, ast.AugAssign, ast.Expr))]
        if len(spots) < 2:
            return None
        (n, s, fn), (n2, s2, fn2) = R.sample(spots, 2)
        if s is s2:
            return None
        made = step(n, fn, to=n2.value, into=fn2 if fn2 in new_functions else None)
        take(tree, s)
        if fn != fn2:
            shared(tree, fn2, [x.id for x in ast.walk(s) if isinstance(x, ast.Name) and isinstance(x.ctx, ast.Store)])
        for x in ast.walk(tree):
            for field in ('body', 'orelse'):
                block = getattr(x, field, None)
                if isinstance(block, list) and s2 in block:
                    block.insert(block.index(s2) + 1, s)
                    return made, tree

    if kind == 'delete':
        spots = [(n, next(x for x in over if isinstance(x, ast.stmt)), fn) for n, over, fn in values]
        spots = [(n, s, fn) for n, s, fn in spots if isinstance(s, (ast.Assign, ast.AugAssign, ast.Expr))]
        if not spots:
            return None
        n, s, fn = R.choice(spots)
        take(tree, s)
        return step(n, fn), tree


def take(tree, s):
    for x in ast.walk(tree):
        for field in ('body', 'orelse'):
            block = getattr(x, field, None)
            if isinstance(block, list) and s in block:
                block.remove(s)
                # (`if x: a` and `else:` with nothing in it: the branch is there still.)
                if not block and not isinstance(x, ast.Module):
                    block.append(ast.Pass())


def shared(tree, fn, names):
    """Blocks put into a function, or changed there, set the program's variables, but for what the function has as its own."""
    f = next((f for f in tree.body if isinstance(f, ast.FunctionDef) and f.name == fn), None)
    if f:
        own, globals_ = bound_in(f)
        more = [n for n in names if n not in own and n not in globals_]
        if more:
            f.body.insert(0, ast.Global(more))


def renamed(tree, name, to):
    """The program's variable `name`, wherever the name is it. (A function on show as blocks shares it: its own of that name too.)"""
    shown = {s.name: [a.arg for a in s.args.args] for s in tree.body if isinstance(s, ast.FunctionDef) and any(s.name.startswith(n) for n in ('go', 'spin', 'jump'))}

    def see(n, own):
        inner = own
        if isinstance(n, (*FUNCTIONS, ast.ClassDef)) and getattr(n, 'name', None) not in shown:
            names, globals_ = bound_in(n)
            mine = name in names or (own and name not in globals_)
            if isinstance(n, ast.ClassDef):
                # A class's names are for its own lines, not for the functions in it.
                for c in ast.iter_child_nodes(n):
                    see(c, own if isinstance(c, ast.FunctionDef) else mine)
                return
            inner = mine
        if isinstance(n, ast.Name) and n.id == name and not own:
            n.id = to
        if isinstance(n, ast.arg) and n.arg == name and not own:
            n.arg = to
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and name in shown.get(n.func.id, []):
            for k in n.keywords:
                k.arg = to if k.arg == name else k.arg
        if isinstance(n, ast.Global):
            n.names = [to if x == name else x for x in n.names]
        for c in ast.iter_child_nodes(n):
            see(c, inner)

    see(tree, False)


def make(seed, count):
    R.seed(seed)
    out = []
    while len(out) < count:
        p = Program()
        tree = Two().visit(ast.parse(p.text))
        steps, wants, new = [], [], []
        while len(steps) < 2:
            did = edit(tree, new)
            if not did:
                continue
            step, tree = did
            ast.fix_missing_locations(tree)
            if step.get('makes'):
                new = [*new, step['makes']]
            steps.append(step)
            wants.append(ast.unparse(Signs().visit(copy.deepcopy(tree))))
        out.append({'board': p.board, 'text': p.text, 'steps': steps, 'wants': wants})
    return out


def new_last(text, new, moved):
    """
    The functions an edit made, after everything else: nothing calls them yet.
    Once a statement has moved, the others first: on which side of a function
    that stands below a statement the moved one is, blocks do not show.
    """
    tree = ast.parse(text)
    if moved:
        tree.body.sort(key=lambda s: 0 if isinstance(s, (ast.Import, ast.ImportFrom)) else 1 if isinstance(s, ast.FunctionDef) else 2)
    mine = [s for s in tree.body if isinstance(s, ast.FunctionDef) and s.name in new]
    tree.body = [s for s in tree.body if s not in mine] + sorted(mine, key=lambda f: f.name)
    return ast.unparse(tree)


def by_name(text):
    """The program with each `import *` as an import of just what it uses, or None where it has none."""
    tree = ast.parse(text)
    stars = [s for s in tree.body if isinstance(s, ast.ImportFrom) and s.names[0].name == '*']
    if not stars:
        return None
    own, _ = bound_in(tree)
    known = {*own, *(a.asname or a.name for s in tree.body if isinstance(s, (ast.Import, ast.ImportFrom)) for a in s.names)}
    names = [n for n in dict.fromkeys(n.id for n in ast.walk(tree) if isinstance(n, ast.Name)) if n not in known and not hasattr(builtins, n) and n != 'ready']
    for s in stars:
        mine = [n for n in names if s.module == ('colors' if n in COLOURS and any(x.module == 'colors' for x in stars) else 'flight' if n in ('fly', 'get_data', 'recorder', 'RANGERS', 'STATE_EST_POS') and any(x.module == 'flight' for x in stars) else stars[0].module)]
        s.names = [ast.alias(n) for n in mine]
    tree.body = [s for s in tree.body if s not in stars or s.names]
    return ast.unparse(tree) + '\n'


if __name__ == '__main__':
    if sys.argv[1] == 'by-name':
        print(json.dumps([by_name(text) for text in json.load(sys.stdin)]))
    elif sys.argv[1] == 'make':
        print(json.dumps(make(int(sys.argv[2]), int(sys.argv[3]))))
    else:
        found = []
        for n, case in enumerate(json.load(sys.stdin)):
            try:
                if case.get('new') or case.get('moved'):
                    case['want'], case['python'] = [new_last(case[k], case['new'], case.get('moved')) for k in ('want', 'python')]
                why = judge(case)
            except SyntaxError as e:
                why = f'no longer Python: {e}'
            if why:
                found.append([n, why])
        print(json.dumps(found))
