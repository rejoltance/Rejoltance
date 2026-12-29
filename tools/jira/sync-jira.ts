// Sends the backlog (docs/03-dokumentacja-procesowa/02-backlog/backlog.toml) to Jira PB (Server/DC 9.x) over REST.
// Twin of tools/confluence/sync-confluence.ts. The repository is the plan, Jira is where the team works:
//
//   npm run jira:check                    # offline: validate backlog.toml and jira-keys.json (CI)
//   npm run jira:pull                     # read-only: list Jira issues and how they map to backlog ids
//   npm run jira:plan  [-- --only <id>]   # read-only: what jira:push would create or change
//   npm run jira:push  [-- --only <id>]   # create/update sprints, epics, stories, items and sub-tasks
//   npm run jira:report [-- --sprint S2]  # read-only: story points and hours per sprint and per person
//   npm run jira:worklog [-- --apply]     # log YOUR time: done issues assigned to you that you have not logged yet
//
// --only <id> (repeatable) limits plan/push to these backlog ids and their sub-tasks.
// Fields the backlog leaves empty (who, sp, status, ...) are never cleared in Jira. Priority and issue type are set only
// when an issue is created. Sprints: the script creates missing sprints and moves issues between future/active sprints
// and the backlog; it never touches closed sprints and never starts or completes a sprint (the Product Owner does that).
// New issue keys are written to jira-keys.json right after each issue is created, so a repeated push never duplicates.
// Token: JIRA_PERSONAL_TOKEN (the npm scripts load .env); never put it on the command line.
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { AtlassianClient, AtlassianError } from '../atlassian.ts';
import {
  type Backlog, expand, fmtHours, formatMinutes, type Issue, KEYS_FILE, keysText, loadBacklog, loadKeys, type Sprint, validate, validateKeys,
} from '../backlog/model.ts';
import { rel, run } from '../lib.ts';

const DEFAULT_URL = 'https://devtools.wi.pb.edu.pl/jira';
const FIELD_NAMES = { sp: 'Story Points', epicLink: 'Epic Link', epicName: 'Epic Name', sprint: 'Sprint' } as const;
type FieldIds = Record<keyof typeof FIELD_NAMES, string>;

export interface JiraSprintRef { id: number; state: string }
export interface JiraIssue {
  key: string; type: string; summary: string; description: string; status: string; assignee?: string; sp?: number;
  estimateSeconds?: number; spentSeconds?: number; epicLink?: string; sprints: JiraSprintRef[]; labels: string[]; parent?: string;
}
interface JiraSprint { id: number; name: string; state: string; startDate?: string; endDate?: string; goal?: string }

/** Sprint field values: objects (agile API) or "…Sprint@1a[id=3165,rapidViewId=510,state=FUTURE,name=…]" strings. */
export function parseSprints(value: unknown): JiraSprintRef[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    if (v && typeof v === 'object' && 'id' in v) return [{ id: Number((v as { id: number }).id), state: String((v as { state?: string }).state ?? '').toUpperCase() }];
    const m = /id=(\d+).*?state=(\w+)/.exec(String(v));
    return m ? [{ id: Number(m[1]), state: m[2].toUpperCase() }] : [];
  });
}

/** Every description the script writes ends with a footer that contains this text (see backlog/model.ts). */
const SOURCE_MARK = 'plik backlog.toml (';
const normalize = (text: string | undefined) => (text ?? '').replaceAll('\r\n', '\n').trim();
const short = (text: string, n = 60) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

// ---------------------------------------------------------------------------------------------- diff

export interface Context {
  fields: FieldIds;
  keyOf: (id: string) => string | undefined;
  login: (member: string) => string | undefined;
  sprintIdOf: (sprint: string) => number | undefined;
  sprintState: (id: number) => string | undefined;
  /** false when the project's edit screens have no time tracking: estimates then live only in the description. */
  estimates?: boolean;
}
export interface Diff {
  changes: string[];
  fields: Record<string, unknown>;
  move?: { sprint: string } | 'backlog';
  status?: string;
  warnings: string[];
}

