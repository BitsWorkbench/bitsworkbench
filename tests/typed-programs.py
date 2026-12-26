"""
Random programs, and a judge of what became of them: used by tests/typed-programs.mjs.

  python3 typed-programs.py make <seed> <count>   prints [{board, text}]
  python3 typed-programs.py judge                 reads [{typed, python, kind, was}] and prints what is wrong with each: [[n, why]]

The judge reads both programs as Python does (ast), top lines and all, and passes over nothing.
"""
import ast
import json
import random
import sys

R = random.Random()
pick = lambda *of: R.choice(of)

BOARD = {
    'codebot': dict(module='botcore', colours=['RED', 'GREEN'], do=[
        'motors.enable(True)', 'motors.enable(False)', 'motors.run(LEFT, {n})', 'motors.run(RIGHT, {n})', 'leds.user({i})', 'leds.user_num({i}, True)',
        'speaker.pitch({n})', 'speaker.off()', 'motors.run(LEFT, 50)\nmotors.run(RIGHT, 50)\ntime.sleep(1)\nmotors.run(LEFT, 0)\nmotors.run(RIGHT, 0)'],
        ask=['buttons.is_pressed(0)', 'buttons.was_pressed(BTN_1)', 'ls.check({i})', 'enc.read(LEFT)', 'prox.detect()']),
    'codex': dict(module='codex', colours=['RED', 'GREEN', 'WHITE'], do=[
        'display.print({v})', 'display.print({v}, color=RED)', 'display.print({v}, scale=3, color=GREEN)', 'display.clear()', 'pixels.set({i}, RED)', 'pixels.set({i}, {c}, brightness=5)',
        'pixels.fill({c})', 'display.draw_text("a", x=20, y=90)', 'audio.pitch({n}, 0.5)', 'display.show(pics.HEART)'],
        ask=['buttons.is_pressed(BTN_A)', 'buttons.was_pressed(0)', 'light.read()', 'accel.read()']),
    'codeair': dict(module='codeair', colours=['BLUE', 'RED'], do=[
        'speaker.beep({n}, 100)', 'pixels.set({i}, {c})', 'fly.take_off(1.0)', 'fly.take_off({n})', 'fly.land()', 'fly.steady(1)', 'fly.start_forward()', 'fly.start_forward({n})'],
        ask=['buttons.is_pressed(BTN_0)', 'buttons.was_pressed(0)', 'get_data(RANGERS)']),
}
NAMES = ['x', 'y', 'speed', 'Speed', 'count', 'n', 'i', 'list', 'my_var', 'LEFT', 'RED', 'items', 'time_now', 'sum']


def number():
    return pick('0', '1', '3', '50', '1.0', '0.5', '2.50', '0xFF', '0b101', '1_000', '-1', '-0.5', '1e3')


def value(b, deep=0):
    if deep > 2 or R.random() < 0.3:
        return pick(number(), R.choice(NAMES), R.choice(NAMES), '"hi"', "'it''s'", 'True', 'None', R.choice(b['colours']), 'f"{x} and {speed + 1}"', '"a\\nb"')
    v = lambda: value(b, deep + 1)
    return pick(
        lambda: f'{v()} {pick("+", "-", "*", "/", "//", "%", "**")} {v()}', lambda: f'({v()} {pick("+", "-", "*")} {v()}) {pick("*", "-", "/")} {v()}',
        lambda: f'{v()} {pick("<", ">", "==", "!=", "<=")} {v()}', lambda: f'0 < {v()} < {v()}', lambda: f'({v()} < {v()}) != {v()}',
        lambda: f'not {v()} and {v()}', lambda: f'not ({v()} or {v()})', lambda: f'{v()} and {v()} or {v()}', lambda: f'-{R.choice(NAMES)} ** 2',
        lambda: f'"n: " + str({v()})', lambda: f'"n: " + {v()}', lambda: f'str({v()}) + "!" + {v()}', lambda: f'str({v()})',
        lambda: f'randint({v()}, 6)', lambda: f'random.randint(1, {v()})', lambda: f'random.choice({v()})', lambda: f'math.floor({v()})', lambda: f'floor({v()})', lambda: f'round({v()})', lambda: f'abs({v()})',
        lambda: f'[{v()}, {v()}]', lambda: '[]', lambda: f'({v()}, {v()})', lambda: f'items[{v()}]', lambda: 'items[0]', lambda: 'items[-1]', lambda: f'len({v()})', lambda: 'items.pop()', lambda: f'{{"a": {v()}}}',
        lambda: f'{v()} if {v()} else {v()}', lambda: f'helper({v()})', lambda: f'int({v()})', lambda: 'time.monotonic()', lambda: f'lambda q: {v()}', lambda: f'{v()} in {v()}', lambda: f'{v()} is not None',
        lambda: R.choice(b['ask']).format(i=R.randint(0, 3)),
    )()


