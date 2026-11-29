// The two clocks, the FIR alert and the compensation estimate. Dates and money rules only.
// Sources: RBI customer-protection circular of July 2017 (in force today) and RBI's 2026
// amendment directions that apply to frauds from 1 January 2027.

export const NEW_RULES_FROM = new Date(2027, 0, 1);
export const SCHEME_ENDS = new Date(2028, 0, 1); // reported as a one-year, temporary scheme
export const FIR_THRESHOLD = 100000;
export const COMP_LOSS_LIMIT = 50000;
export const COMP_CAP = 25000;

const day = d => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

// Clock 2: the date by which the bank should be told in writing.
export function bankDeadline(when) {
  if (!when) return null;
  const d = new Date(when);
  d.setHours(0, 0, 0, 0);
  if (d >= NEW_RULES_FROM) {
    d.setDate(d.getDate() + 5);
    return { date: d, label: day(d), days: '5 days', rule: 'RBI directions for frauds from 1 Jan 2027: report within 5 days' };
  }
  // Today's rule counts working days. Only Sundays are skipped, which can only make the date earlier.
  let left = 3;
  while (left > 0) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0) left--; }
  return { date: d, label: day(d), days: '3 working days', rule: 'RBI 2017 rules: report within 3 working days (liability protection mainly covers payments you did not make yourself)' };
}

export const firAlert = total => total >= FIR_THRESHOLD;

export function compensation(total, when) {
  if (!total || total <= 0) return { status: 'unknown', amount: 0, text: 'Add the amount to see this estimate.' };
  if (total > COMP_LOSS_LIMIT) {
    return { status: 'over_limit', amount: 0, text: 'Above the ₹50,000 limit of this scheme. Your protection is the quick freeze, the police complaint and your bank complaint.' };
  }
  const amount = Math.min(COMP_CAP, Math.round(0.85 * total));
  const money = `₹${amount.toLocaleString('en-IN')}`;
  const d = when ? new Date(when) : new Date();
  const rest = 'Report within 5 days to your bank and 1930 or cybercrime.gov.in. Even if you shared an OTP because you were tricked, you may still qualify. Once in a lifetime.';
  if (d < NEW_RULES_FROM) {
    return { status: 'not_yet', amount, text: `RBI's temporary compensation scheme starts with frauds from 1 Jan 2027, so it does not cover this payment. The same loss after that date: up to ${money}.` };
  }
  if (d >= SCHEME_ENDS) return { status: 'ended', amount: 0, text: 'This was a temporary one-year scheme. Check current RBI rules with your bank.' };
  return { status: 'may_qualify', amount, text: `RBI's temporary compensation scheme: you may qualify for up to ${money}. ${rest}` };
}
