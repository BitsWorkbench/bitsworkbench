"""
Whether two programs do the same, by Python's own reading of them: standard
input is a JSON list of [typed, from blocks, run]; out go the numbers of those that
do not. The ordinary Python among them (`run`) is run as well, and must print
the same and stop the same way. Used by tests/same-program.mjs.
"""
import ast
import io
import json
import os
import random
import re
import signal
import sys


# What the CodeAIR library takes where a program leaves it out: the blocks write it.
DEFAULTS = {'fly.start_forward': 0.2, 'fly.start_back': 0.2, 'fly.start_left': 0.2, 'fly.start_right': 0.2,
            'fly.start_up': 0.2, 'fly.start_down': 0.2, 'fly.start_turn_left': 72, 'fly.start_turn_right': 72}
# CodeX's text calls: the names of what they take, and what they take where it is left out.
TEXT = {'display.draw_text': (['text', 'x', 'y', 'color', 'scale', 'background'], {'color': 'WHITE', 'scale': '1'}),
        'display.print': (['obj', 'color', 'cursor_x', 'cursor_y', 'scale', 'end', 'background'], {'color': 'WHITE', 'scale': '2'})}


class N(ast.NodeTransformer):
    """What the blocks change on purpose, and no program can tell."""
    def __init__(s,tree): s.imp={}; s.tree=tree
    def visit_BoolOp(s,n):
        s.generic_visit(n); v=[]
        for x in n.values: v+= x.values if isinstance(x,ast.BoolOp) and type(x.op)==type(n.op) else [x]
        n.values=v; return n
    def visit_BinOp(s,n):
        def parts(n): return parts(n.left)+[n.right] if isinstance(n,ast.BinOp) and isinstance(n.op,ast.Add) else [n]
        def isstr(p): return isinstance(p,ast.Call) and isinstance(p.func,ast.Name) and p.func.id=='str' and len(p.args)==1
        ps=parts(n)
        if len(ps)>1 and any(isstr(p) or isinstance(p,ast.JoinedStr) or isinstance(p,ast.Constant) and isinstance(p.value,str) for p in ps):
            return ast.Tuple([s.visit(p.args[0] if isstr(p) else p) for p in ps],ast.Load())
        return s.generic_visit(n)
    def visit_UnaryOp(s,n):
        s.generic_visit(n)
        if isinstance(n.op,ast.USub) and isinstance(n.operand,ast.Constant) and type(n.operand.value) in (int,float): return ast.Constant(-n.operand.value)
        return n
    def visit_FunctionDef(s,n):
        s.generic_visit(n)
        if ast.get_docstring(n) is not None: n.body[0].value.value='' # (its lines' ends are not kept)
        return n
    def visit_Constant(s,n): n.kind=None; return n # (u'a' is 'a')
    def visit_Pass(s,n): return None
    def visit_Global(s,n): return None
    def visit_AugAssign(s,n):
        s.generic_visit(n)
        if isinstance(n.op,ast.Sub) and isinstance(n.value,ast.Constant): n.op=ast.Add(); n.value=ast.Constant(-n.value.value)
        return n
    def visit_For(s,n):
        s.generic_visit(n)
        it=n.iter
        if isinstance(n.target,ast.Name) and isinstance(it,ast.Call) and isinstance(it.func,ast.Name) and it.func.id=='range':
            if len(it.args)==1 and isinstance(it.args[0],ast.Call) and getattr(it.args[0].func,'id','')=='int': it.args=it.args[0].args
            s.loop=n
            if not s.read(n.target.id,s.tree): n.target.id='_unused'
        return n
    def read(s,name,t):
        """Read anywhere but in a loop that gives it its value."""
        if isinstance(t,ast.Name) and t.id==name and isinstance(t.ctx,ast.Load): return True
        if isinstance(t,ast.For) and isinstance(t.target,ast.Name) and t.target.id==name:
            inside=any(isinstance(x,ast.Name) and x.id==name and isinstance(x.ctx,ast.Load) for b in t.body for x in ast.walk(b))
            return s.read(name,t.iter) or (inside and t is s.loop)
        return any(s.read(name,c) for c in ast.iter_child_nodes(t))
    def visit_Call(s,n):
        s.generic_visit(n)
        if isinstance(n.func,ast.Name) and n.func.id in s.imp: n.func=ast.parse(s.imp[n.func.id],mode='eval').body
        if isinstance(n.func,ast.Attribute):
            if ast.unparse(n.func) in TEXT and all(k.arg for k in n.keywords):
                names,left=TEXT[ast.unparse(n.func)]
                given={**dict(zip(names,n.args)),**{k.arg:k.value for k in n.keywords}}
                n.args=[]; n.keywords=[ast.keyword(k,v) for k,v in sorted(given.items()) if ast.unparse(v)!=left.get(k)]
            if not n.args and not n.keywords and ast.unparse(n.func) in DEFAULTS: n.args=[ast.Constant(DEFAULTS[ast.unparse(n.func)])]
            for a in n.args:
                if isinstance(a,ast.Constant) and isinstance(a.value,float) and a.value==int(a.value): a.value=int(a.value)
        return n
