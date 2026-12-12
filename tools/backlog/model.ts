// Backlog model shared by the backlog summary (backlog.ts) and the Jira sync (../jira/sync-jira.ts).
//
// Source of truth: docs/03-dokumentacja-procesowa/02-backlog/backlog.toml (written by people and agents).
// Link state:      docs/03-dokumentacja-procesowa/02-backlog/jira-keys.json (written only by `npm run jira:push`):
//                  backlog id -> Jira issue key ("E1-S02": "PT2026GCGS-20"), sprint id -> Jira sprint id ("S0": 3165).
//
// `expand()` turns the TOML into a flat list of Jira issues: epics, stories, items (tasks, bugs, meetings) and their
// sub-tasks. Two kinds of sub-tasks:
//   - decomposition: [[...task]] entries (`<id>-T<n>`), at most 4 h each;
//   - group work:    `team = [...]` (or "all") gives every listed member a sub-task with their share (`<id>/<member>`).
import { existsSync, readdirSync } from 'node:fs';
import { parse } from 'smol-toml';
import { readText, repoPath } from '../lib.ts';

export const BACKLOG_DIR = repoPath('docs/03-dokumentacja-procesowa/02-backlog');
export const SOURCE = `${BACKLOG_DIR}/backlog.toml`;
export const KEYS_FILE = `${BACKLOG_DIR}/jira-keys.json`;
const SPECS_DIR = repoPath('openspec/specs');
const RULES_INDEX = repoPath('docs/01-dokumentacja-systemowa/03-indeks-regul-r-nn.md');

export const STORY_POINTS = [0.5, 1, 2, 3, 5, 8, 13];
export const MAX_SUBTASK_MINUTES = 4 * 60;
export const STATUSES = ['Do zrobienia', 'W toku', 'Gotowe'];
export const ITEM_TYPES = ['Zadanie', 'Historyjka', 'Błąd w programie'];
export const PRIORITY: Record<string, string> = { W0: 'Highest', W1: 'High', W2: 'Medium', W3: 'Low' };
export const WAVE_NAME: Record<string, string> = { W0: 'fundament', W1: 'MVP (semestr 1)', W2: 'pełna gra (semestr 2)', W3: 'dodatki' };
export const SEMESTER_OF_WAVE: Record<string, number> = { W0: 1, W1: 1, W2: 2, W3: 2 };

/** Hours as a number (1.5) or a Jira-like string ("2h 20m", "40m"). */
export type Hours = number | string;

export interface Member { id: string; name: string; jira: string; role?: string }
export interface Sprint { id: string; name?: string; start?: string; end?: string; goal?: string }
export interface Task { title?: string; h?: Hours; who?: string }

/** Fields shared by stories and items: who does it, how long, where and in what state. */
interface Work {
  title?: string; desc?: string; sprint?: string; status?: string; sp?: number; who?: string; date?: string; labels?: string[];
  team?: string[] | 'all'; h_each?: Hours; h_total?: Hours; h_by?: Record<string, Hours>; task?: Task[];
}
export interface Story extends Work {
  id?: string; as_a?: string; i_want?: string; so_that?: string; acceptance?: string[]; wave?: string; rules?: string[];
  estimate_h?: Hours; push?: boolean;
}
export interface Epic { id?: string; name?: string; component?: string; description?: string; owner?: string; story?: Story[] }
export interface Item extends Work { id?: string; type?: string; epic?: string; priority?: string; h?: Hours; use?: string }
export interface Template extends Omit<Item, 'use'> { id?: string }
export interface Meta { project_key?: string; jira_url?: string; jira_project?: string; jira_board?: number; team_size?: number; hours_per_person_week?: number }
export interface Backlog { meta: Meta; member: Member[]; sprint: Sprint[]; epic: Epic[]; item: Item[]; template: Template[] }

export type IssueType = 'Epika' | 'Historyjka' | 'Zadanie' | 'Podzadanie' | 'Błąd w programie';
export interface Issue {
  id: string; type: IssueType; summary: string; description: string; labels: string[];
  parent?: string; epic?: string; epicName?: string; sprint?: string; sp?: number; minutes?: number;
  assignee?: string; status?: string; priority?: string; date?: string;
}

