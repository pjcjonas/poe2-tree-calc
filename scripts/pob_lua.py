"""Parser for the subset of Lua used by Path of Building's generated data files.

It understands table constructors, strings, numbers (incl. hex), booleans, nil, dotted names
(SkillType.Attack), function calls (mod("X", "MORE", nil, ModFlag.Attack)), simple arithmetic,
and skips function bodies. Values come back as plain Python data:

  table with only array items -> list
  table with keys             -> dict (array items, if any, under integer keys 1..n)
  name / dotted name          -> Name("SkillType.Attack")
  call                        -> Call("mod", [args])
  function ... end            -> Func()
"""
import re
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Name:
    name: str


@dataclass
class Call:
    fn: str
    args: list = field(default_factory=list)


@dataclass
class Func:
    pass


TOKEN_RE = re.compile(r"""
    (?P<ws>\s+|--\[(?P<eq>=*)\[.*?\](?P=eq)\]|--[^\n]*)
  | (?P<num>0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)
  | (?P<str>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')
  | (?P<lstr>\[(?P<leq>=*)\[.*?\](?P=leq)\])
  | (?P<name>[A-Za-z_][A-Za-z0-9_]*)
  | (?P<op>\.\.\.|\.\.|==|~=|<=|>=|[{}\[\]()=,;.:+\-*/%^#<>])
""", re.S | re.X)

ESC = {"n": "\n", "t": "\t", "r": "\r", "\\": "\\", '"': '"', "'": "'", "\n": "\n"}


def tokenize(src):
    out = []
    pos = 0
    n = len(src)
    while pos < n:
        m = TOKEN_RE.match(src, pos)
        if not m:
            raise SyntaxError(f"bad char {src[pos]!r} at {pos}: {src[pos:pos+40]!r}")
        pos = m.end()
        kind = m.lastgroup
        if kind in ("ws", "eq"):
            continue
        text = m.group(kind)
        if kind == "num":
            out.append(("num", int(text, 16) if text[:2].lower() == "0x" else float(text)))
        elif kind == "str":
            body = text[1:-1]
            out.append(("str", re.sub(r"\\(.)", lambda e: ESC.get(e.group(1), e.group(1)), body, flags=re.S)))
        elif kind in ("lstr", "leq"):
            t = m.group("lstr")
            k = t.index("[", 1) + 1
            out.append(("str", t[k:-k].lstrip("\n")))
        elif kind == "name":
            out.append(("name", text))
        else:
            out.append(("op", text))
    out.append(("eof", None))
    return out


BLOCK_OPEN = {"function", "if", "do", "repeat"}   # "for"/"while" open with their own "do"


