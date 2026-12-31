/**
 * R4 — budget enforcement and R5 — rendering correctness.
 *
 * A CV that silently runs to four pages, or that breaks on an apostrophe, fails
 * at the only moment that matters: when a human opens it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadProfile } from '../src/load.mjs';
import { select, keywordGaps, selectSections } from '../src/select.mjs';
import { renderHTML } from '../src/render-html.mjs';
import { fixture, cleanup, minimal, target } from './helpers.mjs';

/** n atoms in one role, all verified. */
function manyAtoms(n, roles = 1) {
  const exp = [];
  const ev = [];
  for (let r = 0; r < roles; r++) {
    const atoms = [];
    for (let i = 0; i < n; i++) {
      atoms.push(`      - { id: R${r}-${i}, text: Shipped improvement number ${i}., evidence: [EV${r}-${i}] }`);
      ev.push(`  - { id: EV${r}-${i}, claim: c, source: Real, defensible: true }`);
    }
    exp.push(`  - id: EXP-${r}\n    org: Org${r}\n    title: Role\n    start: "20${10 + r}-01"\n    atoms:\n${atoms.join('\n')}`);
  }
  return {
    'identity.yml': 'identity:\n  name: Test Person\n',
    'experience.yml': `experience:\n${exp.join('\n')}\n`,
    'evidence.yml': `evidence:\n${ev.join('\n')}\n`
  };
}

test('R4.1 atoms_total is enforced', () => {
  const dir = fixture(manyAtoms(20));
  const { selected } = select(loadProfile(dir), target({ budget: { atoms_total: 5 } }));
  assert.equal(selected.length, 5);
  cleanup(dir);
});

test('R4.2 atoms_per_role is enforced across roles', () => {
  const dir = fixture(manyAtoms(10, 3));
  const { selected } = select(loadProfile(dir), target({ budget: { atoms_per_role: 2, atoms_total: 99 } }));
  const perRole = {};
  for (const a of selected) perRole[a.role] = (perRole[a.role] ?? 0) + 1;
  for (const [role, n] of Object.entries(perRole)) {
    assert.ok(n <= 2, `${role} exceeded atoms_per_role with ${n}`);
  }
  cleanup(dir);
});

test('R4.3 pinned atoms do not silently blow the total budget', () => {
  const files = manyAtoms(10);
  files['experience.yml'] = files['experience.yml'].replace(
    /- \{ id: (R0-[0-4]), text: ([^}]+)\}/g,
    '- { id: $1, text: $2, pinned: true }'
  );
  const dir = fixture(files);
  const { selected, notes } = select(loadProfile(dir), target({ budget: { atoms_total: 2 } }));
  assert.ok(
    selected.length <= 2 || notes.some((n) => /budget/i.test(n)),
    `budget of 2 produced ${selected.length} atoms with no warning — overflow must be reported`
  );
  cleanup(dir);
});

test('R4.4 every dropped atom carries a reason', () => {
  const dir = fixture(manyAtoms(10));
  const { dropped } = select(loadProfile(dir), target({ budget: { atoms_total: 3 } }));
  assert.ok(dropped.length > 0);
  for (const d of dropped) assert.ok(d.reason, `atom ${d.id} dropped with no reason`);
  cleanup(dir);
});

test('R4.5 section budgets are reported, not silent', () => {
  const dir = fixture({
    ...minimal(),
    'projects.yml': `
projects:
  - { id: P1, name: One, text: A thing., tags: [x] }
  - { id: P2, name: Two, text: A thing., tags: [x] }
  - { id: P3, name: Three, text: A thing., tags: [x] }
  - { id: P4, name: Four, text: A thing., tags: [x] }
`
  });
  const sections = selectSections(loadProfile(dir), target({ budget: { projects: 2 } }));
  assert.equal(sections.projects.length, 2);
  assert.equal(sections.dropped.projects.length, 2, 'cut projects must be recorded');
  assert.equal(sections.dropped.projects[0].limit, 2);
  cleanup(dir);
});