export const loadBacklog = (text = readText(SOURCE)): Backlog => {
  const raw = parse(text) as unknown as Partial<Backlog>;
  return { meta: raw.meta ?? {}, member: raw.member ?? [], sprint: raw.sprint ?? [], epic: raw.epic ?? [], item: raw.item ?? [], template: raw.template ?? [] };
};

export const loadKeys = (): Record<string, string | number> => (existsSync(KEYS_FILE) ? JSON.parse(readText(KEYS_FILE)) : {});

export const keysText = (keys: Record<string, string | number>): string =>
  `${JSON.stringify(Object.fromEntries(Object.entries(keys).sort(([a], [b]) => a.localeCompare(b, 'en'))), null, 2)}\n`;

// --------------------------------------------------------------------------------------------- hours

/** Minutes from 1.5, "1.5", "2h 20m", "40m" or "3h"; NaN when the value cannot be read. */
export function toMinutes(value: Hours | undefined): number {
  if (value === undefined) return NaN;
  if (typeof value === 'number') return Math.round(value * 60);
  const text = value.trim();
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text) * 60);
  const m = /^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m)?$/.exec(text);
  if (!m || (!m[1] && !m[2])) return NaN;
  return Math.round(Number(m[1] ?? 0) * 60) + Number(m[2] ?? 0);
}

/** Jira duration string: 140 -> "2h 20m", 30 -> "30m", 120 -> "2h". */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ') || '0m';
}

/** Hours with at most two decimals and no trailing zeros (for tables). */
export const fmtHours = (minutes: number): string => String(Math.round((minutes / 60) * 100) / 100).replace('.', ',');

// --------------------------------------------------------------------------------------- description

/** "GIVEN a WHEN b THEN c" -> "*ZAKŁADAJĄC* a, *GDY* b, *WTEDY* c" (Jira wiki markup). */
export const plainCriterion = (criterion: string): string =>
  criterion.trim().replace(/^GIVEN\s+/, '*ZAKŁADAJĄC* ').replace(/\s+WHEN\s+/, ', *GDY* ').replace(/\s+THEN\s+/, ', *WTEDY* ');

const footer = (id: string): string => `\n\n----\n_Źródło: repozytorium Rejoltance, plik backlog.toml (${id})._`;
const firstName = (member: Member): string => member.name.split(' ')[0];

// ----------------------------------------------------------------------------------------- templates

/** Item with the fields of its template filled in (the item's own fields win). */
export function applyTemplate(item: Item, templates: Template[]): Item {
  if (!item.use) return item;
  const template = templates.find((t) => t.id === item.use);
  if (!template) return item;
  const merged: Item = { ...template, ...item, labels: [...new Set([...(template.labels ?? []), ...(item.labels ?? [])])] };
  if (template.h_by || item.h_by) merged.h_by = { ...template.h_by, ...item.h_by };
  return merged;
}

// -------------------------------------------------------------------------------------------- expand

/** Members of a `team` value in the order of [[member]]. */
const teamOf = (team: Work['team'], members: Member[]): Member[] =>
  team === 'all' ? members : members.filter((m) => (team ?? []).includes(m.id));

/** Minutes for each team member: h_by overrides h_each; h_total is split evenly. */
export function teamShares(work: Work, members: Member[]): { member: Member; minutes: number }[] {
  const team = teamOf(work.team, members);
  const even = work.h_total !== undefined ? Math.round(toMinutes(work.h_total) / team.length) : toMinutes(work.h_each);
  return team.map((member) => ({ member, minutes: work.h_by?.[member.id] !== undefined ? toMinutes(work.h_by[member.id]) : even }));
}