/** What has to change in Jira so that `current` matches the backlog entry `spec`. Pure (no network). */
export function diffIssue(spec: Issue, current: JiraIssue, ctx: Context): Diff {
  const d: Diff = { changes: [], fields: {}, warnings: [] };
  const set = (label: string, field: string, from: unknown, to: unknown, value: unknown = to) => {
    d.changes.push(`${label}: ${from === undefined || from === '' ? '—' : String(from)} → ${String(to)}`);
    d.fields[field] = value;
  };
  if (current.type !== spec.type) d.warnings.push(`typ w Jirze to „${current.type}”, w backlogu „${spec.type}” (typu skrypt nie zmienia)`);
  if (spec.parent && current.parent !== ctx.keyOf(spec.parent)) d.warnings.push(`rodzic w Jirze to ${current.parent ?? '—'}, w backlogu ${spec.parent} (rodzica skrypt nie zmienia)`);

  if (current.summary.trim() !== spec.summary) set('tytuł', 'summary', `„${short(current.summary)}”`, `„${short(spec.summary)}”`, spec.summary);
  if (normalize(current.description) !== normalize(spec.description)) {
    // Only descriptions written by this script (or empty ones) are replaced; text written by hand in Jira stays.
    if (!normalize(current.description) || current.description.includes(SOURCE_MARK)) {
      d.changes.push(`opis: ${current.description ? 'zmieniony' : 'dodany'}`);
      d.fields.description = spec.description;
    } else d.warnings.push('opis w Jirze napisano ręcznie — zostawiam go');
  }
  if (spec.sp !== undefined && current.sp !== spec.sp) set('SP', ctx.fields.sp, current.sp, spec.sp);
  if (ctx.estimates !== false && spec.minutes !== undefined && current.estimateSeconds !== spec.minutes * 60) {
    set('szacunek', 'timetracking', current.estimateSeconds === undefined ? undefined : formatMinutes(Math.round(current.estimateSeconds / 60)),
      formatMinutes(spec.minutes), { originalEstimate: formatMinutes(spec.minutes) });
  }
  if (spec.assignee !== undefined) {
    const login = ctx.login(spec.assignee);
    if (login && current.assignee !== login) set('osoba', 'assignee', current.assignee, login, { name: login });
  }
  if (spec.epic !== undefined && spec.type !== 'Epika' && spec.type !== 'Podzadanie') {
    const epicKey = ctx.keyOf(spec.epic);
    if (current.epicLink !== epicKey || !epicKey) set('epika', ctx.fields.epicLink, current.epicLink, epicKey ?? `(nowa) ${spec.epic}`, epicKey);
  }
  const missing = spec.labels.filter((l) => !current.labels.includes(l));
  if (missing.length) {
    d.changes.push(`etykiety: + ${missing.join(', ')}`);
    d.fields.labels = [...current.labels, ...missing];
  }
  if (spec.type !== 'Podzadanie' && spec.type !== 'Epika') {
    const open = current.sprints.filter((s) => s.state !== 'CLOSED');
    if (spec.sprint) {
      const target = ctx.sprintIdOf(spec.sprint);
      const closed = target !== undefined && ctx.sprintState(target) === 'CLOSED';
      if (!closed && (target === undefined || !current.sprints.some((s) => s.id === target))) {
        d.move = { sprint: spec.sprint };
        d.changes.push(`sprint: → ${spec.sprint}${target === undefined ? ' (nowy)' : ''}`);
      }
    } else if (open.length) {
      d.move = 'backlog';
      d.changes.push('sprint: → backlog');
    }
  }
  if (spec.status !== undefined && current.status !== spec.status) {
    d.status = spec.status;
    d.changes.push(`status: ${current.status} → ${spec.status}`);
  }
  return d;
}

