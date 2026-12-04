/** Polish plural: one / few (2-4, not 12-14) / many. */
export function pluralPl(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const lastTwo = n % 100;
  const last = n % 10;
  if (last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14)) return few;
  return many;
}

export function customerHistoryLine(priorComplaints: number, priorReturns: number): string {
  const complaints = `${priorComplaints} ${pluralPl(priorComplaints, "reklamacja", "reklamacje", "reklamacji")}`;
  const returns = `${priorReturns} ${pluralPl(priorReturns, "zwrot", "zwroty", "zwrotów")}`;
  return `Wcześniejsze zgłoszenia klienta: ${priorComplaints + priorReturns} (${complaints}, ${returns})`;
}
