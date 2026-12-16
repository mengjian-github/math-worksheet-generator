export type Grade = "K" | "1" | "2" | "3" | "4" | "5";
export type Operation = "addition" | "subtraction" | "multiplication" | "division" | "mixed";
export type Difficulty = "easy" | "medium" | "hard";
export type Paper = "letter" | "a4";

export type WorksheetConfig = {
  grade: Grade;
  operation: Operation;
  count: number;
  difficulty: Difficulty;
  paper: Paper;
};

export type Problem = {
  expression: string;
  answer: number;
};

export const GRADE_LABELS: Record<Grade, string> = {
  K: "Kindergarten",
  "1": "Grade 1",
  "2": "Grade 2",
  "3": "Grade 3",
  "4": "Grade 4",
  "5": "Grade 5",
};

export const OPERATION_LABELS: Record<Operation, string> = {
  addition: "Addition",
  subtraction: "Subtraction",
  multiplication: "Multiplication",
  division: "Division",
  mixed: "Mixed",
};

export const OPERATION_SYMBOLS = {
  addition: "+",
  subtraction: "−",
  multiplication: "×",
  division: "÷",
} as const;

type ArithmeticOperation = Exclude<Operation, "mixed">;

export function clampCount(value: number): number {
  if (!Number.isFinite(value)) return 12;
  return Math.max(6, Math.min(60, Math.round(value)));
}

function random(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rangeFor(grade: Grade, difficulty: Difficulty): [number, number] {
  const bases: Record<Grade, number> = { K: 10, "1": 20, "2": 50, "3": 100, "4": 200, "5": 500 };
  const base = bases[grade];
  if (difficulty === "easy") return [1, Math.max(6, Math.round(base / 2))];
  if (difficulty === "hard") return [Math.max(2, Math.round(base / 2)), base * 2];
  return [1, base];
}

function makeProblem(operation: ArithmeticOperation, a: number, b: number): Problem | null {
  if (operation === "addition") return { expression: `${a} + ${b} =`, answer: a + b };
  if (operation === "subtraction") {
    if (b > a) return null;
    return { expression: `${a} − ${b} =`, answer: a - b };
  }
  if (operation === "multiplication") return { expression: `${a} × ${b} =`, answer: a * b };
  if (operation === "division") {
    if (b === 0 || a % b !== 0) return null;
    return { expression: `${a} ÷ ${b} =`, answer: a / b };
  }
  return null;
}

/**
 * Build the finite problem space first, then draw without replacement. This
 * guarantees termination and uniqueness even when a visitor asks a small
 * number range for 60 questions. The range expands only as far as necessary.
 */
function candidatesFor(operation: ArithmeticOperation, config: WorksheetConfig, count: number): Problem[] {
  const [originalLow, originalHigh] = rangeFor(config.grade, config.difficulty);
  let high = originalHigh;
  let candidates: Problem[] = [];

  while (high <= 2000) {
    const low = Math.min(originalLow, high);
    const factorHigh = Math.min(high, 12);
    const factorLow = config.difficulty === "hard" ? 2 : 1;
    const next = new Map<string, Problem>();

    if (operation === "addition" || operation === "subtraction") {
      for (let a = low; a <= high; a += 1) {
        for (let b = low; b <= high; b += 1) {
          const problem = makeProblem(operation, a, b);
          if (problem) next.set(problem.expression, problem);
        }
      }
    } else if (operation === "multiplication") {
      for (let a = factorLow; a <= factorHigh; a += 1) {
        for (let b = factorLow; b <= factorHigh; b += 1) {
          const problem = makeProblem(operation, a, b);
          if (problem) next.set(problem.expression, problem);
        }
      }
    } else {
      for (let divisor = Math.max(2, factorLow); divisor <= factorHigh; divisor += 1) {
        for (let quotient = factorLow; quotient <= factorHigh; quotient += 1) {
          const problem = makeProblem(operation, divisor * quotient, divisor);
          if (problem) next.set(problem.expression, problem);
        }
      }
    }

    candidates = [...next.values()];
    if (candidates.length >= count) return candidates;
    high = Math.max(high + 1, Math.ceil(high * 1.5));
  }
  return candidates;
}

export function generateWorksheet(config: WorksheetConfig, seed = Date.now()): Problem[] {
  const count = clampCount(config.count);
  const operations: ArithmeticOperation[] = config.operation === "mixed"
    ? ["addition", "subtraction", "multiplication", "division"]
    : [config.operation];
  const rng = random(seed);
  const pools = operations.map((operation) => candidatesFor(operation, config, count));
  const all = new Map<string, Problem>();
  for (const pool of pools) for (const problem of pool) all.set(problem.expression, problem);

  const shuffled = [...all.values()];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const target = Math.floor(rng() * (index + 1));
    [shuffled[index], shuffled[target]] = [shuffled[target], shuffled[index]];
  }

  // Every supported combination has ample candidates after the bounded range
  // expansion. Keep an honest guard rather than looping or repeating a line.
  if (shuffled.length < count) throw new Error("problem_space_exhausted");
  return shuffled.slice(0, count);
}