/** Issues selected with --only: the listed ids and their sub-tasks. */
export function selectIssues(issues: Issue[], only: string[]): Issue[] {
  if (!only.length) return issues;
  const wanted = new Set(only);
  return issues.filter((i) => wanted.has(i.id) || (i.parent !== undefined && wanted.has(i.parent)));
}

// ------------------------------------------------------------------------------------------- client

class JiraClient extends AtlassianClient {
  constructor(baseUrl: string) {
    super(baseUrl, { token: process.env.JIRA_PERSONAL_TOKEN, user: process.env.JIRA_USER, password: process.env.JIRA_PASSWORD },
      'No credentials: set JIRA_PERSONAL_TOKEN (e.g. in .env) or JIRA_USER and JIRA_PASSWORD.');
  }

  async fieldIds(): Promise<FieldIds> {
    const all = await this.request<{ id: string; name: string }[]>('GET', '/rest/api/2/field');
    const find = (name: string) => {
      const field = all.find((f) => f.name === name);
      if (!field) throw new Error(`Jira has no field '${name}'`);
      return field.id;
    };
    return {
      sp: find(FIELD_NAMES.sp),
      epicLink: find(FIELD_NAMES.epicLink),
      epicName: find(FIELD_NAMES.epicName),
      sprint: find(FIELD_NAMES.sprint),
    };
  }

  async sprints(board: number): Promise<Map<number, JiraSprint>> {
    const out = new Map<number, JiraSprint>();
    for (let startAt = 0; ; startAt += 50) {
      const page = await this.request<{ values: JiraSprint[]; isLast: boolean }>('GET', `/rest/agile/1.0/board/${board}/sprint`, { startAt: String(startAt), maxResults: '50' });
      for (const s of page.values) out.set(s.id, { ...s, state: s.state.toUpperCase() });
      if (page.isLast || !page.values.length) return out;
    }
  }

  async issues(project: string, f: FieldIds): Promise<Map<string, JiraIssue>> {
    const fields = ['summary', 'description', 'issuetype', 'status', 'assignee', 'labels', 'parent', 'timeoriginalestimate', 'timespent', f.sp, f.epicLink, f.sprint].join(',');
    const out = new Map<string, JiraIssue>();
    for (let startAt = 0; ; startAt += 100) {
      const page = await this.request<{ total: number; issues: { key: string; fields: Raw }[] }>('GET', '/rest/api/2/search', {
        jql: `project = ${project} ORDER BY key ASC`, fields, startAt: String(startAt), maxResults: '100',
      });
      for (const { key, fields: x } of page.issues) out.set(key, toJiraIssue(key, x, f));
      if (startAt + page.issues.length >= page.total || !page.issues.length) return out;
    }
  }

  async issue(key: string, f: FieldIds): Promise<JiraIssue> {
    const fields = ['summary', 'description', 'issuetype', 'status', 'assignee', 'labels', 'parent', 'timeoriginalestimate', 'timespent', f.sp, f.epicLink, f.sprint].join(',');
    const x = await this.request<{ fields: Raw }>('GET', `/rest/api/2/issue/${key}`, { fields });
    return toJiraIssue(key, x.fields, f);
  }

