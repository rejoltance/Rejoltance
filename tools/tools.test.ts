import { describe, expect, it } from 'vitest';
import { type Backlog, expand, formatMinutes, loadBacklog, plainCriterion, teamShares, toMinutes, validate } from './backlog/model.ts';
import { formatInline, toStorageXhtml } from './confluence/sync-confluence.ts';
import { type Context, diffIssue, type JiraIssue, parseSprints, selectIssues } from './jira/sync-jira.ts';

const TEAM = `
[meta]
jira_project = "PT"
jira_board = 1
[[member]]
id = "ala"
name = "Ala Nowak"
jira = "u1"
[[member]]
id = "ola"
name = "Ola Kowal"
jira = "u2"
[[sprint]]
id = "S1"
name = "Sprint 1"
start = "2026-11-03"
end = "2026-11-16"
[[template]]
id = "spotkanie"
labels = ["spotkanie"]
desc = "Spotkanie."
`;
const backlog = (extra: string): Backlog => loadBacklog(TEAM + extra);

describe('Backlog durations', () => {
  it('reads hours as numbers and Jira-like strings', () => {
    expect([toMinutes(1.5), toMinutes('2h 20m'), toMinutes('40m'), toMinutes('3h'), toMinutes('0.25')]).toEqual([90, 140, 40, 180, 15]);
    expect(toMinutes('soon')).toBeNaN();
    expect([formatMinutes(140), formatMinutes(30), formatMinutes(120)]).toEqual(['2h 20m', '30m', '2h']);
  });

  it('turns GIVEN/WHEN/THEN into plain Polish', () => {
    expect(plainCriterion('GIVEN a WHEN b THEN c')).toBe('*ZAKŁADAJĄC* a, *GDY* b, *WTEDY* c');
  });
});