def indent(lines, by):
    return [by + l if l else l for l in lines]


def body(b, deep, tab, loop, fn):
    out = []
    for _ in range(R.randint(1, 3)):
        out += statement(b, deep + 1, tab, loop, fn)
    return indent(out, tab)


def statement(b, deep, tab, loop=False, fn=False):
    v = lambda: value(b, 1)
    n = lambda: R.choice(NAMES)
    inner = lambda loop=loop: body(b, deep, tab, loop, fn)
    plain = [
        lambda: R.choice(b['do']).format(n=number(), i=R.randint(0, 3), v=v(), c=R.choice(b['colours'])).split('\n'),
        lambda: [f'{n()} = {v()}'], lambda: [f'{n()} = {v()}'], lambda: [f'{n()} {pick("+=", "-=", "*=")} {pick(number(), v())}'], lambda: [f'{n()}, {n()} = {v()}, {v()}'],
        lambda: [f'print({v()})'], lambda: [f'print({v()}, {v()})'], lambda: [f'print({v()}, end="")'], lambda: [f'time.sleep({pick(number(), v())})'], lambda: [f'sleep({number()})'], lambda: [f'wait({number()})'],
        lambda: [f'items.append({v()})'], lambda: [f'items.insert({pick("0", "-1", "1")}, {v()})'], lambda: [f'items[{pick("0", "-1", "i")}] = {v()}'], lambda: ['items.pop(0)'], lambda: [f'helper({v()})'], lambda: ['go()'],
        lambda: ['pass'], lambda: ['pass  # TODO: your turn'], lambda: ['# a note'] + [f'{n()} = {v()}'], lambda: [f'{n()} = {v()}  # why'], lambda: [f'{n()} = 1; {n()} = 2'], lambda: ['"""text"""'],
        lambda: ['words = """one', '  two', '', 'three"""'], lambda: ['total = (1 +  # one', '    2)'], lambda: ['total = [q for q in items', '         if q]'], lambda: ['total = 1 + \\', '    2'], lambda: ['import time'], lambda: [f'del {n()}'], lambda: [''] + [f'{n()} = {number()}'],
    ]
    if loop:
        plain += [lambda: ['break'], lambda: ['continue'], lambda: [f'if {v()}:', tab + 'continue']]
    if fn:
        plain += [lambda: [f'if {v()}:', tab + 'return'], lambda: [f'if {v()}: return {v()}'], lambda: [f'global {n()}']]
    if deep > 2 or R.random() < 0.6:
        return R.choice(plain)()
    return pick(
        lambda: [f'if {v()}:', *inner()], lambda: [f'if {v()}:', *inner(), 'else:', *inner()], lambda: [f'if {v()}:', *inner(), f'elif {v()}:', *inner(), 'else:', *inner()], lambda: [f'if {v()}: {n()} = 1'],
        lambda: [f'while {v()}:', *inner(True)], lambda: ['while True:', *inner(True)], lambda: [f'for {n()} in range({pick(number(), v())}):', *inner(True)], lambda: [f'for {n()} in range({pick("1, 5", "5, 0, -1", "0, x", "2, 9, 2")}):', *inner(True)],
        lambda: [f'for {n()} in {v()}:', *inner(True)], lambda: ['try:', *inner(), f'except{pick("", " ValueError", " Exception as e")}:', *inner()], lambda: ['with open("f") as f:', *inner()],
    )()