  async transition(key: string, status: string): Promise<void> {
    const { transitions } = await this.request<{ transitions: { id: string; name: string; to: { name: string } }[] }>('GET', `/rest/api/2/issue/${key}/transitions`);
    const t = transitions.find((x) => x.to.name === status) ?? transitions.find((x) => x.name === status);
    if (!t) throw new Error(`${key}: no transition to '${status}' (available: ${transitions.map((x) => x.to.name).join(', ')})`);
    await this.request('POST', `/rest/api/2/issue/${key}/transitions`, undefined, { transition: { id: t.id } });
  }
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

function toJiraIssue(key: string, x: Raw, f: FieldIds): JiraIssue {
  return {
    key, type: str(obj(x.issuetype).name) ?? '', summary: str(x.summary) ?? '', description: str(x.description) ?? '',
    status: str(obj(x.status).name) ?? '', assignee: str(obj(x.assignee).name), sp: num(x[f.sp]), estimateSeconds: num(x.timeoriginalestimate),
    spentSeconds: num(x.timespent), epicLink: str(x[f.epicLink]), sprints: parseSprints(x[f.sprint]),
    labels: Array.isArray(x.labels) ? x.labels.map(String) : [], parent: str(obj(x.parent).key),
  };
}

// --------------------------------------------------------------------------------------------- setup

interface Setup {
  data: Backlog; issues: Issue[]; keys: Record<string, string | number>; project: string; board: number;
  client: JiraClient; fields: FieldIds; jiraSprints: Map<number, JiraSprint>; jira: Map<string, JiraIssue>; ctx: Context;
}

function loadValid(): { data: Backlog; keys: Record<string, string | number>; project: string; board: number } | undefined {
  const data = loadBacklog();
  const keys = loadKeys();
  const project = data.meta.jira_project ?? '';
  const errors = [...validate(data), ...(project ? validateKeys(data, keys, project) : ['meta.jira_project is missing'])];
  if (!data.meta.jira_board) errors.push('meta.jira_board is missing');
  if (errors.length) {
    console.log('Backlog errors:');
    for (const e of errors) console.log(`  - ${e}`);
    return undefined;
  }
  return { data, keys, project, board: data.meta.jira_board! };
}

async function connect(url: string): Promise<Setup | undefined> {
  const base = loadValid();
  if (!base) return undefined;
  const client = new JiraClient(url);
  const fields = await client.fieldIds();
  const [jiraSprints, jira] = [await client.sprints(base.board), await client.issues(base.project, fields)];
  const { data, keys } = base;
  const ctx: Context = {
    fields,
    keyOf: (id) => (typeof keys[id] === 'string' ? (keys[id] as string) : undefined),
    login: (m) => data.member.find((x) => x.id === m)?.jira,
    sprintIdOf: (s) => (typeof keys[s] === 'number' ? (keys[s] as number) : undefined),
    sprintState: (id) => jiraSprints.get(id)?.state,
  };
  // Time tracking is settable only if it is on the edit screen; check one existing issue of the project.
  const sample = [...jira.keys()][0];
  if (sample) {
    const meta = await client.request<{ fields?: Record<string, unknown> }>('GET', `/rest/api/2/issue/${sample}/editmeta`);
    ctx.estimates = 'timetracking' in (meta.fields ?? {});
  }
  return { ...base, issues: expand(data), client, fields, jiraSprints, jira, ctx };
}

/** PUT the fields; fields Jira rejects (not on the edit screen) are dropped, retried without and reported. */
async function putFields(client: JiraClient, key: string, fields: Record<string, unknown>): Promise<string[]> {
  if (!Object.keys(fields).length) return [];
  try {
    await client.request('PUT', `/rest/api/2/issue/${key}`, undefined, { fields });
    return [];
  } catch (e) {
    const rejected = e instanceof AtlassianError && e.status === 400 ? e.fieldErrors() : {};
    const names = Object.keys(rejected).filter((f) => f in fields);
    if (!names.length) throw e;
    const rest = Object.fromEntries(Object.entries(fields).filter(([f]) => !names.includes(f)));
    return [...names.map((f) => `${key}: Jira nie przyjęła pola ${f}: ${rejected[f]}`), ...(await putFields(client, key, rest))];
  }
}

/**
 * Story Points through the board. The endpoint parses the value in the user's Jira language, so "0.5" fails for
 * Polish ("0,5"): try the plain number first, then with a decimal comma.
 */
async function setEstimation(client: JiraClient, key: string, board: number, points: number): Promise<void> {
  const path = `/rest/agile/1.0/issue/${key}/estimation`;
  const variants = [...new Set([String(points), String(points).replace('.', ',')])];
  for (const [n, value] of variants.entries()) {
    try {
      await client.request('PUT', path, { boardId: String(board) }, { value });
      return;
    } catch (e) {
      if (!(e instanceof AtlassianError && e.status === 400) || n === variants.length - 1) throw e;
    }
  }
}

const saveKeys = (keys: Record<string, string | number>) => writeFileSync(KEYS_FILE, keysText(keys));

const dateTime = (date: string, time: string) => `${date}T${time}:00.000+01:00`;

/** Changes for one backlog sprint: create it, or fix the dates of a future sprint. */
function sprintPlan(s: Sprint, st: Setup): { create?: boolean; dates?: string; missing?: boolean } {
  const id = st.ctx.sprintIdOf(s.id);
  if (id === undefined) return { create: true };
  const js = st.jiraSprints.get(id);
  if (!js) return { missing: true };
  if (js.state !== 'FUTURE' || !s.start || !s.end) return {};
  const [from, to] = [js.startDate?.slice(0, 10), js.endDate?.slice(0, 10)];
  return from !== s.start || to !== s.end ? { dates: `${from ?? '?'}…${to ?? '?'} → ${s.start}…${s.end}` } : {};
}

// ------------------------------------------------------------------------------------- plan and push

async function planOrPush(url: string, only: string[], apply: boolean): Promise<number> {
  const st = await connect(url);
  if (!st) return 1;
  const selected = selectIssues(st.issues, only);
  if (only.length && !selected.length) {
    console.log(`--only matched no backlog ids: ${only.join(', ')}`);
    return 1;
  }
  const missingKeys = selected.map((i) => st.ctx.keyOf(i.id)).filter((k): k is string => !!k && !st.jira.has(k));
  if (missingKeys.length) {
    console.log(`jira-keys.json points to issues that do not exist in Jira: ${missingKeys.join(', ')}. Fix the file first.`);
    return 1;
  }
  const usedSprints = new Set(selected.map((i) => i.sprint).filter(Boolean));
  const sprints = st.data.sprint.filter((s) => !only.length || usedSprints.has(s.id));
  const counts = { create: 0, update: 0, same: 0, warnings: 0 };

  console.log(`${apply ? 'PUSH' : 'PLAN (nic nie zmieniam)'}: ${st.project}, tablica ${st.board}, ${selected.length} zgłoszeń z backlogu${only.length ? ` (--only ${only.join(', ')})` : ''}\n`);

  for (const s of sprints) {
    const p = sprintPlan(s, st);
    if (p.missing) console.log(`! sprint ${s.id}: id ${st.ctx.sprintIdOf(s.id)} z jira-keys.json nie istnieje na tablicy ${st.board}`);
    if (p.create) {
      console.log(`+ sprint ${s.id} „${s.name}” ${s.start ?? '?'}…${s.end ?? '?'}`);
      if (apply) {
        const created = await st.client.request<{ id: number; state: string }>('POST', '/rest/agile/1.0/sprint', undefined, {
          name: s.name, originBoardId: st.board, goal: s.goal,
          ...(s.start && s.end ? { startDate: dateTime(s.start, '09:00'), endDate: dateTime(s.end, '18:00') } : {}),
        });
        st.keys[s.id] = created.id;
        st.jiraSprints.set(created.id, { id: created.id, name: s.name!, state: 'FUTURE' });
        saveKeys(st.keys);
        console.log(`  utworzony: id ${created.id}`);
      }
    }
    if (p.dates) {
      console.log(`~ sprint ${s.id} „${s.name}”: daty ${p.dates}`);
      if (apply) {
        try {
          await st.client.request('POST', `/rest/agile/1.0/sprint/${st.ctx.sprintIdOf(s.id)}`, undefined, { startDate: dateTime(s.start!, '09:00'), endDate: dateTime(s.end!, '18:00') });
        } catch (e) {
          counts.warnings++;
          console.log(`  ! nie udało się zmienić dat (popraw je przy starcie sprintu): ${(e as Error).message.slice(0, 160)}`);
        }
      }
    }
  }

  if (st.ctx.estimates === false) {
    console.log('! Jira nie pozwala ustawić szacunku czasu (pola „Śledzenie czasu” nie ma na ekranach projektu). Szacunek trafia do opisu.');
    console.log('  Gdy prowadzący doda to pole do ekranów projektu, kolejny jira:push uzupełni szacunki.\n');
  }
  for (const spec of selected) {
    let key = st.ctx.keyOf(spec.id);
    let current = key ? st.jira.get(key) : undefined;
    const label = `${spec.type} ${spec.id}`;
    const createdNow = !key || !current;
    if (!key || !current) {
      counts.create++;
      if (spec.parent && !st.ctx.keyOf(spec.parent) && apply) throw new Error(`${spec.id}: parent ${spec.parent} has no Jira key (push it first)`);
      console.log(`+ ${label}: „${short(spec.summary, 70)}”${spec.parent ? ` (pod ${st.ctx.keyOf(spec.parent) ?? spec.parent})` : ''}`);
      if (!apply) {
        const empty: JiraIssue = { key: '', type: spec.type, summary: spec.summary, description: spec.description, status: 'Do zrobienia', sprints: [], labels: spec.labels };
        for (const c of diffIssue(spec, empty, st.ctx).changes) console.log(`    ${c}`);
        continue;
      }
      const fields: Record<string, unknown> = {
        project: { key: st.project }, issuetype: { name: spec.type }, summary: spec.summary, description: spec.description, labels: spec.labels,
      };
      if (spec.parent) fields.parent = { key: st.ctx.keyOf(spec.parent) };
      if (spec.type === 'Epika') fields[st.fields.epicName] = spec.epicName;
      if (spec.priority) fields.priority = { name: spec.priority };
      const created = await st.client.request<{ key: string }>('POST', '/rest/api/2/issue', undefined, { fields });
      key = created.key;
      st.keys[spec.id] = key;
      saveKeys(st.keys);
      current = await st.client.issue(key, st.fields);
      st.jira.set(key, current);
      console.log(`  utworzone: ${key}`);
    }
    const d = diffIssue(spec, current, st.ctx);
    for (const w of d.warnings) console.log(`! ${key} ${spec.id}: ${w}`);
    counts.warnings += d.warnings.length;
    if (!d.changes.length) {
      if (!createdNow) counts.same++;
      continue;
    }
    console.log(`~ ${key} ${label}:`);
    for (const c of d.changes) console.log(`    ${c}`);
    if (!apply) continue;
    // Story Points go through the board (like inline editing on the board): the field is not on every edit screen.
    const { [st.fields.sp]: storyPoints, ...fields } = d.fields;
    for (const w of await putFields(st.client, key, fields)) {
      counts.warnings++;
      console.log(`  ! ${w}`);
    }
    if (storyPoints !== undefined) await setEstimation(st.client, key, st.board, Number(storyPoints));
    if (d.move === 'backlog') await st.client.request('POST', '/rest/agile/1.0/backlog/issue', undefined, { issues: [key] });
    else if (d.move) {
      const sprintId = st.ctx.sprintIdOf(d.move.sprint);
      if (sprintId === undefined) throw new Error(`${spec.id}: sprint ${d.move.sprint} has no Jira id`);
      await st.client.request('POST', `/rest/agile/1.0/sprint/${sprintId}/issue`, undefined, { issues: [key] });
    }
    if (d.status) await st.client.transition(key, d.status);
  }

  const known = new Set(Object.values(st.keys));
  const outside = [...st.jira.keys()].filter((k) => !known.has(k));
  if (!only.length && outside.length) console.log(`\nW Jirze, ale nie w backlogu (skrypt ich nie rusza): ${outside.join(', ')}`);
  counts.update = selected.length - counts.create - counts.same;
  console.log(`\n${apply ? 'Gotowe' : 'Podsumowanie'}: ${counts.create} do utworzenia, ${counts.update} do zmiany, ${counts.same} bez zmian, ${counts.warnings} ostrzeżeń.` +
    (apply ? ` Klucze zapisane w ${rel(KEYS_FILE)} — zrób commit.` : ' Wyślij: npm run jira:push'));
  return 0;
}

// ---------------------------------------------------------------------------------- pull and report

async function pull(url: string): Promise<number> {
  const st = await connect(url);
  if (!st) return 1;
  const idOf = new Map(Object.entries(st.keys).map(([id, key]) => [String(key), id]));
  const sprintName = (id: number) => st.jiraSprints.get(id)?.name.replace(/ - .*/, '') ?? String(id);
  console.log('| Klucz | Typ | Status | Sprint | Osoba | SP | Szacunek | Zalogowane | Tytuł | Id w backlogu |');
  console.log('|---|---|---|---|---|---|---|---|---|---|');
  for (const j of st.jira.values()) {
    const h = (s?: number) => (s ? fmtHours(Math.round(s / 60)) : '—');
    console.log(`| ${j.key} | ${j.type} | ${j.status} | ${j.sprints.map((s) => sprintName(s.id)).join(', ') || '—'} | ${j.assignee ?? '—'} | ${j.sp ?? '—'} | ${h(j.estimateSeconds)} | ${h(j.spentSeconds)} | ${short(j.summary, 50)} | ${idOf.get(j.key) ?? '**brak**'} |`);
  }
  const gone = Object.entries(st.keys).filter(([, k]) => typeof k === 'string' && !st.jira.has(k)).map(([id, k]) => `${id}=${k}`);
  if (gone.length) console.log(`\nW jira-keys.json, ale nie ma w Jirze: ${gone.join(', ')}`);
  return 0;
}

async function report(url: string, sprintFilter: string | undefined): Promise<number> {
  const st = await connect(url);
  if (!st) return 1;
  const name = (login?: string) => st.data.member.find((m) => m.jira === login)?.name ?? login ?? '(nikt)';
  for (const s of st.data.sprint.filter((x) => !sprintFilter || x.id === sprintFilter)) {
    const id = st.ctx.sprintIdOf(s.id);
    if (id === undefined) continue;
    const parents = [...st.jira.values()].filter((j) => j.type !== 'Podzadanie' && j.sprints.some((x) => x.id === id));
    const keys = new Set(parents.map((p) => p.key));
    const all = [...parents, ...[...st.jira.values()].filter((j) => j.parent && keys.has(j.parent))];
    const sp = (list: JiraIssue[]) => list.reduce((a, j) => a + (j.sp ?? 0), 0);
    // Estimates come from the backlog when Jira has none (time tracking hidden on the screens).
    const planned = new Map(st.issues.flatMap((i) => (st.ctx.keyOf(i.id) && i.minutes ? [[st.ctx.keyOf(i.id)!, i.minutes * 60] as [string, number]] : [])));
    const seconds = (j: JiraIssue, f: 'estimateSeconds' | 'spentSeconds') => (f === 'estimateSeconds' ? j.estimateSeconds ?? planned.get(j.key) : j.spentSeconds) ?? 0;
    const h = (list: JiraIssue[], f: 'estimateSeconds' | 'spentSeconds') => fmtHours(Math.round(list.reduce((a, j) => a + seconds(j, f), 0) / 60));
    console.log(`\n## ${s.id} — ${st.jiraSprints.get(id)?.name} (${st.jiraSprints.get(id)?.state.toLowerCase()})\n`);
    console.log(`SP: ${sp(parents)} zaplanowane, ${sp(parents.filter((p) => p.status === 'Gotowe'))} zrobione. Godziny: ${h(all, 'estimateSeconds')} szacowane, ${h(all, 'spentSeconds')} zalogowane.\n`);
    console.log('| Osoba | Zgłoszenia | Szacunek [h] | Zalogowane [h] |\n|---|---|---|---|');
    for (const login of [...new Set(all.map((j) => j.assignee))]) {
      const mine = all.filter((j) => j.assignee === login);
      console.log(`| ${name(login)} | ${mine.length} | ${h(mine, 'estimateSeconds')} | ${h(mine, 'spentSeconds')} |`);
    }
  }
  console.log('\nZalogowane = czas zapisany na zgłoszeniach tej osoby (Log Work).');
  return 0;
}

// --------------------------------------------------------------------------------------------- worklog

async function worklog(url: string, apply: boolean, sprintFilter: string | undefined): Promise<number> {
  const st = await connect(url);
  if (!st) return 1;
  const me = await st.client.request<{ name: string; displayName: string }>('GET', '/rest/api/2/myself');
  const member = st.data.member.find((m) => m.jira === me.name);
  if (!member) {
    console.log(`Token należy do ${me.name} (${me.displayName}), którego nie ma w [[member]] w backlog.toml.`);
    return 1;
  }
  const sprintOf = (i: Issue): string | undefined => i.sprint ?? st.issues.find((p) => p.id === i.parent)?.sprint;
  const mine = st.issues.filter((i) => i.assignee === member.id && i.status === 'Gotowe' && (i.minutes ?? 0) > 0 && st.ctx.keyOf(i.id)
    && (!sprintFilter || sprintOf(i) === sprintFilter));
  console.log(`${apply ? 'WORKLOG' : 'WORKLOG — podgląd (dopisz --apply, żeby zapisać)'}: ${member.name}, ${mine.length} zgłoszeń z przydziałem\n`);
  let logged = 0;
  for (const i of mine) {
    const key = st.ctx.keyOf(i.id)!;
    const { worklogs } = await st.client.request<{ worklogs: { author: { name: string } }[] }>('GET', `/rest/api/2/issue/${key}/worklog`);
    if (worklogs.some((w) => w.author.name === me.name)) {
      console.log(`= ${key} ${i.id}: już masz tu zalogowany czas — pomijam`);
      continue;
    }
    if (!i.date) {
      console.log(`! ${key} ${i.id}: brak daty (date albo koniec sprintu) — pomijam`);
      continue;
    }
    console.log(`+ ${key} ${i.id}: ${formatMinutes(i.minutes!)} dnia ${i.date} — „${short(i.summary)}”`);
    if (!apply) continue;
    await st.client.request('POST', `/rest/api/2/issue/${key}/worklog`, { adjustEstimate: 'auto' }, {
      timeSpentSeconds: i.minutes! * 60, started: `${i.date}T12:00:00.000+0100`, comment: 'Czas z przydziału w backlog.toml (npm run jira:worklog).',
    });
    logged++;
  }
  console.log(apply ? `\nZalogowano ${logged} wpisów.` : '\nNic nie zapisałem.');
  return 0;
}

// ------------------------------------------------------------------------------------------------ main

const isMain = process.argv[1]?.replaceAll('\\', '/').endsWith('tools/jira/sync-jira.ts');
if (isMain) {
  run(async () => {
    const { values } = parseArgs({
      options: {
        check: { type: 'boolean', default: false },
        pull: { type: 'boolean', default: false },
        plan: { type: 'boolean', default: false },
        push: { type: 'boolean', default: false },
        report: { type: 'boolean', default: false },
        worklog: { type: 'boolean', default: false },
        apply: { type: 'boolean', default: false },
        only: { type: 'string', multiple: true, default: [] },
        sprint: { type: 'string' },
        url: { type: 'string', default: process.env.JIRA_URL ?? DEFAULT_URL },
        insecure: { type: 'boolean', default: false },
      },
    });
    if (values.insecure) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    const url = values.url!;
    if (values.pull) return pull(url);
    if (values.plan || values.push) return planOrPush(url, values.only, values.push);
    if (values.report) return report(url, values.sprint);
    if (values.worklog) return worklog(url, values.apply, values.sprint);
    const base = loadValid();
    if (!base) return 1;
    const issues = expand(base.data);
    const linked = issues.filter((i) => base.keys[i.id]).length;
    console.log(`OK: backlog valid for Jira (${issues.length} issues, ${linked} linked in ${rel(KEYS_FILE)}, ${issues.length - linked} not in Jira yet)`);
    return 0;
  });
}
