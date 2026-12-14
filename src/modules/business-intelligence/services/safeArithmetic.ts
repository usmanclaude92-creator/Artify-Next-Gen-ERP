/**
 * Arithmetic expression evaluator for BI calculated fields.
 *
 * Replaces `new Function(...)`, which needs 'unsafe-eval' in the production
 * Content-Security-Policy (vercel.json). Supports what the old code accepted after its
 * character allow-list: numbers, + - * / **, unary + and -, and parentheses. Follows the
 * JavaScript grammar, so the results match the previous evaluation:
 *  - `**` is right associative and a unary operand cannot be its left side (`-2 ** 2` is invalid);
 *  - `++` and `--` are invalid tokens (`5--3` is invalid, `5 - -3` is 8);
 *  - numbers with leading zeros (`01`, `00.5`) are invalid, as they are in strict mode;
 *  - division by zero returns Infinity and the caller decides what to do with it.
 * Unbalanced parentheses that the old wrapper happened to close (`1) + (2`) are invalid here.
 *
 * Throws on any invalid input; callers treat that as "no value".
 */
type Token = { kind: 'num'; value: number } | { kind: 'op'; value: '+' | '-' | '*' | '/' | '**' | '(' | ')' };

const NUMBER = /^(?:\d+\.?\d*|\.\d+)/;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const rest = source.slice(i);
    const num = NUMBER.exec(rest);
    if (num) {
      const text = num[0];
      if (/^0\d/.test(text)) throw new Error('Leading zeros are not allowed');
      tokens.push({ kind: 'num', value: Number(text) });
      i += text.length;
      continue;
    }
    if (rest.startsWith('**')) {
      tokens.push({ kind: 'op', value: '**' });
      i += 2;
      continue;
    }
    if (rest.startsWith('++') || rest.startsWith('--')) throw new Error('Increment and decrement are not allowed');
    if ('+-*/()'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch as '+' | '-' | '*' | '/' | '(' | ')' });
      i++;
      continue;
    }
    throw new Error(`Unexpected character "${ch}"`);
  }
  return tokens;
}

export function evaluateArithmetic(source: string): number {
  const tokens = tokenize(source);
  let pos = 0;

  const peekOp = (): string | null => {
    const t = tokens[pos];
    return t && t.kind === 'op' ? t.value : null;
  };

  const primary = (): number => {
    const t = tokens[pos];
    if (!t) throw new Error('Unexpected end of expression');
    if (t.kind === 'num') {
      pos++;
      return t.value;
    }
    if (t.value !== '(') throw new Error(`Unexpected "${t.value}"`);
    pos++;
    const inner = additive();
    if (peekOp() !== ')') throw new Error('Missing closing parenthesis');
    pos++;
    return inner;
  };

  const unaryOperand = (): number => {
    const op = peekOp();
    if (op === '+' || op === '-') {
      pos++;
      const v = unaryOperand();
      return op === '-' ? -v : v;
    }
    return primary();
  };

  // ExponentiationExpression: a unary expression, or a primary ** exponentiation.
  const exponent = (): number => {
    const op = peekOp();
    if (op === '+' || op === '-') return unaryOperand();
    const base = primary();
    if (peekOp() === '**') {
      pos++;
      return base ** exponent();
    }
    return base;
  };

  const multiplicative = (): number => {
    let value = exponent();
    for (let op = peekOp(); op === '*' || op === '/'; op = peekOp()) {
      pos++;
      const right = exponent();
      value = op === '*' ? value * right : value / right;
    }
    return value;
  };

  function additive(): number {
    let value = multiplicative();
    for (let op = peekOp(); op === '+' || op === '-'; op = peekOp()) {
      pos++;
      const right = multiplicative();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  }

  const result = additive();
  if (pos < tokens.length) throw new Error('Unexpected trailing input');
  return result;
}
