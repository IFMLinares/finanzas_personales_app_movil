// Chart proportions are approximate; displayed totals always retain backend decimal strings.
export function summaryPercentage(value: string, total: string): number {
  if (!/^\d+(\.\d+)?$/.test(value) || !/^\d+(\.\d+)?$/.test(total)) return 0;
  const scale = Math.max(value.split('.')[1]?.length || 0, total.split('.')[1]?.length || 0);
  const units = (amount: string) => {
    const [whole, fraction = ''] = amount.split('.');
    return BigInt(whole + fraction.padEnd(scale, '0'));
  };
  const denominator = units(total);
  if (!denominator) return 0;
  return Math.min(100, Number(units(value) * 10000n / denominator) / 100);
}