/** Parent issue plus its sub-tasks for one story or item. */
function expandWork(work: Work & { id: string }, parent: Omit<Issue, 'minutes'> & { minutes?: number }, data: Backlog, sprintEnd?: string): Issue[] {
  const date = work.date ?? sprintEnd;
  const out: Issue[] = [];
  const group = work.team !== undefined;
  out.push({ ...parent, labels: group ? [...new Set([...parent.labels, 'praca-grupowa'])] : parent.labels, date });
  const what = parent.type === 'Historyjka' ? 'historyjki' : 'zadania';
  (work.task ?? []).forEach((task, i) => {
    const id = `${work.id}-T${i + 1}`;
    out.push({
      id, type: 'Podzadanie', parent: work.id, summary: task.title ?? '', labels: [],
      description: `Część ${what} „${work.title}”.${footer(id)}`,
      minutes: toMinutes(task.h), assignee: task.who, status: work.status, date,
    });
  });
  if (group) {
    for (const { member, minutes } of teamShares(work, data.member)) {
      const id = `${work.id}/${member.id}`;
      out.push({
        id, type: 'Podzadanie', parent: work.id, summary: `${work.title} — ${firstName(member)}`, labels: ['praca-grupowa'],
        description: `Przydział czasu dla: ${member.name}, w zadaniu zespołowym „${work.title}”.${footer(id)}`,
        minutes, assignee: member.id, status: work.status, date,
      });
    }
  }
  return out;
}

/** Every Jira issue described by the backlog, parents before their sub-tasks, epics first. */
export function expand(data: Backlog): Issue[] {
  const sprintEnd = (id?: string) => data.sprint.find((s) => s.id === id)?.end;
  const leafMinutes = (work: Work, own: Hours | undefined) => (work.task?.length || work.team !== undefined ? undefined : own === undefined ? undefined : toMinutes(own));
  const issues: Issue[] = [];

  for (const epic of data.epic) {
    const name = `${epic.id} ${epic.name}`;
    issues.push({
      id: epic.id!, type: 'Epika', summary: name, epicName: name, labels: [],
      description: `${epic.description}\n\nWłaściciel: ${epic.owner ?? '-'}${footer(epic.id!)}`,
    });
  }
  for (const epic of data.epic) {
    for (const story of epic.story ?? []) {
      if (story.push === false) continue;
      const intro = story.desc ?? `Jako ${story.as_a} chcę ${story.i_want}, aby ${story.so_that}.`;
      const criteria = (story.acceptance ?? []).map((c) => `* ${plainCriterion(c)}`).join('\n');
      const rules = story.rules?.length ? `\n\nReguły gry: ${story.rules.join(', ')}.` : '';
      issues.push(...expandWork({ ...story, id: story.id! }, {
        id: story.id!, type: 'Historyjka', summary: story.title!, epic: epic.id, sprint: story.sprint, sp: story.sp,
        description: `${intro}\n\n*Gotowe, gdy:*\n${criteria}${rules}${footer(story.id!)}`,
        labels: [...(story.labels ?? [])], minutes: leafMinutes(story, story.estimate_h), assignee: story.who,
        status: story.status, priority: PRIORITY[story.wave ?? ''],
      }, data, sprintEnd(story.sprint)));
    }
  }
  for (const raw of data.item) {
    const item = applyTemplate(raw, data.template);
    issues.push(...expandWork({ ...item, id: item.id! }, {
      id: item.id!, type: (item.type ?? 'Zadanie') as IssueType, summary: item.title!, epic: item.epic, sprint: item.sprint, sp: item.sp,
      description: `${item.desc ?? ''}${footer(item.id!)}`.trimStart(),
      labels: [...(item.labels ?? [])], minutes: leafMinutes(item, item.h), assignee: item.who, status: item.status, priority: item.priority,
    }, data, sprintEnd(item.sprint)));
  }
  return issues.map((i) => (i.minutes ? { ...i, description: withEstimate(i.description, i.minutes) } : i));
}

/** Adds "*Szacunek czasu:* 2h" above the footer, so the estimate is visible even where Jira hides time tracking. */
function withEstimate(description: string, minutes: number): string {
  const at = description.indexOf('----\n_Źródło');
  const body = (at < 0 ? description : description.slice(0, at)).trimEnd();
  const rest = at < 0 ? '' : `\n\n${description.slice(at)}`;
  return `${body ? `${body}\n\n` : ''}*Szacunek czasu:* ${formatMinutes(minutes)}${rest}`;
}

// ------------------------------------------------------------------------------------------ validate

