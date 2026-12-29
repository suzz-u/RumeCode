export type MonthlyBudgetLevel = 'ok' | 'warning' | 'limit';

export interface MonthlyBudgetEvaluation {
  costUsd: number;
  budgetUsd: number;
  percent: number;
  level: MonthlyBudgetLevel;
}

export function evaluateMonthlyBudget(
  costUsd: number,
  budgetUsd: number | null | undefined,
): MonthlyBudgetEvaluation | null {
  if (budgetUsd === null || budgetUsd === undefined || !Number.isFinite(budgetUsd)) {
    return null;
  }
  const budget = Math.max(0, budgetUsd);
  const cost = Number.isFinite(costUsd) ? Math.max(0, costUsd) : 0;
  let level: MonthlyBudgetLevel;
  let percent: number;
  if (budget > 0) {
    level = cost >= budget ? 'limit' : cost >= budget * 0.8 ? 'warning' : 'ok';
    percent = (cost / budget) * 100;
  } else {
    level = cost > 0 ? 'limit' : 'ok';
    percent = cost > 0 ? 100 : 0;
  }
  return { costUsd: cost, budgetUsd: budget, percent, level };
}

export function formatBudgetPercent(percent: number): string {
  if (!Number.isFinite(percent) || percent <= 0) return '0%';
  if (percent >= 100) return `${Math.round(percent)}%`;
  return `${Math.round(percent * 10) / 10}%`;
}
