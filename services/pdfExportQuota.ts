import { getSupabase } from './supabaseClient';
import { monetisationEnabled, requestUpgrade, PLAN_LABELS, type Plan } from './entitlements';
import { PDF_EXPORT_MONTHLY_LIMITS } from './planLimits';

/**
 * The monthly PDF allowance: the marking feedback report, a student's progress report
 * and the printable writing prompt each spend one PDF from the caller's pool
 * (schema.sql §35, `consume_pdf_export()`).
 *
 * The browser builds the file, so the browser asks first. A refusal means the file is
 * not built. A free account is offered the upgrade; a paid account is told when the
 * count starts again, because nothing sits above Plus that a student can buy here.
 */

export interface PdfExportAllowance {
  /** Whether this PDF may be built. */
  allowed: boolean;
  /** PDFs spent this calendar month (UTC), including this one when it was allowed. */
  used: number;
  /** This plan's monthly allowance, or -1 when the caller is not metered. */
  limit: number;
  unlimited: boolean;
  plan: Plan;
  /** Every plan's allowance, as the server holds them this month. */
  limits: Record<Plan, number>;
}

/** Not metered: no server to ask, monetisation off, or the server could not answer. */
const openAllowance = (): PdfExportAllowance => ({
  allowed: true,
  used: 0,
  limit: -1,
  unlimited: true,
  plan: 'free',
  limits: { ...PDF_EXPORT_MONTHLY_LIMITS },
});

/** The last answer the server gave, so the copy quotes the live allowance. */
let lastAllowance: PdfExportAllowance | null = null;

const isPlan = (value: unknown): value is Plan =>
  value === 'free' || value === 'plus' || value === 'school';

const parseAllowance = (data: unknown): PdfExportAllowance | null => {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const limits = d.limits as Record<string, unknown> | undefined;
  if (
    typeof d.allowed !== 'boolean' ||
    typeof d.used !== 'number' ||
    typeof d.limit !== 'number' ||
    !isPlan(d.plan) ||
    !limits
  ) {
    return null;
  }
  const count = (key: Plan): number => {
    const value = limits[key];
    return typeof value === 'number' && Number.isFinite(value)
      ? value
      : PDF_EXPORT_MONTHLY_LIMITS[key];
  };
  return {
    allowed: d.allowed,
    used: d.used,
    limit: d.limit,
    unlimited: d.unlimited === true,
    plan: d.plan,
    limits: { free: count('free'), plus: count('plus'), school: count('school') },
  };
};

/** This month's allowance as the server last reported it, or the shipped defaults. */
export const pdfExportLimits = (): Record<Plan, number> =>
  lastAllowance?.limits ?? { ...PDF_EXPORT_MONTHLY_LIMITS };

/**
 * Spend one PDF from this month's allowance. Resolves with the server's answer.
 *
 * Fails open: with no Supabase (local mode), a database that predates §35, or a
 * transient error, the PDF is allowed. The server is what holds the count, and a
 * failed call must not take the export away from someone who has paid for it.
 */
export const consumePdfExport = async (): Promise<PdfExportAllowance> => {
  if (!monetisationEnabled()) return openAllowance();
  try {
    const supabase = await getSupabase();
    if (!supabase) return openAllowance();
    const { data, error } = await supabase.rpc('consume_pdf_export');
    if (error) {
      console.warn('[pdfExportQuota] consume_pdf_export failed — allowing the PDF:', error.message);
      return openAllowance();
    }
    const parsed = parseAllowance(data);
    if (!parsed) return openAllowance();
    lastAllowance = parsed;
    return parsed;
  } catch (e) {
    console.warn('[pdfExportQuota] consume_pdf_export unavailable — allowing the PDF:', e);
    return openAllowance();
  }
};

/**
 * What the user should see when this month's PDFs are spent. A free account is offered
 * the upgrade (the prompt quotes the allowances); a paid account gets a plain notice.
 */
export const pdfQuotaMessage = (allowance: PdfExportAllowance): string => {
  const plan = PLAN_LABELS[allowance.plan];
  return (
    `You have used all ${allowance.limit} PDF exports on your ${plan} plan this month. ` +
    `The count starts again next month.`
  );
};

/**
 * Take one PDF from the allowance before it is built. Returns true when the PDF may be
 * built. When it may not, a free account opens the upgrade prompt and a paid account
 * gets a notice through `onRefused`.
 */
export const reservePdfExport = async (onRefused?: (message: string) => void): Promise<boolean> => {
  const allowance = await consumePdfExport();
  if (allowance.allowed) return true;
  if (allowance.plan === 'free') {
    requestUpgrade('pdfExport', 'pdfQuota');
  } else {
    onRefused?.(pdfQuotaMessage(allowance));
  }
  return false;
};