function knownRules(): Set<string> {
  const rules = new Set<string>();
  for (const dir of readdirSync(SPECS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    const spec = `${SPECS_DIR}/${dir.name}/spec.md`;
    if (!existsSync(spec)) continue;
    for (const m of readText(spec).matchAll(/^### Requirement: (R-\d+)/gm)) rules.add(m[1]);
  }
  return rules;
}

/** (rule, story) pairs from the Story column of 03-indeks-regul-r-nn.md. */
function rulesIndexLinks(): [string, string][] {
  const pairs: [string, string][] = [];
  for (const line of readText(RULES_INDEX).split('\n')) {
    const cells = line.trim().replace(/^\|+|\|+$/g, '').split('|').map((c) => c.trim());
    if (cells.length >= 6 && /^R-\d+$/.test(cells[0]) && /^E\d-S\d+$/.test(cells[4])) pairs.push([cells[0], cells[4]]);
  }
  return pairs;
}

export function validate(data: Backlog, options: { rules?: boolean } = {}): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const unique = (id: string | undefined, what: string) => {
    if (!id) errors.push(`${what}: missing id`);
    else if (ids.has(id)) errors.push(`duplicate id ${id}`);
    else ids.add(id);
  };
  const members = new Set(data.member.map((m) => m.id));
  const sprints = new Set(data.sprint.map((s) => s.id));
  const epics = new Set(data.epic.map((e) => e.id));

  for (const m of data.member) {
    unique(m.id, 'member');
    if (!m.name || !m.jira) errors.push(`member ${m.id}: needs name and jira (login)`);
  }
  for (const s of data.sprint) {
    unique(s.id, 'sprint');
    for (const d of [s.start, s.end]) if (d !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(d)) errors.push(`sprint ${s.id}: dates must be YYYY-MM-DD`);
    if (!s.name) errors.push(`sprint ${s.id}: missing name (as shown in Jira)`);
  }

  const checkWork = (at: string, w: Work, own: Hours | undefined, ownName: string) => {
    if (!w.title) errors.push(`${at}: missing title`);
    if (w.sprint !== undefined && !sprints.has(w.sprint)) errors.push(`${at}: unknown sprint '${w.sprint}'`);
    if (w.status !== undefined && !STATUSES.includes(w.status)) errors.push(`${at}: status must be one of [${STATUSES.join(', ')}]`);
    if (w.sp !== undefined && !STORY_POINTS.includes(w.sp)) errors.push(`${at}: sp must be one of [${STORY_POINTS.join(', ')}]`);
    if (w.who !== undefined && !members.has(w.who)) errors.push(`${at}: unknown member '${w.who}'`);
    if (w.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(w.date)) errors.push(`${at}: date must be YYYY-MM-DD`);
    if (own !== undefined && !(toMinutes(own) > 0)) errors.push(`${at}: ${ownName} must be a positive duration`);
    const kinds = [w.task?.length ? 'task' : '', w.team !== undefined ? 'team' : '', own !== undefined ? ownName : ''].filter(Boolean);
    if (kinds.length > 1) errors.push(`${at}: use only one of tasks, team or ${ownName} (got ${kinds.join(' + ')})`);
    (w.task ?? []).forEach((t, i) => {
      if (!t.title) errors.push(`${at} task ${i + 1}: missing title`);
      const min = toMinutes(t.h);
      if (!(min > 0 && min <= MAX_SUBTASK_MINUTES)) errors.push(`${at} task ${i + 1}: h must be in (0, 4] hours (got ${t.h})`);
      if (t.who !== undefined && !members.has(t.who)) errors.push(`${at} task ${i + 1}: unknown member '${t.who}'`);
    });
    if (w.team !== undefined) {
      if (w.team !== 'all' && (!Array.isArray(w.team) || w.team.some((m) => !members.has(m)))) errors.push(`${at}: team must be "all" or a list of member ids`);
      if ((w.h_each === undefined) === (w.h_total === undefined)) errors.push(`${at}: team needs exactly one of h_each or h_total`);
      for (const m of Object.keys(w.h_by ?? {})) if (!teamOf(w.team, data.member).some((x) => x.id === m)) errors.push(`${at}: h_by.${m} is not in the team`);
      for (const { member, minutes } of teamShares(w, data.member)) {
        if (!(minutes > 0 && minutes <= MAX_SUBTASK_MINUTES)) errors.push(`${at}: share of ${member.id} must be in (0, 4] hours (got ${formatMinutes(minutes)})`);
      }
    } else if (w.h_each !== undefined || w.h_total !== undefined || w.h_by !== undefined) errors.push(`${at}: h_each / h_total / h_by need team`);
  };

  for (const epic of data.epic) {
    unique(epic.id, 'epic');
    for (const key of ['name', 'description'] as const) if (!epic[key]) errors.push(`epic ${epic.id}: missing '${key}'`);
    for (const story of epic.story ?? []) {
      const at = `story ${story.id ?? '?'}`;
      unique(story.id, 'story');
      if (story.id && !story.id.startsWith(`${epic.id}-S`)) errors.push(`${at}: id must start with '${epic.id}-S'`);
      for (const key of ['as_a', 'i_want', 'so_that'] as const) if (!story[key]) errors.push(`${at}: missing '${key}'`);
      if (!story.acceptance?.length) errors.push(`${at}: needs at least one acceptance criterion`);
      for (const c of story.acceptance ?? []) if (!['GIVEN', 'WHEN', 'THEN'].every((w) => c.includes(w))) errors.push(`${at}: acceptance criterion must contain GIVEN, WHEN and THEN: '${c.slice(0, 60)}'`);
      if (story.sp === undefined) errors.push(`${at}: missing sp`);
      if (!story.wave || !(story.wave in PRIORITY)) errors.push(`${at}: wave must be one of [${Object.keys(PRIORITY).join(', ')}]`);
      if (!story.task?.length && story.team === undefined && story.estimate_h === undefined) errors.push(`${at}: needs tasks, team or estimate_h`);
      checkWork(at, story, story.estimate_h, 'estimate_h');
    }
  }

  const templates = new Set(data.template.map((t) => t.id));
  for (const t of data.template) if (!t.id) errors.push('template: missing id');
  for (const raw of data.item) {
    const at = `item ${raw.id ?? '?'}`;
    unique(raw.id, 'item');
    if (raw.use !== undefined && !templates.has(raw.use)) errors.push(`${at}: unknown template '${raw.use}'`);
    const item = applyTemplate(raw, data.template);
    if (item.type !== undefined && !ITEM_TYPES.includes(item.type)) errors.push(`${at}: type must be one of [${ITEM_TYPES.join(', ')}]`);
    if (item.epic !== undefined && !epics.has(item.epic)) errors.push(`${at}: unknown epic '${item.epic}'`);
    checkWork(at, item, item.h, 'h');
  }

  if (options.rules !== false) {
    const rules = knownRules();
    const stories = new Map(data.epic.flatMap((e) => e.story ?? []).map((s) => [s.id, s]));
    for (const s of stories.values()) for (const r of s.rules ?? []) if (!rules.has(r)) errors.push(`story ${s.id}: rule ${r} not found in openspec/specs`);
    for (const [rule, sid] of rulesIndexLinks()) {
      const story = stories.get(sid);
      if (!story) errors.push(`03-indeks-regul-r-nn.md: ${rule} points to unknown story ${sid}`);
      else if (!(story.rules ?? []).includes(rule)) errors.push(`03-indeks-regul-r-nn.md: ${rule} points to ${sid}, but ${sid} does not list ${rule} in rules`);
    }
  }
  return errors;
}

/** Problems in jira-keys.json: unknown ids and malformed values. */
export function validateKeys(data: Backlog, keys: Record<string, string | number>, project: string): string[] {
  const issueIds = new Set(expand(data).map((i) => i.id));
  const sprintIds = new Set(data.sprint.map((s) => s.id));
  const errors: string[] = [];
  for (const [id, value] of Object.entries(keys)) {
    if (sprintIds.has(id)) {
      if (typeof value !== 'number') errors.push(`jira-keys.json: sprint ${id} must map to a numeric Jira sprint id`);
    } else if (!issueIds.has(id)) errors.push(`jira-keys.json: '${id}' is not in backlog.toml (removed? delete the entry or restore the item)`);
    else if (typeof value !== 'string' || !new RegExp(`^${project}-\\d+$`).test(value)) errors.push(`jira-keys.json: '${id}' must map to a ${project}-<n> key`);
  }
  const seen = new Map<string | number, string>();
  for (const [id, value] of Object.entries(keys)) {
    if (seen.has(value)) errors.push(`jira-keys.json: ${value} is used by both '${seen.get(value)}' and '${id}'`);
    seen.set(value, id);
  }
  return errors;
}
