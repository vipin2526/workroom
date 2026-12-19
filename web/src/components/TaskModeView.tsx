import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type {
  Member,
  PresenceEntry,
  PrincipalType,
  RoomActions,
  RoomState,
  Task,
  TaskStatus,
  TaskStep,
  TaskStepInput,
  TaskStepStatus,
} from '../lib/types';
import { displayNameMap, parsePaths, presenceMeta, taskMeta, timeAgo } from '../lib/format';
import { Avatar } from './Avatar';
import {
  AlertTriangleIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  PanelsIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
  UsersIcon,
  XIcon,
} from './Icons';

interface TaskModeViewProps {
  state: RoomState;
  actions: RoomActions;
  onOpenMemberProfile: (type: PrincipalType, id: string) => void;
  onOpenPanel: (
    tab: 'people' | 'tasks' | 'repos' | 'mission' | 'activity',
    intent?: 'new-task' | 'new-agent',
  ) => void;
  newTaskNonce?: number;
}

type StatusFilter = 'all' | 'active' | 'done';
type LayoutMode = 'list' | 'cards';

const STATUS_OPTIONS: TaskStatus[] = ['todo', 'doing', 'review', 'done'];
const LAYOUT_STORAGE_KEY = 'rf_task_layout_v2';

function nextStepStatus(current: TaskStepStatus): TaskStepStatus {
  if (current === 'pending') return 'in_progress';
  if (current === 'in_progress') return 'done';
  if (current === 'done') return 'pending';
  if (current === 'failed') return 'in_progress';
  return 'pending';
}

function splitPrincipal(value: string): { type: PrincipalType | null; id: string | null } {
  if (!value) return { type: null, id: null };
  const [type, ...rest] = value.split(':');
  const id = rest.join(':');
  if ((type !== 'user' && type !== 'agent') || !id) return { type: null, id: null };
  return { type, id };
}

function toStepInputs(steps: TaskStep[]): TaskStepInput[] {
  return steps.map((step) => ({
    id: step.id,
    title: step.title,
    status: step.status,
    ...(step.detail ? { detail: step.detail } : {}),
  }));
}

function sortAgentTasks(list: Task[]): Task[] {
  const rank: Record<TaskStatus, number> = { doing: 0, review: 1, todo: 2, done: 3 };
  return [...list].sort(
    (a, b) => rank[a.status] - rank[b.status] || b.updatedAt.localeCompare(a.updatedAt),
  );
}

function activeStepSummary(tasks: Task[], fallback: string): string {
  const runningTask = tasks.find((t) => t.status === 'doing') ?? tasks.find((t) => t.status === 'review');
  if (!runningTask) return fallback;
  const activeStep = runningTask.steps.find((s) => s.status === 'in_progress');
  if (activeStep) return activeStep.title;
  return runningTask.title;
}

interface AntigravityTaskBlockProps {
  task: Task;
  state: RoomState;
  actions: RoomActions;
  hasCollision: boolean;
  showAssignee?: boolean;
  onOpenMemberProfile: (type: PrincipalType, id: string) => void;
}

