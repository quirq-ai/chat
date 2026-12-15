// A small, safe calculator: it parses the expression itself (no eval) and knows only arithmetic,
// a few constants and the usual functions.
const MAX_LENGTH = 500;
const MAX_DEPTH = 60;

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };

const FUNCTIONS: Record<string, { min: number; max: number; fn: (...a: number[]) => number }> = {
  sqrt: { min: 1, max: 1, fn: Math.sqrt },
  cbrt: { min: 1, max: 1, fn: Math.cbrt },
  abs: { min: 1, max: 1, fn: Math.abs },
  sign: { min: 1, max: 1, fn: Math.sign },
  floor: { min: 1, max: 1, fn: Math.floor },
  ceil: { min: 1, max: 1, fn: Math.ceil },
  trunc: { min: 1, max: 1, fn: Math.trunc },
  round: {
    min: 1,
    max: 2,
    fn: (x, digits = 0) => {
      const f = 10 ** Math.trunc(digits);
      return Math.round(x * f) / f;
    },
  },
  exp: { min: 1, max: 1, fn: Math.exp },
  ln: { min: 1, max: 1, fn: Math.log },
  log: { min: 1, max: 2, fn: (x, base) => (base === undefined ? Math.log10(x) : Math.log(x) / Math.log(base)) },
  log10: { min: 1, max: 1, fn: Math.log10 },
  log2: { min: 1, max: 1, fn: Math.log2 },
  sin: { min: 1, max: 1, fn: Math.sin },
  cos: { min: 1, max: 1, fn: Math.cos },
  tan: { min: 1, max: 1, fn: Math.tan },
  asin: { min: 1, max: 1, fn: Math.asin },
  acos: { min: 1, max: 1, fn: Math.acos },
  atan: { min: 1, max: 1, fn: Math.atan },
  atan2: { min: 2, max: 2, fn: Math.atan2 },
  sinh: { min: 1, max: 1, fn: Math.sinh },
  cosh: { min: 1, max: 1, fn: Math.cosh },
  tanh: { min: 1, max: 1, fn: Math.tanh },
  pow: { min: 2, max: 2, fn: Math.pow },
  hypot: { min: 1, max: 10, fn: Math.hypot },
  min: { min: 1, max: 50, fn: Math.min },
  max: { min: 1, max: 50, fn: Math.max },
  factorial: { min: 1, max: 1, fn: (x) => factorial(x) },
};

type Token = { kind: "num"; value: number } | { kind: "name"; value: string } | { kind: "op"; value: string };

function tokenize(src: string): Token[] {
  const s = src.replace(/\*\*/g, "^").replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
  const tokens: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(s[i + 1] ?? ""))) {
      const m = /^(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i));
      if (!m) throw new Error(`I can't read the number at "${s.slice(i, i + 10)}".`);
      tokens.push({ kind: "num", value: Number(m[0].replace(/_/g, "")) });
      i += m[0].length;
    } else if (/[a-zA-Z]/.test(c)) {
      const m = /^[a-zA-Z][a-zA-Z0-9]*/.exec(s.slice(i))!;
      tokens.push({ kind: "name", value: m[0].toLowerCase() });
      i += m[0].length;
    } else if ("+-*/%^(),!".includes(c)) {
      tokens.push({ kind: "op", value: c });
      i++;
    } else {
      throw new Error(`"${c}" is not something the calculator knows.`);
    }
  }
  return tokens;
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0) throw new Error("factorial needs a whole number of 0 or more.");
  if (n > 170) return Infinity;
  let r = 1;
  for (let k = 2; k <= n; k++) r *= k;
  return r;
}

/** Evaluates an arithmetic expression. Throws an Error with a readable message if it can't. */
export function evaluate(expression: string): number {
  if (expression.length > MAX_LENGTH) throw new Error(`Keep the expression under ${MAX_LENGTH} characters.`);
  const tokens = tokenize(expression);
  if (!tokens.length) throw new Error("The expression is empty.");
  let pos = 0;
  let depth = 0;

  const peek = () => tokens[pos];
  const isOp = (v: string) => peek()?.kind === "op" && peek()!.value === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`Expected "${v}".`);
    pos++;
  };
  const nest = <T>(f: () => T): T => {
    if (++depth > MAX_DEPTH) throw new Error("The expression is nested too deeply.");
    try {
      return f();
    } finally {
      depth--;
    }
  };

  // expr := term (("+" | "-") term)*
  const expr = (): number =>
    nest(() => {
      let v = term();
      while (isOp("+") || isOp("-")) v = tokens[pos++].value === "+" ? v + term() : v - term();
      return v;
    });
  // term := unary (("*" | "/" | "%") unary)*
  const term = (): number => {
    let v = unary();
    while (isOp("*") || isOp("/") || isOp("%")) {
      const op = tokens[pos++].value;
      const r = unary();
      if ((op === "/" || op === "%") && r === 0) throw new Error("Division by zero.");
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  };
  // unary := ("-" | "+") unary | power      (so -2^2 is -4)
  const unary = (): number =>
    nest(() => {
      if (isOp("-")) return pos++, -unary();
      if (isOp("+")) return pos++, unary();
      return power();
    });
  // power := postfix ("^" unary)?          (right to left: 2^3^2 is 2^9)
  const power = (): number => {
    const base = postfix();
    if (isOp("^")) {
      pos++;
      return base ** unary();
    }
    return base;
  };
  // postfix := primary "!"*
  const postfix = (): number => {
    let v = primary();
    while (isOp("!")) {
      pos++;
      v = factorial(v);
    }
    return v;
  };
  const primary = (): number => {
    const t = peek();
    if (!t) throw new Error("The expression ends too soon.");
    if (t.kind === "num") return pos++, t.value;
    if (t.kind === "op" && t.value === "(") {
      pos++;
      const v = expr();
      expect(")");
      return v;
    }
    if (t.kind === "name") {
      pos++;
      const f = FUNCTIONS[t.value];
      if (f && isOp("(")) {
        pos++;
        const args: number[] = [];
        if (!isOp(")")) {
          args.push(expr());
          while (isOp(",")) {
            pos++;
            args.push(expr());
          }
        }
        expect(")");
        if (args.length < f.min || args.length > f.max) {
          const want = f.min === f.max ? `${f.min}` : `${f.min} to ${f.max}`;
          throw new Error(`${t.value} takes ${want} value${f.max === 1 ? "" : "s"}.`);
        }
        return f.fn(...args);
      }
      if (t.value in CONSTANTS) return CONSTANTS[t.value];
      throw new Error(`"${t.value}" is not a function or constant the calculator knows.`);
    }
    throw new Error(`Unexpected "${t.value}".`);
  };

  const v = expr();
  if (pos < tokens.length) throw new Error(`Unexpected "${tokens[pos].value}" after the expression.`);
  return v;
}

/** The result as a person would write it: exact for whole numbers, else 15 significant digits. */
export function formatNumber(v: number): string {
  if (Number.isNaN(v)) return "not a number (the expression is undefined)";
  if (!Number.isFinite(v)) return v > 0 ? "infinity (too large)" : "-infinity (too large)";
  if (Number.isSafeInteger(v)) return String(v);
  if (Number.isInteger(v)) return `${v.toPrecision(15)} (approximately; too large to be exact)`;
  return String(Number(v.toPrecision(15)));
}