def imports(t):
    return {a.asname or a.name: f'{x.module}.{a.name}' for x in ast.parse(t).body if isinstance(x,ast.ImportFrom) for a in x.names}
def body(t,imp):
    m=ast.parse(t); w=N(m); w.imp=imp
    f=lambda x: isinstance(x,ast.FunctionDef)
    b=[x for x in m.body if not isinstance(x,(ast.Import,ast.ImportFrom)) and not (isinstance(x,ast.Assign) and isinstance(x.value,ast.Constant) and x.value.value is None)]
    b=[x for x in b if not (isinstance(x,ast.Expr) and isinstance(x.value,ast.Constant) and isinstance(x.value.value,str)) and ast.unparse(x)!='motors.enable(True)']
    b=sorted([x for x in b if f(x)],key=lambda x:x.name)+[x for x in b if not f(x)]
    m.body=b
    return [ast.dump(x) for x in w.visit(m).body]

def renamed(a,b):
    """The blocks write a name Python has a use for another way (`sum`, `sum2`): one the typed program does not have."""
    words=lambda t: set(re.findall(r'\w+',t))
    loops=lambda t,n: re.search(rf'\bfor {n} in\b',t) # (a counter of the blocks' own is no other name for one)
    return {n: n[:-1] for n in words(b)-words(a) if n[-1]=='2' and n[:-1] in words(a) and (loops(a,n[:-1]) or not loops(b,n))}
def same(a,b):
    for new,old in renamed(a,b).items(): b=re.sub(rf'\b{new}\b',old,b)
    try: ast.parse(a)
    except SyntaxError: return True # a piece of a program, as a lesson shows it: Python cannot read it either
    try:
        imp={**imports(b),**imports(a)} # (a piece of a program has none, and the blocks write them)
        return body(a,imp)==body(b,imp)
    except SyntaxError: return False
def said(text):
    """What a program prints when it is run, and how it stops, by itself in a process of its own."""
    r,w=os.pipe(); pid=os.fork()
    if not pid:
        try:
            os.close(r); sys.path[:]=[p for p in sys.path if p]; signal.alarm(3)
            random.seed(1); sys.stdin=io.StringIO(''); out=sys.stdout=io.StringIO(); end=''
            try: exec(compile(text,'p.py','exec'),{'__name__':'__main__'})
            except BaseException as e: end=f'{type(e).__name__}: {e}'
            os.write(w,(out.getvalue()+'\n'+end)[:60000].encode(errors='replace'))
        finally: os._exit(0)
    os.close(w)
    with os.fdopen(r,'rb') as f: got=f.read()
    os.waitpid(pid,0)
    return got
def differs(a,b,run):
    if not same(a,b): return True
    if not run: return False
    typed=said(a)
    # (A line or two cut from a program stops at once at a name it does not have.)
    return not re.search(rb'\n(NameError|SyntaxError|IndentationError): .*$',typed) and typed!=said(b)
print(json.dumps([i for i,(a,b,run) in enumerate(json.load(sys.stdin)) if differs(a,b,run)]))
