/** Format a whole number of paise as Indian rupees. */
export function formatPaiseToInr(paise: number): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError('Paise must be a safe integer')
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(paise / 100)
}

/** Parse a non-negative decimal rupee amount without floating-point rounding. */
export function rupeesToPaise(input: string): number {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim())
  if (!match) throw new RangeError('Enter a non-negative rupee amount with at most two decimal places')
  const paise = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'))
  if (paise > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Amount is too large')
  return Number(paise)
}
