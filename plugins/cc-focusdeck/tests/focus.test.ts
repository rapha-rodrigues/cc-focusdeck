import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import {
  actionOf,
  bandColors,
  bandStateLine,
  barRuns,
  clockText,
  hiddenLines,
  isApprovedPlan,
  parsePlanSteps,
  pausedAt,
  progressOf,
  stampSteps,
  stepCaption,
  stepsFromTodos,
  stepsHidden,
  stepsInView,
  stepTime,
  stepTint,
  taskElapsed,
  toStatus,
  feedInView,
  canPost,
  detailOf,
  endsOnLastStep,
  FOCUS_MARKER,
  FOCUS_TOOL,
  FOCUS_TOOL_DESCRIPTION,
  MAX_STEPS,
  outputOf,
  progressPost,
  progressReply,
  stepsAfterPost,
  withCall,
  withCallDone,
} from '../hooks/lib/focus'
import type { FocusTask, StepStatus } from '../types'

const taskOf = (...statuses: StepStatus[]): FocusTask => ({
  title: 'build it',
  startedAt: 0,
  doneAt: null,
  steps: statuses.map((status, i) => ({ id: `s${i}`, text: `step ${i + 1}`, status })),
})

describe('focus arithmetic', () => {
  test('progress and the caption follow the steps', () => {
    const t = taskOf('completed', 'in_progress', 'pending', 'pending')
    expect(progressOf(t)).toBe(25)
    expect(stepCaption(t)).toBe('Step 2 of 4')
    expect(progressOf(taskOf())).toBe(0)
    expect(stepCaption(taskOf())).toBe('Working…')
    expect(progressOf({ ...t, doneAt: 9 })).toBe(100)
    expect(stepCaption({ ...t, doneAt: 9 })).toBe('Done')
    // A task whose last turn ended without an answer says how it stopped.
    expect(stepCaption({ ...taskOf(), doneAt: 9, stoppedBy: 'aborted' })).toBe('Interrupted')
    expect(stepCaption({ ...taskOf(), doneAt: 9, stoppedBy: 'error' })).toBe('Error')
    expect(stepCaption({ ...taskOf(), doneAt: 9, stoppedBy: 'refusal' })).toBe('Refused')
    // Without a running step the caption points at the first one not done.
    expect(stepCaption(taskOf('completed', 'completed', 'pending'))).toBe('Step 3 of 3')
    expect(stepCaption(taskOf('completed', 'completed'))).toBe('Step 2 of 2')
  })

  test('the bar fills whole cells, in one color or eight', () => {
    expect(barRuns('blue', '#60a5fa', 40, 50)).toEqual({ filled: 20, runs: [{ color: '#60a5fa', cells: 20 }] })
    expect(barRuns('green', '#4ade80', 40, 0)).toEqual({ filled: 0, runs: [] })
    expect(barRuns('green', '#4ade80', 10, 250).filled).toBe(10)
    const full = barRuns('rainbow', '', 40, 100)
    expect(full.runs).toHaveLength(8)
    expect(full.runs.reduce((n, r) => n + r.cells, 0)).toBe(40)
    const half = barRuns('rainbow', '', 40, 50)
    expect(half.runs.reduce((n, r) => n + r.cells, 0)).toBe(20)
    expect(half.runs.length).toBeLessThan(8)
  })

  test('the window keeps the running step near the top and never runs past the end', () => {
    const long = taskOf(...Array<StepStatus>(5).fill('completed'), 'in_progress', 'pending', 'pending', 'pending', 'pending')
    const shown = stepsInView(long)
    expect(shown).toHaveLength(6)
    expect(shown[2]?.status).toBe('in_progress')
    expect(stepsInView(taskOf('pending', 'pending'))).toHaveLength(2)
    const tail = taskOf(...Array<StepStatus>(8).fill('completed'), 'in_progress')
    expect(stepsInView(tail).map(s => s.id)).toEqual(['s3', 's4', 's5', 's6', 's7', 's8'])
  })

  test('the steps out of the window are counted by side, and each side has its own line', () => {
    const done = (n: number) => Array<StepStatus>(n).fill('completed')
    const todo = (n: number) => Array<StepStatus>(n).fill('pending')
    // Seven steps, the fifth running: steps 2 to 7 are shown and step 1 is
    // hidden above, so nothing may read as a step after the seventh.
    const fifth = taskOf(...done(4), 'in_progress', ...todo(2))
    expect(stepsInView(fifth).map(s => s.id)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6'])
    expect(stepsHidden(fifth)).toEqual({ above: 1, below: 0 })
    expect(hiddenLines(fifth)).toEqual({ above: '1 earlier · 4 done', below: '' })
    // Hidden only below: the window starts at the first step.
    const second = taskOf('completed', 'in_progress', ...todo(7))
    expect(stepsHidden(second)).toEqual({ above: 0, below: 3 })
    expect(hiddenLines(second)).toEqual({ above: '', below: '+3 more · 1 done' })
    // On both sides the done count is said once, on the line under the list.
    const middle = taskOf(...done(5), 'in_progress', ...todo(4))
    expect(stepsHidden(middle)).toEqual({ above: 3, below: 1 })
    expect(hiddenLines(middle)).toEqual({ above: '3 earlier', below: '+1 more · 5 done' })
    // Nothing hidden: no line. The counts follow the room given.
    expect(stepsHidden(taskOf('in_progress', 'pending'))).toEqual({ above: 0, below: 0 })
    expect(hiddenLines(taskOf('in_progress', 'pending'))).toEqual({ above: '', below: '' })
    expect(stepsHidden(middle, 4)).toEqual({ above: 3, below: 3 })
    for (const t of [fifth, second, middle]) expect(stepsHidden(t).above + stepsInView(t).length + stepsHidden(t).below).toBe(t.steps.length)
  })

  test('todos become steps, the active form while one runs; a clock reads in seconds and minutes', () => {
    const steps = stepsFromTodos([
      { content: 'Plan', status: 'completed', activeForm: 'Planning' },
      { content: 'Build', status: 'in_progress', activeForm: 'Building' },
      { content: 'Ship', status: 'odd', activeForm: '' },
    ])
    expect(steps.map(s => [s.id, s.text, s.status])).toEqual([
      ['todo-0', 'Plan', 'completed'],
      ['todo-1', 'Building', 'in_progress'],
      ['todo-2', 'Ship', 'pending'],
    ])
    expect(toStatus('in_progress')).toBe('in_progress')
    expect(toStatus('whatever')).toBe('pending')
    expect(clockText(0)).toBe('0s')
    expect(clockText(59_999)).toBe('59s')
    expect(clockText(65_000)).toBe('1m 5s')
    expect(bandColors('custom', { bar: '#1', text: '#2', border: '#3' })).toEqual({ bar: '#1', text: '#2', border: '#3' })
    expect(bandColors('light', { bar: '#1', text: '#2', border: '#3' }).text).toBe('text')
  })

  test('step clocks: running stamps a start, done stamps an end, a relay from the finish before', () => {
    const a = { id: 'a', text: 'A', status: 'in_progress' as const }
    const b = { id: 'b', text: 'B', status: 'pending' as const }
    const c = { id: 'c', text: 'C', status: 'pending' as const }
    const first = stampSteps([], [a, b, c], 10_000, 0)
    expect(first[0]).toMatchObject({ startedAt: 10_000 })
    expect(first[0]).not.toHaveProperty('doneAt')
    expect(first[1]).not.toHaveProperty('startedAt')
    const second = stampSteps(first, [{ ...a, status: 'completed' }, { ...b, status: 'in_progress' }, c], 25_000, 0)
    expect(second[0]).toMatchObject({ startedAt: 10_000, doneAt: 25_000 })
    expect(second[1]).toMatchObject({ startedAt: 25_000 })
    const third = stampSteps(second, [{ ...a, status: 'completed' }, { ...b, status: 'completed' }, { ...c, status: 'completed' }], 40_000, 0)
    expect(third[1]).toMatchObject({ startedAt: 25_000, doneAt: 40_000 })
    expect(third[2]).toMatchObject({ startedAt: 25_000, doneAt: 40_000 })
    expect(stepTime(third[0]!, 99_000)).toBe('15s')
    expect(stepTime(second[1]!, 31_000)).toBe('6s')
    expect(stepTime(c, 31_000)).toBe('')
    const moved = stampSteps(second, [{ id: 'x', text: 'A', status: 'completed' }], 50_000, 0)
    expect(moved[0]).toMatchObject({ startedAt: 10_000, doneAt: 25_000 })
    // Only the running row is tinted, in the band's color; done and pending rows are not.
    expect(stepTint('in_progress', '#f472b6', false)).toMatch(/^#[0-9a-f]{6}$/)
    expect(stepTint('in_progress', '#f472b6', true)).not.toBe(stepTint('in_progress', '#f472b6', false))
    expect(stepTint('completed', '#f472b6', false)).toBeUndefined()
    expect(stepTint('pending', '#f472b6', true)).toBeUndefined()
  })

  test('step clocks leave the waits between turns out, like the task clock', () => {
    const a = { id: 'a', text: 'A', status: 'in_progress' as const }
    const b = { id: 'b', text: 'B', status: 'pending' as const }
    const c = { id: 'c', text: 'C', status: 'pending' as const }
    const task = (more: Partial<FocusTask>): FocusTask => ({ title: 'x', startedAt: 0, doneAt: null, steps: [], waitingAt: null, pausedMs: 0, ...more })
    expect(pausedAt(task({ pausedMs: 4_000 }), 30_000)).toBe(4_000)
    expect(pausedAt(task({ pausedMs: 4_000, waitingAt: 20_000 }), 30_000)).toBe(14_000)
    // The step starts at 10s; the turn ends at 20s and waits ten minutes.
    const started = stampSteps([], [a, b, c], 10_000, 0, 0)
    expect(started[0]).toMatchObject({ startedAt: 10_000, pausedAtStart: 0 })
    // Shown while paused, it stays at what it had worked when the turn
    // ended, whatever the clock reads.
    const waiting = task({ waitingAt: 20_000 })
    expect(stepTime(started[0]!, 20_000, pausedAt(waiting, 20_000))).toBe('10s')
    expect(stepTime(started[0]!, 400_000, pausedAt(waiting, 400_000))).toBe('10s')
    // The next prompt continues at 620s: the ten minutes are paused time.
    const going = task({ pausedMs: 600_000 })
    expect(stepTime(started[0]!, 630_000, pausedAt(going, 630_000))).toBe('20s')
    // It completes at 650s, 40s of work in all, and the next one starts.
    const second = stampSteps(started, [{ ...a, status: 'completed' }, { ...b, status: 'in_progress' }, c], 650_000, 0, pausedAt(going, 650_000))
    expect(second[0]).toMatchObject({ startedAt: 10_000, doneAt: 650_000, pausedAtStart: 0, pausedAtDone: 600_000 })
    expect(stepTime(second[0]!, 999_000, 900_000)).toBe('40s')
    // A step started after a wait does not pay for it, only for the later ones.
    expect(second[1]).toMatchObject({ startedAt: 650_000, pausedAtStart: 600_000 })
    expect(stepTime(second[1]!, 655_000, 600_000)).toBe('5s')
    // Another five minutes of waiting, then both are done at 970s: the one
    // that ran and the one relayed from the finish before it show 20s each.
    const third = stampSteps(second, [a, b, c].map(s => ({ ...s, status: 'completed' as const })), 970_000, 0, 900_000)
    expect(third[1]).toMatchObject({ startedAt: 650_000, doneAt: 970_000, pausedAtStart: 600_000, pausedAtDone: 900_000 })
    expect(third[2]).toMatchObject({ startedAt: 650_000, doneAt: 970_000, pausedAtStart: 600_000, pausedAtDone: 900_000 })
    expect(third.map(s => stepTime(s, 999_000, 900_000))).toEqual(['40s', '20s', '20s'])
    // Stamps kept from before the paused ones were carried: the step reads by
    // its wall clock, and from its next stamp on only later waits are left out.
    const old = { id: 'o', text: 'O', status: 'in_progress' as const, startedAt: 610_000 }
    expect(stepTime(old, 620_000, 600_000)).toBe('10s')
    const oldDone = stampSteps([old], [{ id: 'o', text: 'O', status: 'completed' }], 630_000, 0, 600_000)
    expect(oldDone.map(s => stepTime(s, 999_000, 900_000))).toEqual(['20s'])
    const relayed = stampSteps([{ ...old, status: 'completed', doneAt: 620_000 }], [{ id: 'o', text: 'O', status: 'completed' }, { id: 'n', text: 'N', status: 'completed' }], 635_000, 0, 600_000)
    expect(relayed.map(s => stepTime(s, 999_000, 900_000))).toEqual(['10s', '15s'])
    // A step put back to pending loses its stamps, the paused ones too.
    expect(stampSteps(third, [{ ...c, status: 'pending' }], 980_000, 0, 900_000)[0]).toEqual({ id: 'c', text: 'C', status: 'pending' })
  })

  test('a plan approved in plan mode is read by its structure, and only when it is this conversation\'s own', () => {
    const plan = ['# Ship the dashboard', '', 'prose', '```', '1. not a step', '```', '## Work', '1. Scaffold the page', '2. [x] Wire the data', '- [ ] Draw the charts', '   - a nested note', '* Test it', ''].join('\n')
    const parsed = parsePlanSteps(plan)
    expect(parsed.title).toBe('Ship the dashboard')
    expect(parsed.steps.map(st => [st.text, st.status])).toEqual([
      ['Scaffold the page', 'pending'],
      ['Wire the data', 'completed'],
      ['Draw the charts', 'pending'],
      ['Test it', 'pending'],
    ])
    expect(parsePlanSteps('# T\n## First\nprose\n## Second').steps.map(st => st.text)).toEqual(['First', 'Second'])
    expect(parsePlanSteps('# T\n- only one')).toEqual({ title: 'T', steps: [] })
    const ok = { result: { plan: '# P\n1. a\n2. b', isAgent: false } }
    expect(isApprovedPlan({}, ok)).toBe('# P\n1. a\n2. b')
    expect(isApprovedPlan({ agentId: 'sub' }, ok)).toBe(null)
    expect(isApprovedPlan({}, { ...ok, deny: 'no' })).toBe(null)
    expect(isApprovedPlan({}, { ...ok, isError: true })).toBe(null)
    expect(isApprovedPlan({}, { result: { plan: null } })).toBe(null)
    expect(isApprovedPlan({}, { result: { plan: '  ' } })).toBe(null)
    expect(isApprovedPlan({}, { result: { plan: 'x', isAgent: true } })).toBe(null)
    expect(isApprovedPlan({}, { result: { plan: 'x', awaitingLeaderApproval: true } })).toBe(null)
  })

  test('the now line names the tool and what it is on; the task clock leaves paused time out', () => {
    expect(actionOf('Bash', { command: 'npm test', description: 'Run the tests' }, 1)).toEqual({ tool: 'Bash', target: 'Run the tests', startedAt: 1 })
    expect(actionOf('Bash', { command: 'npm test\necho done' }, 1).target).toBe('npm test')
    expect(actionOf('Read', { file_path: '/a/b/app.ts' }, 1).target).toBe('app.ts')
    expect(actionOf('Grep', { pattern: 'TODO' }, 1).target).toBe('TODO')
    expect(actionOf('Agent', { description: 'Audit auth' }, 1).target).toBe('Audit auth')
    expect(actionOf('mcp__github__create_issue', {}, 1)).toEqual({ tool: 'github:create_issue', target: '', startedAt: 1 })
    expect(actionOf('Bash', { description: 'x'.repeat(80) }, 1).target).toHaveLength(60)
    const t: FocusTask = { title: 'x', startedAt: 10_000, doneAt: null, steps: [], waitingAt: null, pausedMs: 4_000 }
    expect(taskElapsed(t, 30_000)).toBe(16_000)
    expect(taskElapsed({ ...t, waitingAt: 20_000 }, 30_000)).toBe(6_000)
    expect(taskElapsed({ ...t, doneAt: 25_000 }, 30_000)).toBe(11_000)
  })
})

describe('focus progress', () => {
  test('the tool and the line beside each prompt: short, and the description says to post the plan once and then step numbers alongside real calls', async () => {
    expect(FOCUS_MARKER).toContain(FOCUS_TOOL)
    expect(FOCUS_MARKER.length).toBeLessThan(200)
    expect(FOCUS_TOOL_DESCRIPTION.length).toBeLessThan(1200)
    expect(FOCUS_TOOL_DESCRIPTION).toContain('more than two tool calls')
    expect(FOCUS_TOOL_DESCRIPTION).toContain('same message')
    expect(FOCUS_TOOL_DESCRIPTION).toContain('done: true')
    expect(FOCUS_TOOL_DESCRIPTION).toContain('never from a subagent')
    // Background work is two steps, so the step numbers can go on while it runs.
    expect(FOCUS_TOOL_DESCRIPTION).toContain('separate launch and result-check steps')
  })

  test('a post is checked: steps trimmed and bounded, a step number from 1, done; nothing to apply is null', async () => {
    expect(progressPost({ steps: ['  Read the code ', '', 'Fix it', { text: 'Test it' }, 7], current: 1 })).toEqual({ title: null, steps: ['Read the code', 'Fix it', 'Test it'], current: 1, done: false })
    expect(progressPost({ current: 3 })).toEqual({ title: null, steps: null, current: 3, done: false })
    expect(progressPost({ done: true, title: ' Ship ' })).toEqual({ title: 'Ship', steps: null, current: null, done: true })
    expect(progressPost({ steps: Array.from({ length: 30 }, (_, i) => `s${i}`) })?.steps).toHaveLength(MAX_STEPS)
    expect(progressPost({ steps: ['x'.repeat(200)] })?.steps?.[0]).toHaveLength(80)
    for (const empty of [{}, { current: 0 }, { current: 1.5 }, { steps: [] }, { done: false }, null, 'steps']) expect(progressPost(empty)).toBeNull()
  })

  test('the plan, then step numbers: done before the current one, it running, the rest pending; done finishes all', async () => {
    const plan = progressPost({ steps: ['Read', 'Fix', 'Test'], current: 1 })!
    const first = stepsAfterPost([], plan)!
    expect(first.map(s => s.status)).toEqual(['in_progress', 'pending', 'pending'])
    expect(progressReply(first)).toBe('Band: step 1 of 3.')
    const second = stepsAfterPost(first, progressPost({ current: 2 })!)!
    expect(second.map(s => [s.text, s.status])).toEqual([['Read', 'completed'], ['Fix', 'in_progress'], ['Test', 'pending']])
    expect(second.map(s => s.id)).toEqual(first.map(s => s.id))
    const all = stepsAfterPost(second, progressPost({ done: true })!)!
    expect(all.every(s => s.status === 'completed')).toBe(true)
    expect(progressReply(all)).toBe('Band: 3 of 3 steps done.')
    // A number past the end is every step done; a number alone needs a plan on the band.
    expect(stepsAfterPost(first, progressPost({ current: 9 })!)!.every(s => s.status === 'completed')).toBe(true)
    expect(stepsAfterPost([], progressPost({ current: 2 })!)).toBeNull()
    // A plan with no number: a fresh one starts at its first step, a revised
    // one keeps the states by text, and repeated texts get their own ids.
    expect(stepsAfterPost([], progressPost({ steps: ['A', 'B'] })!)!.map(s => s.status)).toEqual(['in_progress', 'pending'])
    const revised = stepsAfterPost(second, progressPost({ steps: ['Read', 'Fix', 'Lint', 'Test'] })!)!
    expect(revised.map(s => s.status)).toEqual(['completed', 'in_progress', 'pending', 'pending'])
    expect(new Set(stepsAfterPost([], progressPost({ steps: ['A', 'A'] })!)!.map(s => s.id)).size).toBe(2)
    // A plan from another source is advanced by number too.
    const fromPlan = [{ id: 'plan-0', text: 'One', status: 'pending' as const }, { id: 'plan-1', text: 'Two', status: 'pending' as const }]
    expect(stepsAfterPost(fromPlan, progressPost({ current: 2 })!)!.map(s => s.status)).toEqual(['completed', 'in_progress'])
  })

  test('a turn that answers on the last step of a focus_progress plan finishes it; earlier, or another source, it does not', async () => {
    const t = (source: FocusTask['source'], ...statuses: StepStatus[]): FocusTask => ({ ...taskOf(...statuses), source })
    expect(endsOnLastStep(t('progress', 'completed', 'completed', 'in_progress'))).toBe(true)
    expect(endsOnLastStep(t('progress', 'completed', 'in_progress', 'pending'))).toBe(false)
    expect(endsOnLastStep(t('progress', 'pending', 'completed', 'in_progress'))).toBe(false)
    expect(endsOnLastStep(t('todo', 'completed', 'in_progress'))).toBe(false)
    expect(endsOnLastStep(t('progress'))).toBe(false)
    expect(FOCUS_TOOL_DESCRIPTION).toContain('send nothing to close it')
  })

  test('the band\'s own tool owns a task once it posts; the other sources give way to it', async () => {
    expect(canPost('todo', undefined)).toBe(true)
    expect(canPost('plan', 'todo')).toBe(true)
    expect(canPost('progress', 'plan')).toBe(true)
    expect(canPost('todo', 'progress')).toBe(false)
    expect(canPost('tasks', 'progress')).toBe(false)
    expect(canPost('progress', 'progress')).toBe(true)
  })

  test('a call\'s detail and output: the command or the target, the first lines it printed, the rest counted', async () => {
    expect(detailOf('Bash', { command: 'npm test\nnpm run lint\necho a\necho b', description: 'Run the tests' })).toBe('npm test\nnpm run lint\necho a')
    expect(detailOf('Edit', { file_path: '/p/hooks/a.ts', old_string: 'x', new_string: 'y' })).toBe('/p/hooks/a.ts')
    expect(detailOf('Grep', { pattern: 'TODO', path: 'src' })).toBe('TODO  src')
    expect(outputOf({ stdout: 'ok\n', stderr: 'warn', interrupted: false })).toEqual({ lines: ['ok', 'warn'], more: 0 })
    expect(outputOf({ type: 'text', file: { filePath: '/a', content: 'one\ntwo', numLines: 2, startLine: 1, totalLines: 2 } })).toEqual({ lines: ['one', 'two'], more: 0 })
    expect(outputOf({ type: 'image', file: { base64: 'x'.repeat(5000) } })).toEqual({ lines: ['[image]'], more: 0 })
    expect(outputOf('')).toEqual({ lines: [], more: 0 })
    const long = outputOf(Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'))
    expect(long.lines).toHaveLength(12)
    expect(long.more).toBe(18)
    // Any other record in brief: its long strings cut.
    expect(outputOf({ content: 'y'.repeat(500) }).lines.join('\n')).not.toContain('y'.repeat(200))
  })

  test('the feed keeps the last four calls, oldest first, and stamps one done by its id', async () => {
    const call = (id: number) => ({ id, tool: 'Bash', target: `c${id}`, startedAt: id })
    let feed = withCall([], call(1))
    for (const id of [2, 3, 4, 5]) feed = withCall(feed, call(id))
    expect(feed.map(a => a.id)).toEqual([2, 3, 4, 5])
    feed = withCallDone(feed, 4, 40)
    expect(feed.find(a => a.id === 4)?.doneAt).toBe(40)
    expect(feed.find(a => a.id === 5)?.doneAt).toBeUndefined()
    expect(withCallDone(feed, 9, 1)).toEqual(feed)
    // A failed call is marked, and what it printed is kept for its row.
    const failed = withCallDone(feed, 5, 50, { failed: true, output: { lines: ['boom'], more: 3 } }).find(a => a.id === 5)
    expect(failed).toMatchObject({ doneAt: 50, failed: true, output: ['boom'], moreLines: 3 })
    // A slow call under way is not pushed out by quick ones that came after
    // it: the oldest done one goes first, and the view shows running ones first.
    let slow = [call(1)]
    for (const id of [2, 3, 4, 5, 6]) slow = withCallDone(withCall(slow, call(id)), id, id * 10)
    expect(slow.map(a => a.id)).toEqual([1, 4, 5, 6])
    expect(feedInView(slow, 2).map(a => a.id)).toEqual([1, 6])
    expect(feedInView(slow, 4).map(a => a.id)).toEqual([1, 4, 5, 6])
    expect(feedInView([call(7), call(8), call(9)], 2).map(a => a.id)).toEqual([8, 9])
  })
})

// The least an engine beneath needs for a prompt to go through with Focus
// kept on: the first prompt of a session brings the kept settings back.
const focusKeptOn = (on: On) => {
  mock.store(on, { focusOn: true })
  on('ui.render', ($, e) => $.ui.resolve(e).Text({ children: 'engine' }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.exists', () => ({ value: false }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.cwd', () => ({ value: '/home/me/p' }))
  on('prompt.submit', (_, e) => ({ text: e.text, context: e.context }))
  on('turn.complete', (_, e) => ({ text: (e as { text?: string }).text ?? '' }))
}

describe('the band across turns', () => {
  const SEVEN = ['Read the code', 'Fix the clock', 'Fix the window', 'Add the tests', 'Write the notes', 'Run the suite', 'Report']
  const STATE = (title: string) =>
    `Focus band under way: "${title}", step 5 of 7 running (Write the notes); send current as steps start, or done: true if the work is already finished, or new steps and a title if this prompt is a new task.`

  test('the state line: one line, only for a task under way that has steps', () => {
    const steps = SEVEN.map((text, i) => ({ id: `s${i}`, text, status: (i < 4 ? 'completed' : i === 4 ? 'in_progress' : 'pending') as StepStatus }))
    const t: FocusTask = { title: 'Ship the "report"\nnow', startedAt: 0, doneAt: null, steps, waitingAt: 9, pausedMs: 0 }
    const line = bandStateLine(t)
    expect(line).toBe(STATE("Ship the 'report' now"))
    // Waiting or not, it reads the same; with no step running it names the next one.
    expect(bandStateLine({ ...t, waitingAt: null })).toBe(line)
    expect(bandStateLine({ ...t, steps: steps.map(s => (s.status === 'in_progress' ? { ...s, status: 'pending' as const } : s)) })).toContain('step 5 of 7 next (Write the notes)')
    // A list done out of order (a todo list, an approved plan with a box
    // checked) gets no line: a number sent as current would undo a done step.
    const outOfOrder = (...statuses: StepStatus[]) => bandStateLine({ ...t, steps: statuses.map((status, i) => ({ id: `o${i}`, text: `o${i}`, status })) })
    expect(outOfOrder('pending', 'completed', 'pending')).toBeNull()
    expect(outOfOrder('completed', 'pending', 'in_progress', 'pending')).toBeNull()
    expect(outOfOrder('completed', 'in_progress', 'pending', 'completed')).toBeNull()
    expect(outOfOrder('completed', 'completed')).toContain('all 2 steps done')
    // No task, a finished one, or one with no steps: no line.
    expect(bandStateLine(null)).toBeNull()
    expect(bandStateLine({ ...t, doneAt: 10 })).toBeNull()
    expect(bandStateLine({ ...t, steps: [] })).toBeNull()
    // Long texts are cut: the line stays one short line.
    const long = bandStateLine({ ...t, title: 'x'.repeat(200), steps: [{ id: 'a', text: `${'y'.repeat(150)}\nz`, status: 'in_progress' }] })!
    expect(long).not.toContain('\n')
    expect(long.length).toBeLessThan(340)
  })

  test('a prompt typed while a task with steps waits carries its state; with no task, only the line about focus_progress', async ($, on) => {
    focusKeptOn(on)
    mock.clock(on)
    const submit = async (text: string) => (await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })).context ?? []
    const progress = (input: Record<string, unknown>) => $.tool.call({ tool: FOCUS_TOOL, ...input } as never)
    // No task: the marker alone. The task this prompt opens has no steps yet.
    expect(await submit('Fix the three band issues')).toEqual([FOCUS_MARKER])
    await progress({ steps: SEVEN, current: 5 })
    // The turn ends with steps pending: the task waits.
    await $.turn.complete({ answer: '', reason: 'answer', text: 'so far' } as never)
    expect(await submit('continue')).toEqual([FOCUS_MARKER, STATE('Fix the three band issues')])
    // A slash command carries nothing; a task that finished leaves no state to say.
    expect(await submit('/clear')).toEqual([])
    await progress({ done: true })
    await $.turn.complete({ answer: '', reason: 'answer', text: 'done' } as never)
    expect(await submit('Another thing')).toEqual([FOCUS_MARKER])
  })

  test('on the band: a step that spans turns shows its work, not the wait, and a step hidden above is said above', async ($, on) => {
    focusKeptOn(on)
    const clock = mock.clock(on)
    const submit = (text: string) => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
    const progress = (input: Record<string, unknown>) => $.tool.call({ tool: FOCUS_TOOL, ...input } as never)
    await submit('Fix the three band issues')
    const band = await $.ui.mount({
      plugin: 'cc-focusdeck',
      surface: 'terminal',
      component: 'AbovePrompt' as const,
      props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 80, scroll: { offset: 0, bodyRows: 20 }, view: {} },
    })
    await clock.advance(2_000)
    await progress({ steps: SEVEN, current: 5 })
    // Steps 2 to 7 are in view: the one out of it is above, and nothing is below.
    // The row a text is drawn on, counting the band's texts from the top.
    const rowOf = async (text: RegExp) => (await band.findAll({ type: 'Text' })).findIndex(el => text.test(el.text))
    expect(await band.find({ text: /^↑\s+1 earlier · 4 done$/ })).toBeDefined()
    expect(await rowOf(/1 earlier/)).toBeGreaterThan(-1)
    expect(await rowOf(/1 earlier/)).toBeLessThan(await rowOf(/Fix the clock/))
    expect(await band.find({ text: /more/ })).toBeUndefined()
    expect(await band.find({ text: /Read the code/ })).toBeUndefined()
    expect(await band.find({ text: /Report/ })).toBeDefined()
    // Five seconds of work, the turn ends, ten minutes pass, the next prompt
    // continues and works three seconds more: the step shows eight seconds,
    // and the task, two seconds older, ten.
    await clock.advance(5_000)
    await $.turn.complete({ answer: '', reason: 'answer', text: 'so far' } as never)
    expect(await band.find({ text: /^Paused$/ })).toBeDefined()
    expect(await band.find({ text: /^5s$/ })).toBeDefined()
    await clock.advance(600_000)
    await submit('continue')
    await clock.advance(3_000)
    expect(await band.find({ text: /^Working$/ })).toBeDefined()
    expect(await band.find({ text: /^8s$/ })).toBeDefined()
    expect(await band.find({ text: /^10s$/ })).toBeDefined()
    expect(await band.find({ text: /\dm \d+s/ })).toBeUndefined()
    // Done after the wait: its row keeps the eight seconds.
    await progress({ current: 6 })
    await clock.advance(60_000)
    expect(await band.find({ text: /^8s$/ })).toBeDefined()
    expect(await band.find({ text: /^1m 0s$/ })).toBeDefined()
    // A longer plan on its second step: the hidden ones are below, said under the last row.
    await progress({ steps: [...SEVEN, 'Tag it', 'Announce it'], current: 2 })
    expect(await band.find({ text: /earlier/ })).toBeUndefined()
    expect(await band.find({ text: /\+3 more · 1 done$/ })).toBeDefined()
    expect(await rowOf(/\+3 more/)).toBeGreaterThan(await rowOf(/Run the suite/))
  })
})
