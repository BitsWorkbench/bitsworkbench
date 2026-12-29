"""
For tests/typed-names.mjs: what each name in a program is bound to, as Python's own
compiler has it (the symtable module).

  python3 typed-names.py    reads [program], prints for each {place: [name, scope]}, `scope` a
                            number for each function, class or comprehension and null for the program;
                            null for one Python does not take
"""
import ast
import json
import re
import symtable
import sys
import warnings

warnings.simplefilter('ignore', SyntaxWarning)
COMPREHENSIONS = {ast.ListComp: 'listcomp', ast.SetComp: 'setcomp', ast.GeneratorExp: 'genexpr', ast.DictComp: 'dictcomp'}


class Folded:
    """A comprehension Python folds into the scope around it, and has no table of: its own names are those it gives a value."""

    def __init__(self, own):
        self.own = own

    def get_type(self):
        return 'function'


def given(node):
    """The names a function gives a value itself. (Its table has those of the comprehensions folded into it too.)"""
    names = {one.arg for one in ast.walk(node.args) if isinstance(one, ast.arg)}
    left = [(one, False) for one in node.body]
    while left:
        one, inner = left.pop()
        if isinstance(one, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(one.name)
            continue
        if isinstance(one, ast.Lambda):
            continue
        if isinstance(one, ast.NamedExpr):
            names.add(one.target.id)
        elif isinstance(one, ast.Name) and not isinstance(one.ctx, ast.Load) and not inner:
            names.add(one.id)
        names |= {name for name in (getattr(one, 'rest', None), getattr(one, 'name', None)) if isinstance(name, str)}
        names |= {(a.asname or a.name.split('.')[0]) for a in getattr(one, 'names', []) if isinstance(a, ast.alias)}
        left += [(child, inner or type(one) in COMPREHENSIONS) for child in ast.iter_child_nodes(one)]
    return names


class Reader:
    def __init__(self, source):
        self.source, self.lines = source, source.split('\n')
        self.starts = [0]
        for line in self.lines:
            self.starts.append(self.starts[-1] + len(line) + 1)
        self.parent, self.left, self.tables, self.out, self.given = {}, {}, [], {}, {}
        top = symtable.symtable(source, 'program', 'exec')
        self.keep(top, None)
        self.go(ast.parse(source), top)

    def keep(self, table, parent):
        self.tables.append(table)
        self.parent[id(table)] = parent
        return table

    def child(self, table, name, line):
        """The next scope of this name on this line, in the order Python meets them."""
        holder = table
        while isinstance(holder, Folded):
            holder = self.parent[id(holder)]
        left = self.left.setdefault(id(holder), list(holder.get_children()))
        for i, one in enumerate(left):
            if one.get_name() == name and one.get_lineno() == line:
                return self.keep(left.pop(i), table)
        return None

    def owner(self, table, name):
        first = True
        while table is not None and table.get_type() != 'module':
            if first or table.get_type() != 'class':
                if isinstance(table, Folded):
                    if name in table.own:
                        return table
                else:
                    try:
                        symbol = table.lookup(name)
                    except KeyError:
                        symbol = None
                    if symbol and symbol.is_declared_global():
                        return None
                    if symbol and symbol.is_local() and name not in self.given.get(id(table), {name}):
                        symbol = None
                    if symbol and symbol.is_local() and not symbol.is_free():
                        return table
                    if symbol and symbol.is_global():
                        return None
            first = False
            table = self.parent[id(table)]
        return None

    def at(self, line, column):
        return self.starts[line - 1] + len(self.lines[line - 1].encode()[:column].decode())

    def put(self, at, name, table):
        owner = self.owner(table, name)
        self.out[at] = [name, None if owner is None else next(i for i, t in enumerate(self.tables) if t is owner)]

    def word(self, at, name, table):
        found = re.compile(r'\b' + re.escape(name) + r'\b').search(self.source, at)
        self.put(found.start(), name, table)
        return found.end()

    def inputs(self, args, table):
        for one in [*args.posonlyargs, *args.args, args.vararg, *args.kwonlyargs, args.kwarg]:
            if one:
                self.put(self.at(one.lineno, one.col_offset), one.arg, table)

    def go(self, node, table):
        if isinstance(node, list):
            for one in node:
                self.go(one, table)
            return
        if not isinstance(node, ast.AST):
            return
        start = self.at(node.lineno, node.col_offset) if hasattr(node, 'lineno') else 0
        if isinstance(node, ast.Name):
            self.put(start, node.id, table)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            hints = [one.annotation for one in ast.walk(node.args) if isinstance(one, ast.arg)]
            self.go([*node.decorator_list, *node.args.defaults, *node.args.kw_defaults, *hints, node.returns], table)
            self.word(start + 4, node.name, table)
            first = node.decorator_list[0].lineno if node.decorator_list else node.lineno
            inside = self.child(table, node.name, first) or self.child(table, node.name, node.lineno)
            self.given[id(inside)] = given(node)
            self.inputs(node.args, inside)
            self.go(node.body, inside)
        elif isinstance(node, ast.Lambda):
            self.go([*node.args.defaults, *node.args.kw_defaults], table)
            inside = self.child(table, 'lambda', node.lineno)
            self.inputs(node.args, inside)
            self.go(node.body, inside)
        elif isinstance(node, ast.ClassDef):
            self.go([*node.decorator_list, *node.bases, *node.keywords], table)
            self.word(start + 5, node.name, table)
            self.go(node.body, self.child(table, node.name, node.lineno))
        elif type(node) in COMPREHENSIONS:
            self.go(node.generators[0].iter, table)
            inside = self.child(table, COMPREHENSIONS[type(node)], node.lineno)
            if inside is None:
                inside = self.keep(Folded({n.id for g in node.generators for n in ast.walk(g.target) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}), table)
            for i, part in enumerate(node.generators):
                self.go([part.target, *([part.iter] if i else []), *part.ifs], inside)
            self.go([node.key, node.value] if isinstance(node, ast.DictComp) else node.elt, inside)
        elif isinstance(node, (ast.Global, ast.Nonlocal)):
            at = start + 6
            for name in node.names:
                at = self.word(at, name, table)
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            for one in node.names:
                if one.asname:
                    self.put(self.at(one.end_lineno, one.end_col_offset) - len(one.asname), one.asname, table)
                elif one.name != '*':
                    self.put(self.at(one.lineno, one.col_offset), one.name.split('.')[0], table)
        elif isinstance(node, ast.ExceptHandler):
            self.go(node.type, table)
            if node.name:
                self.word(self.source.index(' as ', start) + 4, node.name, table)
            self.go(node.body, table)
        else:
            if isinstance(node, (ast.MatchAs, ast.MatchStar)) and node.name:
                self.put(self.at(node.end_lineno, node.end_col_offset) - len(node.name), node.name, table)
            if isinstance(node, ast.MatchMapping) and node.rest:
                self.word(self.source.index('**', start) + 2, node.rest, table)
            for one in ast.iter_child_nodes(node):
                self.go(one, table)


out = []
for source in json.load(sys.stdin):
    try:
        out.append(Reader(source).out)
    except SyntaxError:
        out.append(None)
print(json.dumps(out))