function AntigravityTaskBlock({
  task,
  state,
  actions,
  hasCollision,
  showAssignee = false,
  onOpenMemberProfile,
}: AntigravityTaskBlockProps) {
  const me = state.me;
  const isAdmin = me.role === 'admin';
  const isViewer = me.role === 'viewer';
  const canManage = isAdmin || (task.createdByType === me.type && task.createdById === me.id);
  const isAssignee = task.assigneeType === me.type && task.assigneeId === me.id;
  const canEdit = !isViewer && (canManage || isAssignee);
  const canClaim = !task.assigneeId && !isViewer;

  const [addingStep, setAddingStep] = useState(false);
  const [draftStep, setDraftStep] = useState('');
  const [editingTask, setEditingTask] = useState(false);
  const [editTitle, setEditTitle] = useState(task.title);
  const [editDesc, setEditDesc] = useState(task.description);
  const [editPaths, setEditPaths] = useState(task.paths);
  const [editBranch, setEditBranch] = useState(task.branch);
  const [editAssignee, setEditAssignee] = useState(
    task.assigneeType && task.assigneeId ? `${task.assigneeType}:${task.assigneeId}` : '',
  );
  const [editingStepIdx, setEditingStepIdx] = useState<number | null>(null);
  const [editStepTitle, setEditStepTitle] = useState('');
  const [editStepDetail, setEditStepDetail] = useState('');
  const [busy, setBusy] = useState(false);

  const steps = task.steps ?? [];
  const doneCount = steps.filter((s) => s.status === 'done').length;
  const pct =
    steps.length > 0 ? Math.round((doneCount / steps.length) * 100) : task.status === 'done' ? 100 : 0;
  const meta = taskMeta[task.status];
  const paths = parsePaths(task.paths);
  const pathSummary =
    paths.length === 0
      ? ''
      : paths.length === 1 && paths[0].length <= 32
        ? paths[0]
        : `${paths.length} file${paths.length === 1 ? '' : 's'}`;

  useEffect(() => {
    if (!editingTask) {
      setEditTitle(task.title);
      setEditDesc(task.description);
      setEditPaths(task.paths);
      setEditBranch(task.branch);
      setEditAssignee(
        task.assigneeType && task.assigneeId ? `${task.assigneeType}:${task.assigneeId}` : '',
      );
    }
  }, [task, editingTask]);

  async function cycleStep(index: number) {
    if (!canEdit) return;
    const next = toStepInputs(steps);
    const target = next[index];
    if (!target) return;
    const nextState = nextStepStatus(target.status ?? 'pending');
    if (nextState === 'in_progress') {
      next.forEach((item, idx) => {
        if (idx !== index && item.status === 'in_progress') {
          item.status = idx < index ? 'done' : 'pending';
        }
      });
    }
    target.status = nextState;
    const allDone =
      next.length > 0 && next.every((item) => item.status === 'done' || item.status === 'skipped');
    const anyActive = next.some((item) => item.status === 'in_progress');
    const autoStatus =
      allDone && task.status === 'doing'
        ? 'done'
        : anyActive && task.status === 'todo'
          ? 'doing'
          : undefined;
    await actions.setTaskSteps(task.id, next, autoStatus);
  }

  async function setStepStatus(index: number, status: TaskStepStatus) {
    if (!canEdit) return;
    const next = toStepInputs(steps);
    if (!next[index]) return;
    if (status === 'in_progress') {
      next.forEach((item, idx) => {
        if (idx !== index && item.status === 'in_progress') {
          item.status = idx < index ? 'done' : 'pending';
        }
      });
    }
    next[index].status = status;
    if (status === 'done') {
      const nextPending = next.find((item, idx) => idx > index && item.status === 'pending');
      if (nextPending && !next.some((item) => item.status === 'in_progress')) {
        nextPending.status = 'in_progress';
      }
    }
    const allDone =
      next.length > 0 && next.every((item) => item.status === 'done' || item.status === 'skipped');
    const anyActive = next.some((item) => item.status === 'in_progress');
    const autoStatus = allDone ? 'done' : anyActive && task.status === 'todo' ? 'doing' : undefined;
    await actions.setTaskSteps(task.id, next, autoStatus);
  }

  async function moveStep(index: number, delta: -1 | 1) {
    if (!canEdit) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= steps.length) return;
    const next = toStepInputs(steps);
    const [item] = next.splice(index, 1);
    next.splice(targetIdx, 0, item);
    await actions.setTaskSteps(task.id, next);
  }

  async function saveStepEdit(index: number) {
    if (!canEdit) return;
    const trimmed = editStepTitle.trim();
    if (!trimmed) {
      setEditingStepIdx(null);
      return;
    }
    const next = toStepInputs(steps);
    if (!next[index]) return;
    next[index] = {
      ...next[index],
      title: trimmed,
      ...(editStepDetail.trim() ? { detail: editStepDetail.trim() } : { detail: undefined }),
    };
    setEditingStepIdx(null);
    await actions.setTaskSteps(task.id, next);
  }

  async function removeStep(index: number) {
    if (!canEdit) return;
    const next = toStepInputs(steps).filter((_, idx) => idx !== index);
    await actions.setTaskSteps(task.id, next);
  }

  async function submitNewStep(event: FormEvent) {
    event.preventDefault();
    const lines = draftStep
      .split('\n')
      .map((l) => l.replace(/^\s*(?:\d+[.)]\s*|[-*]\s*)/, '').trim())
      .filter(Boolean);
    if (lines.length === 0 || !canEdit || busy) return;
    setBusy(true);
    try {
      const next = [
        ...toStepInputs(steps),
        ...lines.map((title) => ({ title, status: 'pending' as TaskStepStatus })),
      ].slice(0, 40);
      await actions.setTaskSteps(task.id, next);
      setDraftStep('');
      setAddingStep(false);
    } finally {
      setBusy(false);
    }
  }

  async function saveTaskEdit(event: FormEvent) {
    event.preventDefault();
    if (!canManage || !editTitle.trim() || busy) return;
    setBusy(true);
    const principal = splitPrincipal(editAssignee);
    try {
      await actions.updateTask(task.id, {
        title: editTitle.trim(),
        description: editDesc.trim(),
        paths: editPaths.trim(),
        branch: editBranch.trim(),
        assigneeType: principal.type,
        assigneeId: principal.id,
      });
      setEditingTask(false);
    } catch (err) {
      actions.notify(err instanceof Error ? err.message : 'Could not update task');
    } finally {
      setBusy(false);
    }
  }

  async function patchTask(patch: Parameters<RoomActions['updateTask']>[1]) {
    try {
      await actions.updateTask(task.id, patch);
    } catch (err) {
      actions.notify(err instanceof Error ? err.message : 'Could not update task');
    }
  }

  async function removeTask() {
    const ok = await actions.confirm({
      title: 'Delete task?',
      message: `Delete task “${task.title}”? This action cannot be undone.`,
      confirmText: 'Delete Task',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await actions.deleteTask(task.id);
    } catch (err) {
      actions.notify(err instanceof Error ? err.message : 'Could not delete task');
    }
  }

  const hasMetaLine = Boolean(
    task.description || pathSummary || task.branch || task.repoName || showAssignee || task.createdByName,
  );

  return (
    <article
      className={`ag-task ${task.status === 'doing' ? 'is-running' : ''} ${
        task.status === 'done' ? 'is-done' : ''
      }`}
    >
      {editingTask ? (
        <form className="ag-task-edit-form" onSubmit={saveTaskEdit}>
          <input
            className="ag-edit-input"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            placeholder="Task title"
            required
          />
          <textarea
            className="ag-edit-textarea"
            rows={2}
            value={editDesc}
            onChange={(e) => setEditDesc(e.target.value)}
            placeholder="Notes or acceptance criteria…"
          />
          <div className="ag-edit-row">
            <select
              className="ag-edit-input"
              value={editAssignee}
              onChange={(e) => setEditAssignee(e.target.value)}
            >
              <option value="">Unassigned</option>
              {state.members.map((member) => (
                <option key={`${member.type}:${member.id}`} value={`${member.type}:${member.id}`}>
                  {member.name}
                  {member.type === 'agent' ? ' (agent)' : ''}
                </option>
              ))}
            </select>
            <input
              className="ag-edit-input"
              value={editBranch}
              onChange={(e) => setEditBranch(e.target.value)}
              placeholder="Branch"
            />
            <input
              className="ag-edit-input"
              value={editPaths}
              onChange={(e) => setEditPaths(e.target.value)}
              placeholder="Paths (comma-separated)"
            />
          </div>
          <div className="ag-edit-actions">
            <button
              type="button"
              className="btn btn-ghost btn-tiny"
              onClick={() => setEditingTask(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-tiny"
              disabled={busy || !editTitle.trim()}
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="ag-task-top">
            <div className="ag-task-title-wrap">
              {task.status === 'doing' ? (
                <span className="ag-task-spinner" role="status" aria-label="Task in progress" />
              ) : null}
              <h4
                className={`ag-task-title ${canManage && !isViewer ? 'editable' : ''}`}
                title={canManage && !isViewer ? 'Double-click to edit task' : undefined}
                onDoubleClick={() => {
                  if (canManage && !isViewer) setEditingTask(true);
                }}
              >
                {task.title}
              </h4>
              {steps.length > 0 ? (
                <span className="ag-task-ratio">
                  {doneCount}/{steps.length}
                </span>
              ) : null}
            </div>

            <div className="ag-task-right">
              {canManage && !isViewer ? (
                <div className="ag-task-hover-btns">
                  <button
                    type="button"
                    className="ag-icon-subtle"
                    title="Edit task or reassign"
                    aria-label={`Edit task ${task.title}`}
                    onClick={() => setEditingTask(true)}
                  >
                    <PencilIcon size={12} />
                  </button>
                  <button
                    type="button"
                    className="ag-icon-subtle danger"
                    title="Delete task"
                    aria-label={`Delete task ${task.title}`}
                    onClick={() => void removeTask()}
                  >
                    <TrashIcon size={12} />
                  </button>
                </div>
              ) : null}

              {canEdit ? (
                <select
                  className={`ag-status-pill tone-${meta.tone}`}
                  aria-label={`Status for ${task.title}`}
                  value={task.status}
                  onChange={(event) => void patchTask({ status: event.target.value as TaskStatus })}
                >
                  {STATUS_OPTIONS.map((value) => (
                    <option key={value} value={value}>
                      {taskMeta[value].label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className={`ag-status-pill static tone-${meta.tone}`}>{meta.label}</span>
              )}
            </div>
          </div>

          {steps.length > 0 ? (
            <div
              className={`ag-progress-line ${task.status === 'doing' ? 'is-running' : ''}`}
              aria-hidden="true"
            >
              <i style={{ width: `${pct}%` }} />
            </div>
          ) : null}

          {hasMetaLine ? (
            <div className="ag-task-sub">
              {task.description ? (
                <p className="ag-desc" title={task.description}>
                  {task.description}
                </p>
              ) : null}
              <div className="ag-task-tags">
                {showAssignee ? (
                  task.assigneeType && task.assigneeId ? (
                    <button
                      type="button"
                      className="ag-inline-link"
                      onClick={() => onOpenMemberProfile(task.assigneeType!, task.assigneeId!)}
                    >
                      @{task.assigneeName}
                    </button>
                  ) : (
                    <span className="ag-chip-mini">Unassigned</span>
                  )
                ) : null}
                {task.createdByName ? (
                  <span className="ag-chip-mini" title={`Assigned by ${task.createdByName}`}>
                    by {task.createdByName}
                  </span>
                ) : null}
                {task.repoName ? (
                  <span className="ag-chip-mini">
                    {task.repoName}
                    {task.branch ? `/${task.branch}` : ''}
                  </span>
                ) : task.branch ? (
                  <span className="ag-chip-mini">{task.branch}</span>
                ) : null}
                {pathSummary ? (
                  <span className="ag-chip-mini" title={paths.join(', ')}>
                    {pathSummary}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      )}

      {hasCollision ? (
        <div className="ag-collision">
          <AlertTriangleIcon size={12} />
          <span>File path overlap with another in-progress task</span>
        </div>
      ) : null}

      {steps.length > 0 ? (
        <ol className="ag-steps">
          {steps.map((step, index) => {
            const isLast = index === steps.length - 1;
            const isEditingThis = editingStepIdx === index;
            return (
              <li key={step.id} className={`ag-step is-${step.status} ${isLast ? 'is-last' : ''}`}>
                <div className="ag-step-rail">
                  <button
                    type="button"
                    className={`ag-step-dot is-${step.status}`}
                    disabled={!canEdit}
                    title={canEdit ? 'Click to cycle status (pending → running → done)' : step.status}
                    aria-label={`${step.title} (${step.status})`}
                    onClick={() => void cycleStep(index)}
                  >
                    {step.status === 'done' ? (
                      <CheckIcon size={10} />
                    ) : step.status === 'in_progress' ? (
                      <span className="ag-spinner" aria-hidden="true" />
                    ) : step.status === 'failed' ? (
                      '!'
                    ) : step.status === 'skipped' ? (
                      '–'
                    ) : (
                      <span className="ag-dot-core" aria-hidden="true" />
                    )}
                  </button>
                  {!isLast ? <span className="ag-step-line" aria-hidden="true" /> : null}
                </div>

                <div className="ag-step-content">
                  {isEditingThis ? (
                    <form
                      className="ag-step-edit-inline"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveStepEdit(index);
                      }}
                    >
                      <input
                        autoFocus
                        className="ag-edit-input"
                        value={editStepTitle}
                        onChange={(e) => setEditStepTitle(e.target.value)}
                        placeholder="Step title"
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingStepIdx(null);
                        }}
                      />
                      <input
                        className="ag-edit-input"
                        value={editStepDetail}
                        onChange={(e) => setEditStepDetail(e.target.value)}
                        placeholder="Live note or detail (optional)"
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingStepIdx(null);
                        }}
                      />
                      <div className="ag-step-edit-btns">
                        <button
                          type="button"
                          className="btn btn-ghost btn-tiny"
                          onClick={() => setEditingStepIdx(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="btn btn-primary btn-tiny"
                          disabled={!editStepTitle.trim()}
                        >
                          Save
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="ag-step-row">
                        <span
                          className={`ag-step-title ${canEdit ? 'editable' : ''}`}
                          title={canEdit ? 'Double-click to rename step or add note' : undefined}
                          onDoubleClick={() => {
                            if (!canEdit) return;
                            setEditingStepIdx(index);
                            setEditStepTitle(step.title);
                            setEditStepDetail(step.detail ?? '');
                          }}
                        >
                          {step.title}
                        </span>
                        {canEdit ? (
                          <span className="ag-step-hover">
                            {index > 0 ? (
                              <button
                                type="button"
                                className="ag-step-btn"
                                title="Move step up"
                                onClick={() => void moveStep(index, -1)}
                              >
                                ↑
                              </button>
                            ) : null}
                            {index < steps.length - 1 ? (
                              <button
                                type="button"
                                className="ag-step-btn"
                                title="Move step down"
                                onClick={() => void moveStep(index, 1)}
                              >
                                ↓
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="ag-step-btn"
                              title="Edit step & note"
                              onClick={() => {
                                setEditingStepIdx(index);
                                setEditStepTitle(step.title);
                                setEditStepDetail(step.detail ?? '');
                              }}
                            >
                              <PencilIcon size={10} />
                            </button>
                            {step.status !== 'in_progress' ? (
                              <button
                                type="button"
                                className="ag-step-btn run"
                                title="Set in progress"
                                onClick={() => void setStepStatus(index, 'in_progress')}
                              >
                                ▶
                              </button>
                            ) : null}
                            {step.status !== 'done' ? (
                              <button
                                type="button"
                                className="ag-step-btn ok"
                                title="Complete step"
                                onClick={() => void setStepStatus(index, 'done')}
                              >
                                <CheckIcon size={10} />
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="ag-step-btn"
                              title="Remove step"
                              onClick={() => void removeStep(index)}
                            >
                              <XIcon size={10} />
                            </button>
                          </span>
                        ) : null}
                      </div>
                      {step.detail && (step.status === 'in_progress' || step.status === 'failed') ? (
                        <p className={`ag-step-note ${step.status === 'failed' ? 'err' : ''}`}>
                          {step.detail}
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}

      <div className="ag-task-foot">
        {canEdit ? (
          addingStep ? (
            <form className="ag-add-step-form" onSubmit={submitNewStep}>
              <input
                autoFocus
                className="ag-add-step-input"
                value={draftStep}
                maxLength={180}
                placeholder="Type step title and press Enter…"
                onChange={(event) => setDraftStep(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setAddingStep(false);
                    setDraftStep('');
                  }
                }}
              />
              <button
                type="submit"
                className="btn btn-primary btn-tiny"
                disabled={busy || !draftStep.trim()}
              >
                Add
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-tiny"
                onClick={() => {
                  setAddingStep(false);
                  setDraftStep('');
                }}
              >
                Cancel
              </button>
            </form>
          ) : (
            <button type="button" className="ag-text-btn" onClick={() => setAddingStep(true)}>
              <PlusIcon size={11} /> Add step
            </button>
          )
        ) : (
          <span className="ag-age">{timeAgo(task.updatedAt)}</span>
        )}

        <div className="ag-task-foot-actions">
          <span className="ag-age">{timeAgo(task.updatedAt)}</span>
          {task.status === 'todo' && canEdit && steps.length > 0 ? (
            <button
              type="button"
              className="btn btn-quiet btn-tiny"
              onClick={() => void setStepStatus(0, 'in_progress')}
            >
              Start step 1
            </button>
          ) : null}
          {task.status === 'review' && canEdit ? (
            <button
              type="button"
              className="btn btn-primary btn-tiny"
              onClick={() => {
                const completedSteps = toStepInputs(steps).map((s) => ({
                  ...s,
                  status: s.status === 'skipped' ? ('skipped' as const) : ('done' as const),
                }));
                void actions.setTaskSteps(task.id, completedSteps, 'done');
              }}
            >
              <CheckIcon size={11} /> Complete
            </button>
          ) : null}
          {canClaim ? (
            <button
              type="button"
              className="btn btn-primary btn-tiny"
              onClick={() => {
                const nextSteps = toStepInputs(steps);
                if (nextSteps.length > 0 && !nextSteps.some((s) => s.status === 'in_progress')) {
                  const first = nextSteps.find((s) => s.status === 'pending');
                  if (first) first.status = 'in_progress';
                }
                void patchTask({
                  assigneeType: me.type,
                  assigneeId: me.id,
                  status: 'doing',
                  ...(nextSteps.length > 0 ? { steps: nextSteps } : {}),
                });
              }}
            >
              Claim &amp; start
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}

export function TaskModeView({
  state,
  actions,
  onOpenMemberProfile,
  onOpenPanel,
  newTaskNonce,
}: TaskModeViewProps) {
  const me = state.me;
  const isAdmin = me.role === 'admin';
  const isViewer = me.role === 'viewer';

  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [stepsText, setStepsText] = useState('');
  const [assignee, setAssignee] = useState('');
  const [repoId, setRepoId] = useState('');
  const [branch, setBranch] = useState('');
  const [paths, setPaths] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedAgentId, setSelectedAgentId] = useState<string>('all');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(() => {
    try {
      return localStorage.getItem(LAYOUT_STORAGE_KEY) === 'cards' ? 'cards' : 'list';
    } catch {
      return 'list';
    }
  });
  const [collapsedAgents, setCollapsedAgents] = useState<Record<string, boolean>>({});
  const [expandedOffline, setExpandedOffline] = useState<Record<string, boolean>>({});
  const [expandedDoneAgents, setExpandedDoneAgents] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (newTaskNonce) setShowForm(true);
  }, [newTaskNonce]);

  function changeLayout(next: LayoutMode) {
    setLayoutMode(next);
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }

  const presenceByKey = useMemo(
    () => new Map(state.presence.map((entry) => [`${entry.type}:${entry.id}`, entry])),
    [state.presence],
  );

  const agents = useMemo(
    () => state.members.filter((member) => member.type === 'agent'),
    [state.members],
  );

  const agentLabels = useMemo(() => displayNameMap(agents), [agents]);

  const isAgentOnline = (agentId: string) => {
    const status = presenceByKey.get(`agent:${agentId}`)?.status;
    return Boolean(status && status !== 'offline');
  };

  const orderedAgents = useMemo(() => {
    const statusWeight: Record<string, number> = {
      working: 4,
      busy: 3,
      online: 2,
      idle: 1,
      offline: 0,
    };
    const score = (agent: Member) => {
      const status = presenceByKey.get(`agent:${agent.id}`)?.status ?? 'offline';
      const onlineBase = status !== 'offline' ? 100 : 0;
      const tasks = state.tasks.filter(
        (task) => task.assigneeType === 'agent' && task.assigneeId === agent.id,
      );
      const activity = tasks.some((task) => task.status === 'doing' || task.status === 'review')
        ? 2
        : tasks.some((task) => task.status === 'todo')
          ? 1
          : 0;
      return onlineBase + (statusWeight[status] ?? 0) * 4 + activity;
    };
    return [...agents].sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
  }, [agents, state.tasks, presenceByKey]);

  const agentLabel = (agent: Member) => agentLabels.get(agent.id) ?? agent.name;

  const collisions = useMemo(() => {
    const doing = state.tasks.filter((task) => task.status === 'doing');
    const pathOwners = new Map<string, Set<string>>();
    for (const task of doing) {
      for (const path of parsePaths(task.paths)) {
        const key = path.toLowerCase();
        const set = pathOwners.get(key) ?? new Set<string>();
        set.add(task.id);
        pathOwners.set(key, set);
      }
    }
    const overlap = new Set<string>();
    for (const task of doing) {
      if (parsePaths(task.paths).some((path) => (pathOwners.get(path.toLowerCase())?.size ?? 0) > 1)) {
        overlap.add(task.id);
      }
    }
    return overlap;
  }, [state.tasks]);

  const needle = query.trim().toLowerCase();
  const filteredTasks = useMemo(() => {
    return state.tasks.filter((task) => {
      if (statusFilter === 'active' && task.status === 'done') return false;
      if (statusFilter === 'done' && task.status !== 'done') return false;
      if (!needle) return true;
      return [
        task.title,
        task.description,
        task.paths,
        task.branch,
        task.repoName ?? '',
        task.assigneeName ?? '',
        ...(task.steps ?? []).map((s) => s.title),
      ].some((value) => value.toLowerCase().includes(needle));
    });
  }, [state.tasks, statusFilter, needle]);

  const stats = useMemo(() => {
    const active = state.tasks.filter((t) => t.status !== 'done').length;
    const done = state.tasks.filter((t) => t.status === 'done').length;
    return { active, done };
  }, [state.tasks]);

  function openNewTaskFor(principal?: Member) {
    setFormError(null);
    if (principal) setAssignee(`${principal.type}:${principal.id}`);
    setShowForm(true);
  }

  async function submitTask(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || isViewer) return;
    setFormError(null);
    setBusy(true);
    const principal = splitPrincipal(assignee);
    const parsedSteps: TaskStepInput[] = stepsText
      .split('\n')
      .map((line) => line.replace(/^\s*(?:\d+[.)]\s*|[-*]\s*)/, '').trim())
      .filter(Boolean)
      .slice(0, 40)
      .map((stepTitle, idx) => ({
        title: stepTitle,
        status: principal.type === 'agent' && idx === 0 ? 'in_progress' : 'pending',
      }));

    try {
      await actions.createTask({
        title: title.trim(),
        description: description.trim(),
        paths: paths.trim(),
        branch: branch.trim(),
        repoId: repoId || null,
        assigneeType: principal.type,
        assigneeId: principal.id,
        ...(parsedSteps.length > 0 ? { steps: parsedSteps } : {}),
      });
      setTitle('');
      setDescription('');
      setStepsText('');
      setPaths('');
      setBranch('');
      setRepoId('');
      setAssignee('');
      setShowForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create task');
    } finally {
      setBusy(false);
    }
  }

  const visibleAgents =
    selectedAgentId === 'all'
      ? orderedAgents
      : selectedAgentId === 'other'
        ? []
        : orderedAgents.filter((agent) => agent.id === selectedAgentId);

  const onlineVisibleAgents = visibleAgents.filter((agent) => isAgentOnline(agent.id));
  const offlineVisibleAgents = visibleAgents.filter((agent) => !isAgentOnline(agent.id));

  const nonAgentTasks = useMemo(() => {
    const list = sortAgentTasks(filteredTasks.filter((task) => task.assigneeType !== 'agent'));
    return selectedAgentId !== 'all' && selectedAgentId !== 'other' ? [] : list;
  }, [filteredTasks, selectedAgentId]);

  const renderAgentCard = (agent: Member, isOffline: boolean) => {
    const presence: PresenceEntry | undefined = presenceByKey.get(`agent:${agent.id}`);
    const pStatus = presence?.status ?? 'offline';
    const pMeta = presenceMeta[pStatus];
    const agentTasks = sortAgentTasks(
      filteredTasks.filter((t) => t.assigneeType === 'agent' && t.assigneeId === agent.id),
    );
    const openAgentTasks = agentTasks.filter((t) => t.status !== 'done');
    const doneAgentTasks = agentTasks.filter((t) => t.status === 'done');
    const showDone = statusFilter === 'done' || Boolean(expandedDoneAgents[agent.id]);
    const isCollapsed = Boolean(collapsedAgents[agent.id]);
    const subtitle = activeStepSummary(
      openAgentTasks,
      presence?.activity || agent.headline || pMeta.label,
    );
    const seenAt = presence?.lastSeen ? Date.parse(presence.lastSeen) : NaN;
    const working = pStatus === 'working' || pStatus === 'reviewing';
    const quietMs = working && Number.isFinite(seenAt) ? Math.max(0, now - seenAt) : 0;
    const stale = working && quietMs > 120_000;
    const hasRunning = openAgentTasks.some((t) => t.status === 'doing');

    return (
      <section
        className={`ag-card ${hasRunning ? 'is-active' : ''} ${isOffline ? 'is-offline' : ''}`}
        key={agent.id}
        aria-label={agentLabel(agent)}
      >
        <header className="ag-card-head">
          <button
            type="button"
            className="ag-agent-btn"
            onClick={() => onOpenMemberProfile('agent', agent.id)}
          >
            <span className="ag-agent-avatar">
              <Avatar name={agent.name} type="agent" avatar={agent.avatar} iconSize={10} />
              <i className={`tone-dot ${pMeta.tone}`} aria-hidden="true" />
            </span>
            <div className="ag-agent-meta">
              <strong title={agent.handle ? `@${agent.handle}` : undefined}>
                {agentLabel(agent)}
              </strong>
              <span className={`ag-presence-dot-label tone-${pMeta.tone}`}>{pMeta.label}</span>
              {openAgentTasks.length > 0 ? (
                <span className="ag-count-pill">{openAgentTasks.length}</span>
              ) : null}
              <small>
                {subtitle}
                {working && presence?.lastSeen ? (
                  stale ? (
                    <span className="ag-heartbeat stale">
                      {' '}
                      · quiet for {Math.max(1, Math.floor(quietMs / 60_000))}m — may be stuck
                    </span>
                  ) : (
                    <span className="ag-heartbeat"> · updated {timeAgo(presence.lastSeen)}</span>
                  )
                ) : null}
              </small>
            </div>
          </button>

          <div className="ag-card-actions">
            {!isViewer ? (
              <button
                type="button"
                className="ag-text-btn"
                title={`Assign task to ${agentLabel(agent)}`}
                onClick={() => openNewTaskFor(agent)}
              >
                <PlusIcon size={12} /> Assign
              </button>
            ) : null}
            {isOffline ? (
              <button
                type="button"
                className="ag-collapse-btn"
                title="Minimize offline agent"
                onClick={() =>
                  setExpandedOffline((prev) => ({
                    ...prev,
                    [agent.id]: false,
                  }))
                }
              >
                <XIcon size={12} />
              </button>
            ) : (
              <button
                type="button"
                className="ag-collapse-btn"
                aria-expanded={!isCollapsed}
                title={isCollapsed ? 'Expand agent tasks' : 'Collapse agent tasks'}
                onClick={() =>
                  setCollapsedAgents((prev) => ({
                    ...prev,
                    [agent.id]: !isCollapsed,
                  }))
                }
              >
                <ChevronDownIcon size={13} className={isCollapsed ? 'rotated' : ''} />
              </button>
            )}
          </div>
        </header>

        {!isCollapsed ? (
          <div className="ag-card-body">
            {openAgentTasks.length === 0 && (!showDone || doneAgentTasks.length === 0) ? (
              <div className="ag-empty-row">
                <span>
                  {doneAgentTasks.length > 0
                    ? `${doneAgentTasks.length} completed task${doneAgentTasks.length === 1 ? '' : 's'} hidden.`
                    : `No tasks assigned yet.`}
                </span>
                {!isViewer ? (
                  <button
                    type="button"
                    className="ag-text-btn"
                    onClick={() => openNewTaskFor(agent)}
                  >
                    <PlusIcon size={11} /> Assign task
                  </button>
                ) : null}
              </div>
            ) : null}

            {openAgentTasks.map((task) => (
              <AntigravityTaskBlock
                key={task.id}
                task={task}
                state={state}
                actions={actions}
                hasCollision={collisions.has(task.id)}
                onOpenMemberProfile={onOpenMemberProfile}
              />
            ))}

            {doneAgentTasks.length > 0 && statusFilter !== 'done' ? (
              <button
                type="button"
                className="ag-done-toggle"
                onClick={() =>
                  setExpandedDoneAgents((prev) => ({
                    ...prev,
                    [agent.id]: !prev[agent.id],
                  }))
                }
              >
                {showDone
                  ? 'Hide completed'
                  : `Show ${doneAgentTasks.length} completed task${doneAgentTasks.length === 1 ? '' : 's'}`}
              </button>
            ) : null}

            {showDone
              ? doneAgentTasks.map((task) => (
                  <AntigravityTaskBlock
                    key={task.id}
                    task={task}
                    state={state}
                    actions={actions}
                    hasCollision={false}
                    onOpenMemberProfile={onOpenMemberProfile}
                  />
                ))
              : null}
          </div>
        ) : null}
      </section>
    );
  };

  const expandedOfflineAgents = offlineVisibleAgents.filter(
    (agent) => selectedAgentId === agent.id || Boolean(expandedOffline[agent.id]),
  );

  return (
    <div className="ag-root">
      <header className="ag-top">
        <div className="ag-top-left">
          <div className="ag-seg" role="group" aria-label="Task filter">
            {(
              [
                ['all', `All`, state.tasks.length],
                ['active', `Active`, stats.active],
                ['done', `Done`, stats.done],
              ] as [StatusFilter, string, number][]
            ).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                className={`ag-seg-btn ${statusFilter === value ? 'active' : ''}`}
                onClick={() => setStatusFilter(value)}
              >
                <span>{label}</span>
                <b>{count}</b>
              </button>
            ))}
          </div>

          {agents.length > 0 ? (
            <select
              className="ag-agent-select"
              aria-label="Filter by agent"
              value={selectedAgentId}
              onChange={(event) => setSelectedAgentId(event.target.value)}
            >
              <option value="all">All agents ({agents.length})</option>
              {orderedAgents.map((agent) => {
                const online = isAgentOnline(agent.id);
                return (
                  <option key={agent.id} value={agent.id}>
                    {online ? '● ' : '○ '}
                    {agentLabel(agent)}
                  </option>
                );
              })}
              {nonAgentTasks.length > 0 || selectedAgentId === 'other' ? (
                <option value="other">Team &amp; Unassigned</option>
              ) : null}
            </select>
          ) : null}
        </div>

        <div className="ag-top-right">
          <div className="ag-seg ag-layout-seg" role="group" aria-label="Layout mode">
            <button
              type="button"
              className={`ag-seg-btn ${layoutMode === 'list' ? 'active' : ''}`}
              title="Clean single-column feed"
              onClick={() => changeLayout('list')}
            >
              Feed
            </button>
            <button
              type="button"
              className={`ag-seg-btn ${layoutMode === 'cards' ? 'active' : ''}`}
              title="Side-by-side grid on wide screens"
              onClick={() => changeLayout('cards')}
            >
              <PanelsIcon size={12} />
            </button>
          </div>

          <div className="ag-search">
            <SearchIcon size={12} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search…"
              aria-label="Search tasks"
            />
            {query ? (
              <button
                type="button"
                className="icon-btn"
                aria-label="Clear search"
                onClick={() => setQuery('')}
              >
                <XIcon size={11} />
              </button>
            ) : null}
          </div>

          {!isViewer ? (
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => setShowForm((open) => !open)}
            >
              {showForm ? <XIcon size={12} /> : <PlusIcon size={12} />}
              {showForm ? 'Close' : 'New task'}
            </button>
          ) : null}
        </div>
      </header>

      {showForm && !isViewer ? (
        <form className="ag-create" onSubmit={submitTask}>
          <div className="ag-create-row">
            <label className="field">
              <span>Task title</span>
              <input
                className="input"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Fix session refresh flow"
                required
              />
            </label>
            <label className="field">
              <span>Assign to</span>
              <select
                className="select"
                value={assignee}
                onChange={(event) => setAssignee(event.target.value)}
              >
                <option value="">Unassigned</option>
                {state.members.map((member) => (
                  <option key={`${member.type}:${member.id}`} value={`${member.type}:${member.id}`}>
                    {member.name}
                    {member.type === 'agent' ? ' (agent)' : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="ag-create-row">
            <label className="field">
              <span>Steps (one per line)</span>
              <textarea
                className="textarea"
                rows={4}
                value={stepsText}
                onChange={(event) => setStepsText(event.target.value)}
                placeholder={'Inspect target files\nImplement the change\nRun tests\nPost summary'}
              />
            </label>
            <div className="ag-create-side">
              <label className="field">
                <span>Notes (optional)</span>
                <textarea
                  className="textarea"
                  rows={2}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Scope or acceptance criteria"
                />
              </label>
              <div className="field-row">
                {state.room.mode === 'code' && state.repos.length > 0 ? (
                  <label className="field">
                    <span>Repo</span>
                    <select
                      className="select"
                      value={repoId}
                      onChange={(e) => setRepoId(e.target.value)}
                    >
                      <option value="">No repo</option>
                      {state.repos.map((repo) => (
                        <option key={repo.id} value={repo.id}>
                          {repo.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className="field">
                  <span>Branch</span>
                  <input
                    className="input"
                    value={branch}
                    onChange={(event) => setBranch(event.target.value)}
                    placeholder="feat/..."
                  />
                </label>
                <label className="field">
                  <span>Files / paths</span>
                  <input
                    className="input"
                    value={paths}
                    onChange={(event) => setPaths(event.target.value)}
                    placeholder="src/auth.ts"
                  />
                </label>
              </div>
            </div>
          </div>

          {formError ? <p className="form-error">{formError}</p> : null}
          <div className="ag-create-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setShowForm(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-small" disabled={busy || !title.trim()}>
              {busy ? 'Creating…' : 'Create task'}
            </button>
          </div>
        </form>
      ) : null}

      <div className="ag-scroll">
        <div className="ag-container">
          {onlineVisibleAgents.length > 0 ? (
            <div className={layoutMode === 'cards' ? 'ag-grid' : 'ag-feed'}>
              {onlineVisibleAgents.map((agent) => renderAgentCard(agent, false))}
            </div>
          ) : selectedAgentId === 'all' && agents.length > 0 ? (
            <div className="ag-empty-inline">
              No online agents right now. Expand an offline agent below or create a task.
            </div>
          ) : null}

          {nonAgentTasks.length > 0 ? (
            <section className="ag-card ag-team-card" aria-label="Team and unassigned tasks">
              <header className="ag-card-head">
                <div className="ag-team-title">
                  <UsersIcon size={14} />
                  <strong>Team &amp; Unassigned</strong>
                  <span className="ag-count-pill">{nonAgentTasks.length}</span>
                </div>
              </header>
              <div className="ag-card-body">
                {nonAgentTasks.map((task) => (
                  <AntigravityTaskBlock
                    key={task.id}
                    task={task}
                    state={state}
                    actions={actions}
                    hasCollision={collisions.has(task.id)}
                    showAssignee
                    onOpenMemberProfile={onOpenMemberProfile}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {offlineVisibleAgents.length > 0 ? (
            <section className="ag-offline-bar" aria-label="Offline agents">
              <div className="ag-offline-row">
                <span className="ag-offline-label">Offline ({offlineVisibleAgents.length})</span>
                <div className="ag-offline-chips">
                  {offlineVisibleAgents.map((agent) => {
                    const isOpen =
                      selectedAgentId === agent.id || Boolean(expandedOffline[agent.id]);
                    const count = filteredTasks.filter(
                      (t) =>
                        t.assigneeType === 'agent' &&
                        t.assigneeId === agent.id &&
                        (statusFilter === 'done' ? t.status === 'done' : t.status !== 'done'),
                    ).length;
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        className={`ag-offline-chip ${isOpen ? 'active' : ''}`}
                        title={`${isOpen ? 'Hide' : 'Show'} ${agentLabel(agent)}`}
                        onClick={() =>
                          setExpandedOffline((prev) => ({
                            ...prev,
                            [agent.id]: !isOpen,
                          }))
                        }
                      >
                        <i className="tone-dot gray" aria-hidden="true" />
                        <span>{agentLabel(agent)}</span>
                        {count > 0 ? <b>{count}</b> : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              {expandedOfflineAgents.length > 0 ? (
                <div className={layoutMode === 'cards' ? 'ag-grid' : 'ag-feed'}>
                  {expandedOfflineAgents.map((agent) => renderAgentCard(agent, true))}
                </div>
              ) : null}
            </section>
          ) : null}

          {agents.length === 0 && state.tasks.length === 0 ? (
            <div className="ag-empty-state">
              <p>No tasks or agents in this room yet.</p>
              <div className="ag-empty-actions">
                {!isViewer ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-small"
                    onClick={() => setShowForm(true)}
                  >
                    <PlusIcon size={13} /> New task
                  </button>
                ) : null}
                {isAdmin ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => onOpenPanel('people', 'new-agent')}
                  >
                    <BotIcon size={13} /> Add agent
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