describe('Backlog expansion', () => {
  it('gives every team member a sub-task with their share (h_each, h_by, h_total)', () => {
    const data = backlog(`
[[item]]
id = "m1"
use = "spotkanie"
title = "Spotkanie #1"
sprint = "S1"
status = "Gotowe"
team = "all"
h_each = 3
h_by = { ola = 2 }
`);
    expect(validate(data, { rules: false })).toEqual([]);
    const issues = expand(data);
    expect(issues.map((i) => [i.id, i.type, i.minutes, i.assignee, i.status, i.date])).toEqual([
      ['m1', 'Zadanie', undefined, undefined, 'Gotowe', '2026-11-16'],
      ['m1/ala', 'Podzadanie', 180, 'ala', 'Gotowe', '2026-11-16'],
      ['m1/ola', 'Podzadanie', 120, 'ola', 'Gotowe', '2026-11-16'],
    ]);
    expect(issues[0].labels).toEqual(['spotkanie', 'praca-grupowa']);
    expect(issues[1].summary).toBe('Spotkanie #1 — Ala');
    expect(issues[1].description).toMatch(/^Przydział czasu dla: Ala Nowak, w zadaniu zespołowym „Spotkanie #1”\.\n\n\*Szacunek czasu:\* 3h\n\n----\n/);
    expect(teamShares({ team: 'all', h_total: 1 }, data.member).map((s) => s.minutes)).toEqual([30, 30]);
  });

  it('numbers decomposition sub-tasks and rejects ones over 4 h', () => {
    const data = backlog(`
[[item]]
id = "x"
title = "Duże zadanie"
[[item.task]]
title = "Część 1"
h = 4
who = "ala"
[[item.task]]
title = "Część 2"
h = 5
`);
    expect(expand(data).map((i) => i.id)).toEqual(['x', 'x-T1', 'x-T2']);
    expect(validate(data, { rules: false })).toEqual(['item x task 2: h must be in (0, 4] hours (got 5)']);
  });

  it('reports unknown members, sprints and mixed estimates', () => {
    const data = backlog(`
[[item]]
id = "y"
title = "Zadanie"
sprint = "S9"
who = "ewa"
h = 1
team = "all"
h_each = 1
`);
    expect(validate(data, { rules: false })).toEqual([
      "item y: unknown sprint 'S9'",
      "item y: unknown member 'ewa'",
      'item y: use only one of tasks, team or h (got team + h)',
    ]);
  });

  it('keeps the repository backlog valid', () => {
    expect(validate(loadBacklog())).toEqual([]);
  });
});

describe('Jira diff', () => {
  const ctx: Context = {
    fields: { sp: 'cf_sp', epicLink: 'cf_epic', epicName: 'cf_name', sprint: 'cf_sprint' },
    keyOf: (id) => ({ E0: 'PT-1', x: 'PT-2' })[id],
    login: (m) => ({ ala: 'u1' })[m],
    sprintIdOf: (s) => ({ S1: 11, S0: 10 })[s],
    sprintState: (id) => ({ 10: 'CLOSED', 11: 'FUTURE' })[id],
  };
  const current: JiraIssue = { key: 'PT-2', type: 'Zadanie', summary: 'Stary', description: '', status: 'Do zrobienia', sprints: [], labels: ['a'] };

  it('lists only the fields the backlog sets', () => {
    const d = diffIssue({ id: 'x', type: 'Zadanie', summary: 'Nowy', description: 'Opis', labels: ['a', 'b'], sp: 2, minutes: 90, assignee: 'ala', epic: 'E0', sprint: 'S1', status: 'Gotowe' }, current, ctx);
    expect(d.fields).toEqual({
      summary: 'Nowy', description: 'Opis', cf_sp: 2, timetracking: { originalEstimate: '1h 30m' }, assignee: { name: 'u1' }, cf_epic: 'PT-1', labels: ['a', 'b'],
    });
    expect(d.move).toEqual({ sprint: 'S1' });
    expect(d.status).toBe('Gotowe');
    expect(diffIssue({ id: 'x', type: 'Zadanie', summary: 'Stary', description: '', labels: [], minutes: 90 }, current, { ...ctx, estimates: false }).changes).toEqual([]);
  });

  it('never clears fields, never touches closed sprints and sends open ones to the backlog', () => {
    const same = { id: 'x', type: 'Zadanie' as const, summary: 'Stary', description: '', labels: [] };
    expect(diffIssue(same, { ...current, assignee: 'u9', sp: 3 }, ctx).changes).toEqual([]);
    expect(diffIssue({ ...same, sprint: 'S0' }, { ...current, sprints: [{ id: 11, state: 'ACTIVE' }] }, ctx).move).toBeUndefined();
    expect(diffIssue(same, { ...current, sprints: [{ id: 11, state: 'FUTURE' }] }, ctx).move).toBe('backlog');
    expect(diffIssue(same, { ...current, sprints: [{ id: 10, state: 'CLOSED' }] }, ctx).move).toBeUndefined();
  });

  it('keeps descriptions written by hand in Jira and replaces its own', () => {
    const spec = { id: 'x', type: 'Zadanie' as const, summary: 'Stary', description: 'Nowy opis', labels: [] };
    const byHand = diffIssue(spec, { ...current, description: 'Historia z Jiry' }, ctx);
    expect([byHand.fields, byHand.warnings]).toEqual([{}, ['opis w Jirze napisano ręcznie — zostawiam go']]);
    expect(diffIssue(spec, { ...current, description: 'Stary opis\n\n----\n_Źródło: repozytorium Rejoltance, plik backlog.toml (x)._' }, ctx).fields)
      .toEqual({ description: 'Nowy opis' });
  });

  it('reads sprint field values and selects sub-tasks with --only', () => {
    expect(parseSprints(['com.atlassian.greenhopper.service.sprint.Sprint@1a[id=3165,rapidViewId=510,state=FUTURE,name=Sprint 0]', { id: 7, state: 'active' }]))
      .toEqual([{ id: 3165, state: 'FUTURE' }, { id: 7, state: 'ACTIVE' }]);
    const issues = [{ id: 'a' }, { id: 'a-T1', parent: 'a' }, { id: 'b' }] as never[];
    expect(selectIssues(issues, ['a']).map((i: { id: string }) => i.id)).toEqual(['a', 'a-T1']);
  });
});

describe('Markdown -> Confluence storage XHTML', () => {
  it('converts inline code, links and emphasis and escapes HTML', () => {
    expect(formatInline('**Bold** `a<b` [docs](../x.md) [site](https://example.com) *it* <br/>')).toBe(
      '<strong>Bold</strong> <code>a&lt;b</code> <strong>docs</strong> (<code>../x.md</code>) <a href="https://example.com">site</a> <em>it</em> <br />',
    );
  });

  it('skips the first H1, keeps the source banner and renders tables, lists and code', () => {
    const xhtml = toStorageXhtml('# Title\n\n## Part\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n- one\n- two\n\n```ts\nconst x = 1;\n```\n', 'docs/x.md', false);

    expect(xhtml).toContain('<code>docs/x.md</code>');
    expect(xhtml).not.toContain('<h1>');
    expect(xhtml).toContain('<h2>Part</h2>');
    expect(xhtml).toContain('<td><p>1</p></td>');
    expect(xhtml).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(xhtml).toContain('<![CDATA[const x = 1;]]>');
  });
});