class Parser:
    def __init__(self, src):
        self.t = tokenize(src)
        self.i = 0

    def peek(self, k=0):
        return self.t[self.i + k]

    def next(self):
        tok = self.t[self.i]
        self.i += 1
        return tok

    def accept(self, kind, val=None):
        tok = self.t[self.i]
        if tok[0] == kind and (val is None or tok[1] == val):
            self.i += 1
            return tok
        return None

    def expect(self, kind, val=None):
        tok = self.accept(kind, val)
        if not tok:
            raise SyntaxError(f"expected {val or kind}, got {self.t[self.i]} near token {self.i}")
        return tok

    # ---- statements: only what the data files use ----
    def chunk(self, nested=False):
        """Returns (assignments dict, return value).

        A top-level `return function(...) <body> end` (how PoB wraps skill and stat-map files)
        is unwrapped: its body is parsed as a chunk too and merged in.
        """
        env, ret = {}, None
        while self.peek()[0] != "eof":
            tok = self.peek()
            if nested and tok == ("name", "end"):
                self.next()
                break
            if tok == ("name", "return"):
                self.next()
                if self.peek() == ("name", "function"):
                    self.next()
                    self.call_args_names()
                    inner_env, inner_ret = self.chunk(nested=True)
                    env.update(inner_env)
                    ret = inner_ret
                else:
                    ret = self.expr()
            elif tok == ("name", "local"):
                self.next()
                if self.accept("name", "function"):
                    self.skip_function_after_keyword()
                    continue
                names = [self.expect("name")[1]]
                while self.accept("op", ","):
                    names.append(self.expect("name")[1])
                if self.accept("op", "="):
                    vals = [self.expr()]
                    while self.accept("op", ","):
                        vals.append(self.expr())
                    for nm, v in zip(names, vals):
                        env[nm] = v
            elif tok == ("name", "function"):
                self.next()
                self.skip_function_after_keyword()
            elif tok[0] == "name":
                target = self.lvalue()
                if self.accept("op", "="):
                    env[target] = self.expr()
                # else: a bare call statement, already consumed
            else:
                self.next()
            self.accept("op", ";")
        return env, ret

    def call_args_names(self):
        self.expect("op", "(")
        while not self.accept("op", ")"):
            self.next()

    def lvalue(self):
        """name / name.field / name["key"] / name[expr]; returns a string path."""
        path = self.expect("name")[1]
        while True:
            if self.accept("op", "."):
                path += "." + self.expect("name")[1]
            elif self.peek() == ("op", "[") and self.peek(1)[0] != "op":
                self.next()
                k = self.expr()
                self.expect("op", "]")
                path += f"[{k.name if isinstance(k, Name) else k}]"
            elif self.peek() == ("op", "("):
                self.call_args()
            else:
                return path

    def skip_function_after_keyword(self):
        """Skip to the matching 'end' of a function whose 'function' keyword was consumed."""
        depth = 1
        while depth:
            kind, val = self.next()
            if kind == "eof":
                raise SyntaxError("unterminated function")
            if kind == "name":
                if val in BLOCK_OPEN:
                    depth += 1
                elif val in ("end", "until"):
                    depth -= 1
        return Func()

    # ---- expressions ----
    BINOPS = {"or": 1, "and": 2, "<": 3, ">": 3, "<=": 3, ">=": 3, "~=": 3, "==": 3, "..": 4,
              "+": 5, "-": 5, "*": 6, "/": 6, "%": 6, "^": 8}

    def expr(self, min_prec=0):
        left = self.unary()
        while True:
            kind, val = self.peek()
            if kind not in ("op", "name") or val not in self.BINOPS:
                break
            prec = self.BINOPS[val]
            if prec < min_prec:
                break
            self.next()
            right = self.expr(prec + (0 if val in ("..", "^") else 1))
            left = self.binop(val, left, right)
        return left

    @staticmethod
    def binop(op, a, b):
        if isinstance(a, (int, float)) and isinstance(b, (int, float)):
            try:
                return {"+": a + b, "-": a - b, "*": a * b, "/": a / b if b else 0, "%": a % b if b else 0, "^": a ** b}.get(op, Call(op, [a, b]))
            except Exception:
                pass
        if op == ".." and isinstance(a, str) and isinstance(b, str):
            return a + b
        return Call(op, [a, b])

    def unary(self):
        if self.accept("op", "-"):
            v = self.expr(7)
            return -v if isinstance(v, (int, float)) else Call("neg", [v])
        if self.accept("name", "not"):
            return Call("not", [self.expr(7)])
        if self.accept("op", "#"):
            return Call("len", [self.expr(7)])
        return self.postfix(self.primary())

    def primary(self):
        kind, val = self.next()
        if kind == "num" or kind == "str":
            return val
        if kind == "op" and val == "{":
            return self.table()
        if kind == "op" and val == "(":
            v = self.expr()
            self.expect("op", ")")
            return v
        if kind == "op" and val == "...":
            return Name("...")
        if kind == "name":
            if val == "nil":
                return None
            if val == "true":
                return True
            if val == "false":
                return False
            if val == "function":
                return self.skip_function_after_keyword()
            return Name(val)
        raise SyntaxError(f"unexpected {kind} {val!r} at token {self.i}")

    def postfix(self, v):
        while True:
            if self.peek() == ("op", ".") and isinstance(v, Name):
                self.next()
                v = Name(v.name + "." + self.expect("name")[1])
            elif self.peek() == ("op", ":") and isinstance(v, Name):
                self.next()
                v = Name(v.name + ":" + self.expect("name")[1])
            elif self.peek() == ("op", "["):
                self.next()
                k = self.expr()
                self.expect("op", "]")
                v = Call("index", [v, k])
            elif self.peek() == ("op", "("):
                v = Call(v.name if isinstance(v, Name) else "?", self.call_args())
            elif self.peek()[0] == "str" and isinstance(v, Name):
                v = Call(v.name, [self.next()[1]])
            elif self.peek() == ("op", "{") and isinstance(v, Name):
                self.next()
                v = Call(v.name, [self.table()])
            else:
                return v

    def call_args(self):
        self.expect("op", "(")
        args = []
        if not self.accept("op", ")"):
            args.append(self.expr())
            while self.accept("op", ","):
                args.append(self.expr())
            self.expect("op", ")")
        return args

    def table(self):
        arr, d = [], {}
        while not self.accept("op", "}"):
            if self.peek() == ("op", "["):
                self.next()
                k = self.expr()
                self.expect("op", "]")
                self.expect("op", "=")
                key = k.name if isinstance(k, Name) else (int(k) if isinstance(k, float) and k.is_integer() else k)
                d[key] = self.expr()
            elif self.peek()[0] == "name" and self.peek(1) == ("op", "="):
                key = self.next()[1]
                self.next()
                d[key] = self.expr()
            else:
                arr.append(self.expr())
            if not self.accept("op", ","):
                self.accept("op", ";")
        if not d:
            return arr
        for i, v in enumerate(arr):
            d[i + 1] = v
        return d


def parse(src):
    return Parser(src).chunk()


def num(v):
    """Lua numbers come back as floats: turn whole ones into ints."""
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return v
