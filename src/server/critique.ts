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
  const direct = (body as { output_text?: unknown }).output_text;
  if (typeof direct === 'string' && direct.trim()) return direct;
  const chunks: string[] = [];
  const output = (body as { output?: unknown }).output;
  if (!Array.isArray(output)) return '';
  for (const item of output) {
    if (!item || typeof item !== 'object' || (item as { type?: unknown }).type !== 'message') continue;
    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (part && typeof part === 'object' && (part as { type?: unknown }).type === 'output_text' && typeof (part as { text?: unknown }).text === 'string') {
        chunks.push((part as { text: string }).text);
      }
    }
  }
  return chunks.join('');
}

/**
 * One vision attempt. HTTP errors (including 402) come back as ran:false.
 * Scores are returned only when the payload matches the rubric.
 */
/** auto (default): call Grok when a key is set. off: never. live/on: same as auto. */
export function visionMode(env: NodeJS.ProcessEnv = process.env): 'on' | 'off' | 'no-key' {
  const flag = (env.GFX_CRITIQUE ?? 'auto').trim().toLowerCase();
  if (flag === 'off' || flag === '0' || flag === 'false') return 'off';
  if (!xaiKey(env)) return 'no-key';
  if (flag === 'auto' || flag === 'live' || flag === 'on' || flag === '') return 'on';
  return 'off';
}

export async function visionCritique(jpeg: string | undefined, env: NodeJS.ProcessEnv = process.env): Promise<VisionNote> {
  const mode = visionMode(env);
  if (mode === 'off') return { ran: false, reason: 'Vision critique is off (GFX_CRITIQUE=off).' };
  if (mode === 'no-key') return { ran: false, reason: 'Vision critique did not run: XAI_API_KEY is not set.' };
  if (!jpeg || jpeg.length > 500_000) return { ran: false, reason: 'No usable frame image, so the vision critique did not run.' };
  const key = xaiKey(env);
  if (!key) return { ran: false, reason: 'Vision critique did not run: XAI_API_KEY is not set.' };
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
              text: `Score this 3D frame from 0 to 4 on ${RUBRIC_KEYS.join(', ')}. Buildings, vehicles, and people made of plain boxes, capsules, or spheres score materials 0 or 1. A street of real models with windows, wheels, and signs can score 3 or 4. Return JSON only: {"scores":{"lighting":0,"materials":0,"composition":0,"finish":0,"aliasing":0},"fixes":[{"action":"set_exposure","arg":"1"}]} using only those actions: set_exposure, set_fog_density, add_ao, raise_bloom_threshold, swap_hdri, swap_material.`,
            },
          ],
        }],
      }),
    });
    if (!res.ok) return { ran: false, reason: `Vision call HTTP ${res.status}` };
    const text = outputText(await res.json());
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return { ran: false, reason: 'Vision call returned no JSON.' };
    const parsed = JSON.parse(text.slice(start, end + 1)) as { scores?: Partial<Record<RubricKey, number>>; fixes?: unknown };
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
  if (typeof vision.scores.materials === 'number' && vision.scores.materials <= 1) {
    notes.push('Vision scored the materials as primitive boxes.');
    return { ...verdict, status: 'needs_human', notes, rubricAverage: average, vision };
  }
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
