import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  FREE_DAILY_AI_CALLS,
  FREE_TIER_EVAL_LIMIT,
  FREE_TIER_MAX_SAMPLE_BAND,
  PAID_DAILY_AI_CALLS,
  SCHOOL_SEAT_LIMITS,
} from '../../services/entitlements';
import { PDF_EXPORT_MONTHLY_LIMITS } from '../../services/planLimits';
import {
  LOCKED_FEEDBACK_PLACEHOLDER,
  SCHOOL_SEAT_LIMITS as SERVER_SEAT_LIMITS,
} from '../../api/_lib/entitlements';
import { WITHHELD_FEEDBACK } from '../../utils/withheldFeedback';

/**
 * The paywall's numbers live in three places by necessity: the client (which
 * displays them), the API layer (plain Node — it can't import the client
 * module, which reads import.meta.env), and Postgres (which enforces them).
 * Nothing but this test stops them drifting apart, and drift here is the
 * quiet kind: the UI promises 5, the database allows 8, nobody notices.
 */

const schemaSql = readFileSync(resolve(__dirname, '../../supabase/schema.sql'), 'utf8');

describe('entitlement constants stay in sync', () => {
  it('the database grants paid plans the AI allowance the plan comparison states', () => {
    // resolve_ai_quota is defined twice (§11, then the licence-aware §13); both
    // carry the floor, and the comparison table quotes PAID_DAILY_AI_CALLS.
    const floors = [...schemaSql.matchAll(/greatest\(coalesce\(l\.daily_limit, 50\), (\d+)\)/g)];
    expect(floors.length).toBeGreaterThanOrEqual(2);
    for (const [, value] of floors) expect(Number(value)).toBe(PAID_DAILY_AI_CALLS);
  });

  it('the database gives a student the AI allowance the plan comparison states', () => {
    const match = /\('student', (\d+)\)\s*on conflict \(role\) do nothing/.exec(schemaSql);
    expect(match, 'student ai_quota_limits default not found in schema.sql').not.toBeNull();
    expect(Number(match![1])).toBe(FREE_DAILY_AI_CALLS);
  });

  it('the database defaults to the same free-tier limit the UI advertises', () => {
    // The live value is a plan_settings row an admin can change without a
    // deploy; the coalesce fallback is the shipped default, and THAT is what
    // has to match the number compiled into the client.
    const match =
      /create or replace function public\.free_evaluation_limit\(\)[\s\S]*?where key = 'free_evaluation_limit'\),\s*(\d+)/.exec(
        schemaSql
      );
    expect(match, 'free_evaluation_limit() default not found in schema.sql').not.toBeNull();
    expect(Number(match![1])).toBe(FREE_TIER_EVAL_LIMIT);
  });

  it('the database caps free-tier exemplars at the band the UI advertises', () => {
    // The band ceiling moved from a CSS class to an RLS policy (schema.sql
    // §25). If these two drift, the client draws a lock over an exemplar the
    // server did send, or — worse — offers one it will refuse to deliver.
    const match =
      /create or replace function public\.free_sample_band_cap\(\)[\s\S]*?where key = 'free_sample_band_cap'\),\s*(\d+)/.exec(
        schemaSql
      );
    expect(match, 'free_sample_band_cap() default not found in schema.sql').not.toBeNull();
    expect(Number(match![1])).toBe(FREE_TIER_MAX_SAMPLE_BAND);
  });

  it('the exemplar gate is a policy, not a class the inspector can delete', () => {
    // The whole point of §25. If `answers_read` stops consulting
    // sample_answer_withheld(), the prose is being sent again and whatever the
    // client draws over it is decoration.
    //
    // The LAST definition, deliberately. `answers_read` is declared twice: a
    // baseline in the policies section and the real one in §25, which is the
    // same forward-replacement the file uses for `profiles_read`. Reading the
    // first would assert the rule the baseline states and pass while the gate
    // was gone.
    const policies = [
      ...schemaSql.matchAll(/create policy answers_read on public\.sample_answers[\s\S]*?\);/g),
    ];
    expect(policies.length, 'answers_read policy not found in schema.sql').toBeGreaterThan(0);
    expect(policies[policies.length - 1][0]).toMatch(
      /not public\.sample_answer_withheld\(band, created_by\)/
    );
  });

  it('the report of what is locked cannot carry what is locked', () => {
    // withheld_sample_answers() exists to describe the rows the policy just
    // refused. The moment it selects a prose column it becomes the leak it was
    // written to close.
    const scoped =
      /create or replace function public\.withheld_sample_answers\(p_prompt_id uuid\)[\s\S]*?\$\$;/.exec(
        schemaSql
      )?.[0] ?? '';
    const legacy =
      /create or replace function public\.withheld_sample_answers\(\)[\s\S]*?\$\$;/.exec(
        schemaSql
      )?.[0] ?? '';
    expect(scoped).not.toMatch(/s\.answer|s\.feedback|s\.quick_tip/);
    expect(scoped).toMatch(/s\.status = 'approved'/);
    expect(scoped).toMatch(/s\.prompt_id = p_prompt_id/);
    expect(legacy).toMatch(/select \* from public\.withheld_sample_answers\(null::uuid\)/);
  });

  it('an admin can retune the limit without a migration', () => {
    // The whole point of the settings row: the paywall's headline number is
    // adjustable from the app. If the setter disappears, the limit is welded
    // shut again.
    expect(schemaSql).toMatch(/create or replace function public\.set_plan_setting/);
    expect(schemaSql).toMatch(/Only admins can change plan settings/);
  });

  it('the database resolves the caller plan the same way the client does', () => {
    // caller_plan() is what makes the paid-feature gates real; its precedence
    // must match getUserPlan() in services/entitlements.ts.
    const match = /create or replace function public\.caller_plan\(\)[\s\S]*?\$\$;/.exec(schemaSql);
    expect(match, 'caller_plan() not found in schema.sql').not.toBeNull();
    const body = match![0];
    // admin → school, live school licence, explicit paid plan, teacher perk.
    // The licence comes BEFORE the personal plan: School outranks Plus, and a
    // teacher with their own Plus inside a licensed school must hold School
    // (the cohort reports are priced at School). Matches applySchoolPlan().
    expect(body.indexOf("p.role = 'admin'")).toBeLessThan(body.indexOf('s.plan_status'));
    expect(body.indexOf('s.plan_status')).toBeLessThan(body.indexOf('p.stripe_plan'));
    expect(body.indexOf('p.stripe_plan')).toBeLessThan(body.indexOf("p.role = 'teacher'"));
    // The grace period must survive here too, or a past_due school is cut off
    // by the feature gate while the webhook still considers it paid.
    expect(body).toMatch(/past_due/);
  });

  it('the checkout endpoint clamps seats to the same bounds as the seat picker', () => {
    expect(SERVER_SEAT_LIMITS.min).toBe(SCHOOL_SEAT_LIMITS.min);
    expect(SERVER_SEAT_LIMITS.max).toBe(SCHOOL_SEAT_LIMITS.max);
    // The client-only `default` (the seat picker's starting value) is not
    // mirrored server-side, but it must still fall inside the enforced bounds,
    // or the picker opens on a value the checkout endpoint would clamp.
    expect(SCHOOL_SEAT_LIMITS.default).toBeGreaterThanOrEqual(SCHOOL_SEAT_LIMITS.min);
    expect(SCHOOL_SEAT_LIMITS.default).toBeLessThanOrEqual(SCHOOL_SEAT_LIMITS.max);
  });

  it('the client recognises the text the server leaves in place of withheld feedback', () => {
    expect(WITHHELD_FEEDBACK).toBe(LOCKED_FEEDBACK_PLACEHOLDER);
    // Saved with the result, so a student who has since upgraded reads it with no lock.
    expect(WITHHELD_FEEDBACK).not.toMatch(/upgrade/i);
  });

  it('grants the paid AI allowance on a school licence, not just a personal plan', () => {
    // The webhook writes profiles.stripe_plan only for the person who PAID.
    // Every other member of a licensed school holds the plan through their
    // membership — which is how caller_plan() and has_unlimited_evaluations()
    // both resolve it — so a resolve_ai_quota that reads stripe_plan alone
    // metered a whole school's students at the free tier's budget while the
    // plan table promised them the paid one.
    //
    // The LAST definition wins in Postgres, so that is the one asserted.
    const definitions = schemaSql.split('create or replace function public.resolve_ai_quota');
    expect(definitions.length, 'resolve_ai_quota not found in schema.sql').toBeGreaterThan(1);
    const effective = definitions[definitions.length - 1];
    expect(effective).toMatch(/s\.plan_status/);
    expect(effective).toMatch(/join public\.schools s on s\.id = p\.school_id/);
    // Same grace period as every other licence check.
    expect(effective).toMatch(/past_due/);
  });

  it('refuses every evaluation when the allowance is set to zero', () => {
    // set_plan_setting accepts 0, and the conditional ON CONFLICT only guards
    // the UPDATE branch — so without an explicit check the day's FIRST request
    // inserted a row with 1 and was allowed. One free marking a day out of a
    // paywall that was meant to be shut.
    const match = /create or replace function public\.consume_evaluation\(\)[\s\S]*?\$\$;/.exec(
      schemaSql
    );
    expect(match, 'consume_evaluation() not found in schema.sql').not.toBeNull();
    const body = match![0];
    expect(body).toMatch(/if v_limit <= 0 then/);
    // And it must be checked BEFORE the insert that would otherwise grant one.
    expect(body.indexOf('v_limit <= 0')).toBeLessThan(
      body.indexOf('insert into public.evaluation_usage')
    );
  });

  it('the database gives each plan the monthly PDF allowance the client quotes', () => {
    // The defaults live in pdf_export_limits() (schema §35), read by the allowance
    // function and quoted by the upgrade prompt through the server's own answer.
    const shipped = (key: string): number => {
      const match = new RegExp(`key = '${key}'\\),\\s+(\\d+)\\)`).exec(schemaSql);
      expect(match, `${key} default not found in schema.sql`).not.toBeNull();
      return Number(match![1]);
    };
    expect(shipped('pdf_exports_free')).toBe(PDF_EXPORT_MONTHLY_LIMITS.free);
    expect(shipped('pdf_exports_plus')).toBe(PDF_EXPORT_MONTHLY_LIMITS.plus);
    expect(shipped('pdf_exports_school')).toBe(PDF_EXPORT_MONTHLY_LIMITS.school);
  });

  it('refuses the first PDF when a plan’s allowance is zero, and never meters staff', () => {
    // The same guard as consume_evaluation (§14): a zero allowance must be refused
    // BEFORE the insert that would otherwise write a row with 1 in it.
    const match = /create or replace function public\.consume_pdf_export\(\)[\s\S]*?\$\$;/.exec(
      schemaSql
    );
    expect(match, 'consume_pdf_export() not found in schema.sql').not.toBeNull();
    const body = match![0];
    expect(body).toMatch(/if v_limit <= 0 then/);
    expect(body.indexOf('v_limit <= 0')).toBeLessThan(
      body.indexOf('insert into public.pdf_export_usage')
    );
    expect(body).toMatch(/p\.role in \('admin', 'teacher'\)/);
  });

  it('reports a school licence back to the admin dashboard', () => {
    // Seats are the billed quantity and membership is not capped per login, so
    // a school can quietly outgrow what it paid for. list_schools has to carry
    // the licence alongside the member count, or the true-up the schema
    // promises has no data behind it.
    const definitions = schemaSql.split('create or replace function public.list_schools');
    const effective = definitions[definitions.length - 1];
    expect(effective).toMatch(/'plan_status', s\.plan_status/);
    expect(effective).toMatch(/'plan_seats', s\.plan_seats/);
    expect(effective).toMatch(/'members'/);
  });
});