def function(b, tab):
    name, params = pick(('go', ''), ('helper', 'x'), ('helper', 'a, speed'), ('Blink_Twice', ''), ('blink', 'n=1'), ('list', 'x'))
    out = [f'def {name}({params}):']
    if R.random() < 0.3:
        out.append(tab + pick('"""What it does."""', '"""Two\n' + tab + 'lines."""'))
    if R.random() < 0.6:
        out.append(f'{tab}global {pick("speed", "x, count", "n")}')
    out += body(b, 1, tab, False, True)
    if R.random() < 0.4:
        out.append(f'{tab}return {pick(value(b, 1), "(" + value(b, 1) + ")")}')
    return out + pick([''], ['', ''], [])


def imports(b):
    module = b['module']
    return {
        'star': [f'from {module} import *'], 'plain': [f'import {module}'], 'narrow': [f'from {module} import {pick("motors", "buttons", "pixels, RED", "speaker as s")}'], 'none': [], 'two': [f'import time, {module}'],
    }


def program():
    board = R.choice(list(BOARD))
    b = BOARD[board]
    tab = pick('    ', '    ', '  ', '\t')
    top = list(pick(*imports(b).values(), imports(b)['star'], imports(b)['star']))
    extra = ['import time', 'from time import sleep', 'from time import sleep as wait', 'import random', 'from random import randint', 'from random import randint, nope', 'from math import floor, ceil', 'import math',
             'from flight import *', 'from colors import *', 'from colors import RED', 'import nosuch', 'import radio', 'import utility', 'from random import (randint,', 'x = None', 'motors.enable(True)']
    for line in R.sample(extra, R.randint(0, 4)):
        top += [line, '    choice)'] if line.endswith('(randint,') else [line]
    R.shuffle(top) if not any(l.endswith('(randint,') for l in top) else None
    if R.random() < 0.2:
        top = ['"""My program."""', *top]
    if R.random() < 0.3:
        top = [pick('# My program', '# Made with BitsWorkbench 💚 Blocks in, Python out.\n# Device: CodeBot CB3\n'), *top]
    parts = [function(b, tab) for _ in range(pick(0, 0, 1, 2))] + [statement(b, 0, tab) for _ in range(R.randint(2, 6))]
    if R.random() < 0.6:
        R.shuffle(parts)
    # Late imports: below the code that needs them.
    for _ in range(pick(0, 0, 0, 1, 2)):
        parts.insert(R.randint(0, len(parts)), [pick(f'from {b["module"]} import *', 'import time', 'import nosuch', 'from random import randint', 'from math import *')])
    if R.random() < 0.4:
        parts.append(['while True:', *body(b, 1, tab, True, False)])
    lines = top + [''] * pick(0, 1, 2) + [l for part in parts for l in part]
    return {'board': board, 'text': '\n'.join(lines) + pick('\n', '\n', '', '\n\n# the end\n')}


def make(seed, count):
    R.seed(seed)
    out = []
    while len(out) < count:
        p = program()
        try:
            ast.parse(p['text'])
        except SyntaxError:
            continue
        out.append(p)
    return out


MARK = 98321  # the number an edit puts in


class Put(ast.NodeTransformer):
    """The edit taken back: the number that was there, or no added statement."""

    def __init__(self, was):
        self.was = was

    def visit_Constant(self, node):
        return ast.Constant(self.was) if node.value == MARK and self.was is not None else node


