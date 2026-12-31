/**
 * What src/blocks/names.js says each name in a program is bound to is what
 * Python's own compiler says (typed-names.py), on random programs and on ones
 * that use every way Python has to give a name a value. The check of a change
 * in blocks (docs/typed-programs.md, "What a name means") rests on it.
 * SEED and COUNT pick other programs.
 */
import { spawnSync } from 'node:child_process'
import { namesIn } from '../src/blocks/names.js'

const { SEED = '1', COUNT = '1500' } = process.env
const python = (file, args, input) => {
  const run = spawnSync('python3', [new URL(file, import.meta.url).pathname, ...args], { input, encoding: 'utf8', maxBuffer: 1 << 29 })
  if (run.status) throw new Error(run.stderr)
  return JSON.parse(run.stdout)
}
const HARD = [
  'def f(a, b=c, *d, **e):\n    global g\n    g = a\n    def h():\n        nonlocal a\n        a += b\n        return lambda x, y=a: x + y + z\n    return h\n',
  'x = 1\nclass K:\n    x = 2\n    y = x\n    def m(self):\n        return x + y\n    z = [x for q in range(x)]\n',
  'def f():\n    try:\n        import os.path as p, sys\n        import xml.dom\n        from a import b as c, d\n        from e import (g as h,\n            i)\n    except (E, F) as err:\n        print(err, xml, h, i)\n    with open(p) as u, open(c) as v:\n        del u\n    for i, (j, k) in v:\n        t[i] = j\n    return c, d, sys, k\n',
  'n = 5\ndef f(n):\n    if (m := n) > 1:\n        return [m2 := m, [n for n in range(n) if n], [last := q for q in n]]\n    return {k: v for k, v in m.items()}, last\n',
  'def f():\n    match p:\n        case [a, *b]:\n            print(a, b)\n        case {"x": c, **d} if c:\n            print(c, d)\n        case P(q=r) as s:\n            print(r, s)\n        case A.b | _:\n            pass\n',
  'def o():\n    v = 1\n    def i():\n        global v\n        v = 2\n        def j():\n            return v\n        return j\n    return v\n',
  "@deco(a)\ndef f(x: int = y) -> str:\n    z: int = 3\n    w: str\n    print(f'{x} {q!r:>{w}} {z=}')\n    async def g():\n        async for t in x:\n            await t\n    return w\n",
  'def f():\n    for i in range(3):\n        pass\n    else:\n        e = i\n    while e:\n        e -= 1\n    a = b = c = e\n    a.b = c[b] = a\n    x, *y = a\n    return x, y\n',
  'def f(x):\n    del x\n    print(x, sep=x, end=y)\n    def x(): pass\n    class y: pass\n    return x(y)\n',
  'a = lambda *b, c=d, **e: (b, c, e)\ndef f():\n    return [(i, j) for i in a for j in i if j for k in j]\n',
  'def f():\n    y = 1\n    class C:\n        nonlocal y\n        y = 2\n        def g(self):\n            return y, C\n    return C\n',
  '@a.b(c)\ndef f():\n    @p.q\n    def g(): return c\n    return [lambda: i for i in g() for g in i]\n',
  'def f(a):\n    def g(b=a, *, c: a = b) -> b:\n        return {**b, "x": c}\n    return (yield a)\n',
]
const texts = [...HARD, ...python('typed-canvas.py', ['make', SEED, COUNT]).map(({ text }) => text)]
const want = python('typed-names.py', [], JSON.stringify(texts))
let [names, wrong] = [0, 0]
texts.forEach((text, i) => {
  if (!want[i]) return void (wrong++, console.log(`  FAIL  Python does not take this one\n${text}`))
  const [there, back] = [new Map(), new Map()]
  const got = new Map(namesIn(text, { owners: true }).filter((n) => n.kind !== 'keyword').map((n) => [n.from, n]))
  const off = []
  for (const [place, [name, scope]] of Object.entries(want[i])) {
    const mine = got.get(Number(place))
    names++
    got.delete(Number(place))
    if (!mine) off.push(`${name} at ${place} is missed`)
    else if (!mine.owner !== (scope === null)) off.push(`${name} at ${place}: ${mine.owner ? 'a scope of its own' : "the program's"}`)
    else if (mine.owner) {
      // Which of the scopes: one here for each one there.
      if (!there.has(mine.owner)) there.set(mine.owner, scope)
      if (!back.has(scope)) back.set(scope, mine.owner)
      if (there.get(mine.owner) !== scope || back.get(scope) !== mine.owner) off.push(`${name} at ${place}: another scope`)
    }
  }
  for (const [place, { name }] of got) off.push(`${name} at ${place} is no name`)
  if (off.length && ++wrong <= 5) console.log(`  FAIL  ${off.join('; ')}\n${text}`)
})
console.log(`  ${wrong ? 'FAIL' : 'ok'}  ${names} names in ${texts.length} programs are bound as Python binds them (${wrong} programs not)`)
process.exit(wrong ? 1 : 0)