test('R5.1 HTML-significant characters in content are escaped', () => {
  const dir = fixture(minimal({
    atomText: 'Cut latency <300ms & raised coverage to >80% for "p99" cases.'
  }));
  const profile = loadProfile(dir);
  const html = renderHTML(profile, target(), select(profile, target()));
  assert.doesNotMatch(html, /<300ms/, 'raw < from content leaked into markup');
  assert.match(html, /&lt;300ms/);
  assert.match(html, /&amp; raised/);
  cleanup(dir);
});

test('R5.2 an apostrophe in a name does not corrupt the page', () => {
  const dir = fixture({
    ...minimal(),
    'identity.yml': "identity:\n  name: \"Siobhán O'Brien\"\n"
  });
  const profile = loadProfile(dir);
  const html = renderHTML(profile, target(), select(profile, target()));
  assert.match(html, /O'Brien/);
  cleanup(dir);
});

test('R5.3 roles render reverse-chronologically, current first', () => {
  const dir = fixture({
    'identity.yml': 'identity:\n  name: T\n',
    'experience.yml': `
experience:
  - id: EXP-old
    org: Oldest
    title: X
    start: "2010-01"
    end: "2015-01"
    atoms: [{ id: O-1, text: An older accomplishment., evidence: [E1] }]
  - id: EXP-now
    org: Current
    title: Y
    start: "2020-01"
    end: present
    atoms: [{ id: N-1, text: A current accomplishment., evidence: [E2] }]
  - id: EXP-mid
    org: Middle
    title: Z
    start: "2016-01"
    end: "2019-12"
    atoms: [{ id: M-1, text: A middle accomplishment., evidence: [E3] }]
`,
    'evidence.yml': `
evidence:
  - { id: E1, claim: c, source: Real, defensible: true }
  - { id: E2, claim: c, source: Real, defensible: true }
  - { id: E3, claim: c, source: Real, defensible: true }
`
  });
  const profile = loadProfile(dir);
  const html = renderHTML(profile, target(), select(profile, target()));
  const order = ['Current', 'Middle', 'Oldest'].map((o) => html.indexOf(o));
  assert.ok(order[0] < order[1] && order[1] < order[2],
    `roles out of order: ${JSON.stringify(order)}`);
  cleanup(dir);
});

test('R5.4 a role whose atoms were all dropped does not render as an empty block', () => {
  const dir = fixture(minimal({ evidenceDefensible: false }));
  const profile = loadProfile(dir);
  const selection = select(profile, target(), { strict: true });
  const html = renderHTML(profile, target(), selection);
  assert.doesNotMatch(html, /Acme/, 'a role with no surviving atoms must not render');
  cleanup(dir);
});

test('R5.5 work_authorization reaches the page', () => {
  const dir = fixture({
    ...minimal(),
    'identity.yml': `
identity:
  name: Test Person
  work_authorization:
    Colombia: Citizen
`
  });
  const profile = loadProfile(dir);
  const html = renderHTML(profile, target(), select(profile, target()));
  assert.match(html, /Colombia/);
  assert.match(html, /Citizen/);
  cleanup(dir);
});

test('R5.6 keyword gaps report only terms genuinely absent', () => {
  const dir = fixture(minimal({ atomText: 'Built the evaluation harness for model output.' }));
  const profile = loadProfile(dir);
  const t = target({ keywords: ['evaluation', 'kubernetes'] });
  const gaps = keywordGaps(select(profile, t).selected, t);
  assert.deepEqual(gaps, ['kubernetes']);
  cleanup(dir);
});

test('R5.7 renders without crashing on a profile that has only identity', () => {
  const dir = fixture({ 'identity.yml': 'identity:\n  name: Sparse Person\n' });
  const profile = loadProfile(dir);
  const html = renderHTML(profile, target(), select(profile, target()));
  assert.match(html, /Sparse Person/);
  cleanup(dir);
});

/** One degree and four certifications, tagged like a real profile. */
function education() {
  return {
    ...minimal(),
    'education.yml': `
education:
  - { id: DEG, kind: degree, credential: B.Eng. Electronics, institution: Uni, start: "2006", end: "2011" }
  - { id: C-qa, kind: certification, credential: ISTQB Foundation, institution: iSQI, end: "2017", tags: [quality] }
  - { id: C-ai, kind: certification, credential: Model-based Testing, institution: edX, end: "2021", tags: [quality, ai] }
  - { id: C-lead, kind: certification, credential: Coaching for Managers, institution: CCB, end: "2015", tags: [leadership] }
  - { id: C-old, kind: course, credential: Construction Supervision, institution: CCB, end: "2016", tags: [earlier] }
`
  };
}

test('R4.6 budget.certifications caps certifications, never degrees, and records the cut', () => {
  const dir = fixture(education());
  const s = selectSections(loadProfile(dir), target({ prefer: ['ai'], budget: { certifications: 1 } }));
  assert.deepEqual(s.degrees.map((e) => e.id), ['DEG']);
  assert.deepEqual(s.certifications.map((e) => e.id), ['C-ai'], 'the preferred-tag certification should win the one slot');
  assert.equal(s.dropped.certifications.length, 3);
  for (const d of s.dropped.certifications) {
    assert.equal(d.reason, 'budget');
    assert.equal(d.limit, 1);
  }
  cleanup(dir);
});

test('R4.7 exclude tags and force_exclude remove certifications; force_include keeps one past both', () => {
  const dir = fixture(education());
  const s = selectSections(loadProfile(dir), target({
    exclude: ['earlier', 'quality'],
    force_exclude: ['C-lead'],
    force_include: ['C-qa'],
    budget: { certifications: 0 }
  }));
  assert.deepEqual(s.certifications.map((e) => e.id), ['C-qa'], 'force_include outranks exclude tags and the budget');
  const reasons = Object.fromEntries(s.dropped.certifications.map((d) => [d.id, d.reason]));
  assert.deepEqual(reasons, { 'C-ai': 'excluded tag', 'C-lead': 'force_exclude', 'C-old': 'excluded tag' });
  cleanup(dir);
});

test('R4.8 with no certification rules every entry prints, in profile order', () => {
  const dir = fixture(education());
  const profile = loadProfile(dir);
  const html = renderHTML(profile, target(), select(profile, target()));
  const order = ['ISTQB Foundation', 'Model-based Testing', 'Coaching for Managers', 'Construction Supervision']
    .map((c) => html.indexOf(c));
  assert.ok(order.every((i) => i > 0), `a certification went missing: ${JSON.stringify(order)}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'certifications must keep profile order');
  cleanup(dir);
});

test('R5.8 an excluded certification does not reach the page', () => {
  const dir = fixture(education());
  const profile = loadProfile(dir);
  const t = target({ exclude: ['earlier'], force_exclude: ['C-lead'] });
  const html = renderHTML(profile, t, select(profile, t));
  assert.doesNotMatch(html, /Construction Supervision/);
  assert.doesNotMatch(html, /Coaching for Managers/);
  assert.match(html, /ISTQB Foundation/);
  assert.match(html, /B\.Eng\. Electronics/, 'degrees always print');
  cleanup(dir);
});

test('R5.9 certification url becomes an escaped link; credential_id prints only when asked', () => {
  const dir = fixture({
    ...minimal(),
    'education.yml': `
education:
  - id: C-1
    kind: certification
    credential: "Testing <Advanced>"
    institution: edX
    end: "2021"
    url: 'https://example.org/verify?a=1&b="2"'
    credential_id: ABC-123
  - id: C-2
    kind: certification
    credential: Not a link
    url: "javascript:alert(1)"
`
  });
  const profile = loadProfile(dir);
  const plain = renderHTML(profile, target(), select(profile, target()));
  assert.match(plain, /<a href="https:\/\/example\.org\/verify\?a=1&amp;b=&quot;2&quot;">Testing &lt;Advanced&gt;<\/a>/);
  assert.doesNotMatch(plain, /ABC-123/, 'credential ids stay off the page unless the target asks');
  assert.doesNotMatch(plain, /javascript:/, 'only http(s) urls become links');
  const withIds = renderHTML(profile, target({ credential_ids: true }), select(profile, target()));
  assert.match(withIds, /edX, 2021, ID ABC-123/);
  cleanup(dir);
});

test('R5.10 no empty Certifications line when the target leaves none', () => {
  const dir = fixture(education());
  const profile = loadProfile(dir);
  const t = target({ budget: { certifications: 0 } });
  const html = renderHTML(profile, t, select(profile, t));
  assert.doesNotMatch(html, /Certifications:/);
  assert.match(html, /<h2>Education<\/h2>/);
  cleanup(dir);
});