class Flat(ast.NodeTransformer):
    """`a and (b and c)` is `a and b and c`: the same values, asked in the same order."""

    def visit_BoolOp(self, node):
        self.generic_visit(node)
        node.values = [v for x in node.values for v in (x.values if isinstance(x, ast.BoolOp) and type(x.op) is type(node.op) else [x])]
        return node


class Fill(ast.NodeTransformer):
    def __init__(self, value):
        self.value = value

    def visit_Name(self, node):
        return self.value if node.id == 'hole98321' else node


def code(tree):
    return ast.dump(tree)


def without_added(tree, added):
    """The program less one statement that `added` picks, and whether there was exactly one. A body left empty is `pass` again."""
    seen = 0
    for node in ast.walk(tree):
        for field in ('body', 'orelse', 'finalbody'):
            block = getattr(node, field, None)
            if isinstance(block, list):
                rest = [s for s in block if not added(s)]
                seen += len(block) - len(rest)
                if len(rest) != len(block):
                    setattr(node, field, rest or [ast.Pass()])
    return seen == 1


def judge(case):
    typed, made, kind = case['typed'], case['python'], case['kind']
    a = ast.parse(typed)
    try:
        b = ast.parse(made)
    except SyntaxError as e:
        return f'no longer Python: {e}'
    if kind == 'as typed':
        return None if code(a) == code(b) else 'another program'
    if kind == 'moved':
        # The value by itself: the print before the mark.
        value = None
        for node in ast.walk(ast.parse(case['alone'])):
            for field in ('body', 'orelse', 'finalbody'):
                block = getattr(node, field, None)
                if isinstance(block, list):
                    for one, two in zip(block, block[1:]):
                        if ast.unparse(two) == 'alone98321':
                            value = one.value.args[0]
        hole = ast.parse(case['hole'])
        want = Fill(value).visit(hole)
        # (A function the value needs is made above it.)
        for tree in (want, b):
            tree.body.sort(key=lambda s: s.name if isinstance(s, ast.FunctionDef) else '')
        return None if code(Flat().visit(want)) == code(Flat().visit(b)) else 'not the value that was put there'
    if kind == 'number':
        was = ast.literal_eval(case['was'])
        if not any(isinstance(n, ast.Constant) and n.value == MARK for n in ast.walk(b)):
            return 'the change is not in it'
        same = code(ast.parse(ast.unparse(Put(was).visit(b)))) == code(ast.parse(ast.unparse(a)))
        return None if same else 'more than the number changed'
    if kind == 'add':
        said = ast.dump(ast.parse(f'print({MARK})').body[0])
        if not without_added(b, lambda s: ast.dump(s) == said):
            return 'not added once'
        return None if code(a) == code(b) else 'more than the added block changed'
    if kind == 'wait':
        # A block that needs an import: that import, once, at the top, and only where the program has none there.
        said = ast.dump(ast.parse(f'time.sleep({MARK})').body[0])
        if not without_added(b, lambda s: ast.dump(s) == said):
            return 'not added once'
        if code(a) == code(b):
            top = [s for s in a.body if not (isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant))]
            for s in top:
                if isinstance(s, ast.Import) and any(n.name == 'time' and not n.asname for n in s.names):
                    return None
                if not isinstance(s, (ast.Import, ast.ImportFrom)) and ast.unparse(s) != 'motors.enable(True)' and not ast.unparse(s).endswith('= None'):
                    break
            return 'the import it needs is missing'
        for i, s in enumerate(b.body):
            if ast.unparse(s) == 'import time':
                del b.body[i]
                break
        return None if code(a) == code(b) else 'more than the block and its import changed'
    raise ValueError(kind)


if __name__ == '__main__':
    if sys.argv[1] == 'make':
        print(json.dumps(make(int(sys.argv[2]), int(sys.argv[3]))))
    else:
        found = []
        for n, case in enumerate(json.load(sys.stdin)):
            why = judge(case)
            if why:
                found.append([n, why])
        print(json.dumps(found))
