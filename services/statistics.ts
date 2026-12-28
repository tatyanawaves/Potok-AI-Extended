/** p-values and intervals for ./calcCore, checked against R in test/calc.test.ts. Pure. */

const LANCZOS = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
const lnGamma = (x: number): number => {
    if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
    const z = x - 1, t = z + 7.5;
    return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(LANCZOS.reduce((sum, c, i) => sum + c / (z + i + 1), 0.99999999999980993));
};

const TINY = 1e-300;
/** Lentz's way of working out a continued fraction b0 + a1/(b1 + a2/(b2 + …)). */
const fraction = (b0: number, term: (i: number) => [a: number, b: number]): number => {
    let f = b0 || TINY, c = f, d = 0;
    for (let i = 1; i < 10_000; i++) {
        const [a, b] = term(i);
        d = 1 / ((b + a * d) || TINY);
        c = (b + a / c) || TINY;
        f *= c * d;
        if (Math.abs(c * d - 1) < 1e-15) break;
    }
    return f;
};

/** The regularised incomplete beta function. */
const beta = (x: number, a: number, b: number): number => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    if (x > (a + 1) / (a + b + 2)) return 1 - beta(1 - x, b, a);
    const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log1p(-x)) / a;
    return front / fraction(1, i => {
        const m = Math.floor(i / 2);
        return [i % 2 ? -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1)) : m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m)), 1];
    });
};

/** Two-sided p-value of Student's t. */
export const tTwoSided = (t: number, df: number): number => beta(df / (df + t * t), df / 2, 0.5);

/** The t that leaves `p` in both tails together. */
export const tCritical = (p: number, df: number): number => {
    let low = 0, high = 1;
    while (tTwoSided(high, df) > p) high *= 2;
    for (let i = 0; i < 200 && high - low > 1e-14 * high; i++) {
        const middle = (low + high) / 2;
        if (tTwoSided(middle, df) > p) low = middle; else high = middle;
    }
    return (low + high) / 2;
};

/** Upper tail of the chi-squared distribution. */
export const chi2Upper = (x: number, df: number): number => {
    if (x <= 0) return 1;
    const a = df / 2, z = x / 2, front = Math.exp(a * Math.log(z) - z - lnGamma(a));
    if (z < a + 1) {
        let term = 1 / a, sum = term;
        for (let n = a + 1; term > sum * 1e-16; n++) { term *= z / n; sum += term; }
        return 1 - front * sum;
    }
    return front / fraction(z + 1 - a, i => [-i * (i - a), z + 2 * i + 1 - a]);
};
