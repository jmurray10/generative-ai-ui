/**
 * Frame critique. Deterministic checks always run in judgeLuma. The vision call
 * stays off unless GFX_CRITIQUE=live, and a failed call never invents scores.
 *
 * TODO: confirm grok-4.7 accepts a Responses API input_image, then leave
 * GFX_CRITIQUE=live as the switch. Do not substitute a replay or another vendor.
 */
import { grokModel, xaiBaseURL, xaiKey } from './config.ts';
import {
  judgeLuma,
  rubricAverage,
  sanitizeFixes,
  RUBRIC_KEYS,
  type CritiqueVerdict,
  type GfxFix,
  type LumaReport,
  type RubricKey,
} from '../shared/gfx.ts';

export interface VisionNote {
  ran: boolean;
  reason?: string;
  scores?: Partial<Record<RubricKey, number>>;
  fixes?: GfxFix[];
}

function asReport(raw: unknown): LumaReport | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.bins)) return null;
  return {
    bins: r.bins.map((n) => (typeof n === 'number' ? n : NaN)),
    mean: typeof r.mean === 'number' ? r.mean : NaN,
    frameMs: typeof r.frameMs === 'number' ? r.frameMs : undefined,
    errors: Array.isArray(r.errors) ? r.errors.filter((e): e is string => typeof e === 'string').map((e) => e.slice(0, 200)).slice(0, 8) : [],
    webgl: r.webgl === false ? false : r.webgl === true ? true : undefined,
    width: typeof r.width === 'number' ? r.width : undefined,
    height: typeof r.height === 'number' ? r.height : undefined,
    degraded: r.degraded === true,
  };
}

function outputText(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const text = (body as { output_text?: unknown }).output_text;
  return typeof text === 'string' ? text : '';
}

/**
 * One vision attempt. HTTP errors (including 402) come back as ran:false.
 * Scores are returned only when the payload matches the rubric.
 */
export async function visionCritique(jpeg: string | undefined, env: NodeJS.ProcessEnv = process.env): Promise<VisionNote> {
  if ((env.GFX_CRITIQUE ?? '').trim() !== 'live') {
    return { ran: false, reason: 'Vision critique is off. Set GFX_CRITIQUE=live after a grok-4.7 image call is confirmed.' };
  }
  if (!jpeg || jpeg.length > 500_000) return { ran: false, reason: 'No usable frame image.' };
  const key = xaiKey(env);
  if (!key) return { ran: false, reason: 'XAI_API_KEY is not set.' };
  try {
    const res = await fetch(`${xaiBaseURL(env)}/responses`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: grokModel(env),
        input: [{
          role: 'user',
          content: [
            { type: 'input_image', image_url: `data:image/jpeg;base64,${jpeg}` },
            {
              type: 'input_text',
              text: `Score this 3D frame from 0 to 4 on ${RUBRIC_KEYS.join(', ')}. Return JSON only: {"scores":{"lighting":0,"materials":0,"composition":0,"finish":0,"aliasing":0},"fixes":[{"action":"set_exposure","arg":"1"}]} using only those actions: set_exposure, set_fog_density, add_ao, raise_bloom_threshold, swap_hdri, swap_material.`,
            },
          ],
        }],
      }),
    });
    if (!res.ok) return { ran: false, reason: `Vision call HTTP ${res.status}` };
    const parsed = JSON.parse(outputText(await res.json())) as { scores?: Partial<Record<RubricKey, number>>; fixes?: unknown };
    if (rubricAverage(parsed.scores) === undefined) return { ran: false, reason: 'Vision call returned no rubric.' };
    return { ran: true, scores: parsed.scores, fixes: sanitizeFixes(parsed.fixes) };
  } catch (err) {
    return { ran: false, reason: `Vision call failed: ${(err as Error).message}`.slice(0, 160) };
  }
}

export interface CritiqueResponse extends CritiqueVerdict {
  vision: VisionNote;
}

export async function critiqueFrame(body: unknown, env: NodeJS.ProcessEnv = process.env): Promise<CritiqueResponse> {
  const obj = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const pass = obj.pass === 1 ? 1 : 0;
  const report = asReport(obj.report);
  const verdict = report ? judgeLuma(report, pass) : judgeLuma({ bins: [], mean: NaN }, pass);
  const jpeg = report && obj.report && typeof obj.report === 'object' ? (obj.report as { jpeg?: unknown }).jpeg : undefined;
  const vision = await visionCritique(typeof jpeg === 'string' ? jpeg : undefined, env);
  if (!vision.ran || !vision.scores) {
    return { ...verdict, vision: { ran: false, ...(vision.reason ? { reason: vision.reason } : {}) } };
  }
  const average = rubricAverage(vision.scores);
  const notes = [...verdict.notes];
  if (average === undefined) {
    return { ...verdict, vision: { ran: false, reason: 'Vision rubric was incomplete.' } };
  }
  notes.push(`Vision rubric average ${average.toFixed(2)} (bar ${verdict.bar.rubricAverage}).`);
  const below = average < verdict.bar.rubricAverage;
  if (!below && verdict.status === 'pass') {
    return { ...verdict, notes, rubricAverage: average, vision };
  }
  if (pass >= 1) {
    return { ...verdict, status: 'needs_human', notes, rubricAverage: average, vision };
  }
  const fixes = (vision.fixes && vision.fixes.length ? vision.fixes : [{ action: 'add_ao' as const }]);
  return { ...verdict, status: 'tune', fixes, notes, rubricAverage: average, vision };
}
