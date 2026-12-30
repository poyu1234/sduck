// ------------------------------------------------------------
// Arithmetic typed into an amount field: "120+85*2", "(300+60)/4".
// A small parser rather than eval: only numbers, + − × ÷ and brackets.
// ------------------------------------------------------------

/** Full-width digits and symbols (Chinese input methods), × ÷ and the various minus signs → ASCII; thousands separators dropped. */
function normalize(text: string): string {
    return text.normalize('NFKC')
        .replace(/[×✕xX]/g, '*')
        .replace(/[÷∕]/g, '/')
        .replace(/[−–—]/g, '-')
        .replace(/\s+/g, '')
        .replace(/^=/, '')
        .replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
}

/** True when there is something to work out, not just a (signed) number. */
export const isExpression = (text: string): boolean => /[+\-*/()]/.test(normalize(text).replace(/^[+-]/, ''));

/**
 * The value of a number or an expression; null when it has none (empty,
 * unknown characters, division by zero). An operator or bracket still open
 * at the end is ignored, as on a calculator: "90+" is 90, "(90+5" is 95.
 */
export function evaluateAmount(text: string): number | null {
    const source = normalize(text).replace(/[+\-*/(]+$/, '');
    const tokens = source.match(/\d+\.?\d*|\.\d+|[+\-*/()]/g) ?? [];
    if (tokens.length === 0 || tokens.join('') !== source) return null;
    let at = 0;

    // Each level returns NaN on a syntax error; NaN carries through the rest
    const factor = (): number => {
        const t = tokens[at++];
        if (t === '-') return -factor();
        if (t === '+') return factor();
        if (t === '(') {
            const v = sum();
            if (at < tokens.length && tokens[at++] !== ')') return NaN;
            return v;
        }
        return t === undefined ? NaN : Number(t);
    };
    const product = (): number => {
        let v = factor();
        while (tokens[at] === '*' || tokens[at] === '/') v = tokens[at++] === '*' ? v * factor() : v / factor();
        return v;
    };
    const sum = (): number => {
        let v = product();
        while (tokens[at] === '+' || tokens[at] === '-') v = tokens[at++] === '+' ? v + product() : v - product();
        return v;
    };

    const value = sum();
    // toPrecision hides binary noise (0.1 + 0.2)
    return at === tokens.length && Number.isFinite(value) ? Number(value.toPrecision(12)) : null;
}

/** What an amount field stores for the typed text: '' when it has no value. Results are rounded to `digits`; a plain number is kept as typed. */
export function amountText(text: string, digits: number): string {
    const value = evaluateAmount(text);
    if (value === null) return '';
    const unit = 10 ** digits;
    return String(isExpression(text) ? Math.round(value * unit) / unit : value);
}
