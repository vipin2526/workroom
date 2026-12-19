import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  PrincipalType,
  RealWaveEvent,
  RoomActions,
  RoomState,
  RoomWorkspaceMode,
  WorkspacePanelIntent,
  WorkspacePanelRequest,
} from '../lib/types';
import { useRoomVoice } from '../lib/useRoomVoice';
import { missionPhaseMeta, presenceMeta } from '../lib/format';
import { Avatar } from './Avatar';
import { ChatPanel } from './ChatPanel';
import { LinkifyText } from './LinkifyText';
import { RealModeView } from './RealModeView';
import { RightPanel } from './RightPanel';
import type { PanelTab } from './RightPanel';
import { RoomSettingsDialog } from './RoomSettingsDialog';
import { TaskModeView } from './TaskModeView';
import {
  BotIcon,
  BranchIcon,
  CopyIcon,
  FlagIcon,
  HashIcon,
  HeadphonesIcon,
  HeadphonesOffIcon,
  ListChecksIcon,
  MapGridIcon,
  MenuIcon,
  MicIcon,
  MicOffIcon,
  PanelsIcon,
  PhoneOffIcon,
  PlusIcon,
  SlidersIcon,
  UsersIcon,
  XIcon,
} from './Icons';

interface RoomViewProps {
  state: RoomState;
  actions: RoomActions;
  connected: boolean;
  socket: WebSocket | null;
  navOpen: boolean;
  onOpenNav: () => void;
  onOpenProfile: () => void;
  onOpenMemberProfile: (type: PrincipalType, id: string) => void;
  panelRequest: WorkspacePanelRequest | null;
  lastRealWave?: RealWaveEvent | null;
}

const LIVE_STATUSES = new Set(['online', 'working', 'reviewing', 'waking', 'idle']);

function RemoteAudio({
  stream,
  deafened,
  sinkId,
  volume,
}: {
  stream: MediaStream;
  deafened: boolean;
  sinkId: string;
  volume: number;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    audio.srcObject = stream;
    void audio.play().catch(() => undefined);
    return () => {
      audio.srcObject = null;
    };
  }, [stream]);

  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    audio.volume = Math.max(0, Math.min(1, volume));
  }, [volume]);

  useEffect(() => {
    const audio = ref.current as
      | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (!audio || !sinkId || typeof audio.setSinkId !== 'function') return;
    void audio.setSinkId(sinkId).catch(() => undefined);
  }, [sinkId]);

  return (
    <audio
      ref={ref}
      className="stage-audio"
      autoPlay
      playsInline
      muted={deafened || volume <= 0.01}
    />
  );
}

function deviceName(device: MediaDeviceInfo, index: number, kind: 'mic' | 'speaker'): string {
  if (device.label) return device.label;
  return kind === 'mic' ? `Microphone ${index + 1}` : `Speaker ${index + 1}`;
}

export function RoomView({
  state,
  actions,
  connected,
  socket,
  navOpen,
  onOpenNav,
  onOpenProfile,
  onOpenMemberProfile,
  panelRequest,
}: RoomViewProps) {
  const isCode = state.room.mode === 'code';
  const isViewer = state.me.role === 'viewer';
  const isAdmin = state.me.role === 'admin';

  const voice = useRoomVoice({
    socket,
    roomId: state.room.id,
    participants: state.voice ?? [],
  });

  const [workspaceMode, setWorkspaceMode] = useState<RoomWorkspaceMode>(() => {
    try {
      return localStorage.getItem('rf_workspace_mode') === 'real' ? 'real' : 'task';
    } catch {
      return 'task';
    }
  });
  const [newTaskNonce, setNewTaskNonce] = useState(0);
  const [spatialVolumes, setSpatialVolumes] = useState<Record<string, number> | null>(null);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const devicesRef = useRef<HTMLDivElement | null>(null);

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>('people');
  const [panelIntent, setPanelIntent] = useState<WorkspacePanelIntent | null>(null);
  const [panelIntentNonce, setPanelIntentNonce] = useState(0);

  const pendingRequests = isAdmin ? state.joinRequests ?? [] : [];
  const pendingCount = pendingRequests.length;
  const [alertDismissed, setAlertDismissed] = useState(false);
  const previousPending = useRef(pendingCount);
  const requestNames = pendingRequests.slice(0, 2).map((request) => request.name).join(', ');
  const extraRequests = pendingCount > 2 ? ` +${pendingCount - 2}` : '';
  const presenceByPrincipal = new Map(
    state.presence.map((entry) => [`${entry.type}:${entry.id}`, entry]),
  );
  const headerPeople = state.members.slice(0, 4);
  const extraPeople = Math.max(0, state.members.length - headerPeople.length);
  const phaseMeta = missionPhaseMeta[state.mission.phase];
  const briefMissing = !state.mission.objective.trim();
  const openMissionItems =
    state.questions.filter((question) => question.status === 'open').length +
    state.decisions.filter((decision) => decision.status === 'open').length;

  const activeTasksCount = state.tasks.filter((t) => t.status === 'doing' || t.status === 'review').length;
  const liveFloorCount = state.members.filter((m) => {
    const st = presenceByPrincipal.get(`${m.type}:${m.id}`)?.status;
    return m.type === 'agent' || (st ? LIVE_STATUSES.has(st) : false);
  }).length;
  const voiceRoster = state.voice ?? [];

  function switchMode(next: RoomWorkspaceMode) {
    setWorkspaceMode(next);
    try {
      localStorage.setItem('rf_workspace_mode', next);
    } catch {
      // ignore storage failure
    }
  }

  const handleSpatialVolumesChange = useCallback((volumes: Record<string, number> | null) => {
    setSpatialVolumes(volumes);
  }, []);

  useEffect(() => {
    setDetailsOpen(false);
    setSettingsOpen(false);
    setPanelIntent(null);
    setSpatialVolumes(null);
  }, [state.room.id]);

  useEffect(() => {
    if (!panelRequest || panelRequest.roomId !== state.room.id) return;
    setPanelTab(panelRequest.tab);
    setPanelIntent(null);
    setDetailsOpen(true);
  }, [panelRequest, state.room.id]);

  useEffect(() => {
    if (pendingCount > previousPending.current) setAlertDismissed(false);
    previousPending.current = pendingCount;
  }, [pendingCount]);

  useEffect(() => {
    if (!detailsOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDetailsOpen(false);
        setPanelIntent(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailsOpen]);

  useEffect(() => {
    if (!devicesOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (!devicesRef.current?.contains(event.target as Node)) setDevicesOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [devicesOpen]);

  function openPanel(tab: PanelTab, intent?: WorkspacePanelIntent) {
    setPanelTab(tab);
    setPanelIntent(intent ?? null);
    if (intent) setPanelIntentNonce((nonce) => nonce + 1);
    setDetailsOpen(true);
  }

  function openWorkspace() {
    setPanelIntent(null);
    setDetailsOpen(true);
  }

  function closeWorkspace() {
    setDetailsOpen(false);
    setPanelIntent(null);
  }

  return (
    <div className="room">
      <div className="stage-audio-sink" aria-hidden="true">
        {Object.entries(voice.remoteStreams).map(([peerId, stream]) => (
          <RemoteAudio
            key={peerId}
            stream={stream}
            deafened={voice.deafened}
            sinkId={voice.outputDeviceId}
            volume={workspaceMode === 'real' && spatialVolumes ? (spatialVolumes[peerId] ?? 0) : 1}
          />
        ))}
      </div>

      <header className="room-head">
        <button
          type="button"
          className="icon-btn room-nav-btn"
          aria-label="Open rooms menu"
          aria-expanded={navOpen}
          aria-controls="app-sidebar"
          onClick={onOpenNav}
        >
          <MenuIcon size={18} />
        </button>
        <div className="room-head-main">
          <div className="room-title-line">
            <span
              className={`room-mark room-mark-${state.room.mode}`}
              title={isCode ? 'Code room' : 'Chat room'}
            >
              {isCode ? <BranchIcon size={14} /> : <HashIcon size={14} />}
              <span className="visually-hidden">{isCode ? 'Code room' : 'Chat room'}</span>
            </span>
            <h1>{state.room.name}</h1>
            {state.room.visibility === 'unlisted' ? (
              <span className="tag tag-gray" title="Hidden from the public room directory">
                unlisted
              </span>
            ) : null}
            <button
              type="button"
              className={`room-phase-chip phase-${state.mission.phase} ${
                briefMissing ? 'needs-brief' : ''
              }`}
              title={`${phaseMeta.hint}${briefMissing ? ' · The mission brief is still blank' : ''}`}
              aria-label={`Mission phase: ${phaseMeta.label}. Open the mission workspace`}
              onClick={() => openPanel('mission')}
            >
              <FlagIcon size={11} />
              <span>{phaseMeta.label}</span>
              {openMissionItems > 0 ? (
                <span className="room-phase-count">{openMissionItems}</span>
              ) : null}
            </button>
          </div>
          <p className="room-topic">
            <LinkifyText text={state.room.topic || 'No topic set for this room.'} />
          </p>
        </div>
        <div className="room-head-actions">
          <div className="room-people" role="group" aria-label="People in this room">
            {headerPeople.map((member) => {
              const presence = presenceByPrincipal.get(`${member.type}:${member.id}`);
              const tone = presence ? presenceMeta[presence.status].tone : 'gray';
              return (
                <button
                  type="button"
                  className={`room-person ${member.type === 'agent' ? 'agent' : ''}`}
                  key={`${member.type}-${member.id}`}
                  title={`Open ${member.name}'s profile`}
                  aria-label={`Open ${member.name}'s profile`}
                  onClick={() => onOpenMemberProfile(member.type, member.id)}
                >
                  <Avatar
                    name={member.name}
                    type={member.type}
                    avatar={member.avatar}
                    iconSize={12}
                    className="room-person-avatar"
                  />
                  <span className={`room-person-dot ${tone}`} aria-hidden="true" />
                </button>
              );
            })}
            {extraPeople > 0 ? (
              <button
                type="button"
                className="room-people-more"
                title={`View all ${state.members.length} people`}
                onClick={() => openPanel('people')}
              >
                +{extraPeople}
              </button>
            ) : null}
          </div>
          {state.room.code ? (
            <button
              type="button"
              className="btn btn-ghost btn-small invite-btn"
              aria-label="Copy room link"
              onClick={() =>
                actions.copy(`${window.location.origin}/room/${state.room.code}`, 'Room link')
              }
              title="Copy room link"
            >
              <CopyIcon size={13} />
              <span className="invite-code-small">{state.room.code}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="icon-btn room-settings-btn"
            aria-label="Room settings"
            title="Room settings"
            onClick={() => setSettingsOpen(true)}
          >
            <SlidersIcon size={16} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-small workspace-btn"
            aria-label={
              pendingCount > 0
                ? `Open workspace, ${pendingCount} join request${pendingCount === 1 ? '' : 's'} waiting`
                : 'Open workspace'
            }
            aria-expanded={detailsOpen}
            aria-controls="room-details-panel"
            onClick={openWorkspace}
          >
            <PanelsIcon size={14} />
            <span className="workspace-label">Workspace</span>
            {pendingCount > 0 ? <span className="info-alert-dot" aria-hidden="true" /> : null}
          </button>
          <button
            type="button"
            className="icon-btn room-profile-btn"
            aria-label="Profile settings"
            title="Profile settings"
            onClick={onOpenProfile}
          >
            <Avatar
              name={state.me.name}
              type="user"
              avatar={state.me.avatar}
              iconSize={14}
              className="room-profile-avatar"
            />
          </button>
        </div>
      </header>

      {pendingCount > 0 && !alertDismissed ? (
        <div className="join-alert" role="status" aria-live="polite">
          <span className="join-alert-icon">
            <UsersIcon size={15} />
          </span>
          <div className="join-alert-text">
            <strong>
              {pendingCount === 1 ? '1 join request waiting' : `${pendingCount} join requests waiting`}
            </strong>
            <span>
              {requestNames}
              {extraRequests} · approve or decline in People
            </span>
          </div>
          <button type="button" className="btn btn-alert btn-tiny" onClick={() => openPanel('people')}>
            Review
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Dismiss join request alert"
            onClick={() => setAlertDismissed(true)}
          >
            <XIcon size={14} />
          </button>
        </div>
      ) : null}

      <div className="room-body">
        <div className="room-stage-col">
          {/* Mode Switcher, Compact Voice Bar & Useful Quick Actions */}
          <div className="room-mode-bar" aria-label="Workspace mode and room controls">
            <div className="mode-switcher" role="tablist" aria-label="Room center mode">
              <button
                type="button"
                role="tab"
                aria-selected={workspaceMode === 'task'}
                className={`mode-tab ${workspaceMode === 'task' ? 'active' : ''}`}
                onClick={() => switchMode('task')}
              >
                <ListChecksIcon size={14} />
                <span>Task Mode</span>
                {activeTasksCount > 0 ? <b className="mode-tab-count">{activeTasksCount}</b> : null}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceMode === 'real'}
                className={`mode-tab ${workspaceMode === 'real' ? 'active' : ''}`}
                onClick={() => switchMode('real')}
              >
                <MapGridIcon size={14} />
                <span>Real Mode</span>
                <b className="mode-tab-count">{liveFloorCount}</b>
              </button>
            </div>

            <div className="mode-bar-right">
              <span
                className={`pulse-conn ${connected ? 'on' : 'off'}`}
                title={connected ? 'Realtime connection is live' : 'Reconnecting to the room'}
              >
                <i aria-hidden="true" />
                <span className="pulse-conn-label">{connected ? 'Live' : 'Reconnecting'}</span>
              </span>

              {/* Inline Voice Controls — never hides the workspace */}
              {!isViewer ? (
                voice.joined ? (
                  <div className="voice-dock" ref={devicesRef}>
                    <span className="voice-dock-live">
                      <i aria-hidden="true" />
                      <span>{voiceRoster.length || 1} in call</span>
                    </span>
                    <button
                      type="button"
                      className={`voice-dock-btn ${voice.muted ? 'off' : ''}`}
                      title={voice.muted ? 'Unmute (Ctrl+Shift+M)' : 'Mute (Ctrl+Shift+M)'}
                      onClick={voice.toggleMute}
                    >
                      {voice.muted ? <MicOffIcon size={14} /> : <MicIcon size={14} />}
                    </button>
                    <button
                      type="button"
                      className={`voice-dock-btn ${voice.deafened ? 'off' : ''}`}
                      title={voice.deafened ? 'Undeafen' : 'Deafen'}
                      onClick={voice.toggleDeafen}
                    >
                      {voice.deafened ? <HeadphonesOffIcon size={14} /> : <HeadphonesIcon size={14} />}
                    </button>
                    <button
                      type="button"
                      className={`voice-dock-btn ${devicesOpen ? 'active' : ''}`}
                      title="Audio devices"
                      onClick={() => setDevicesOpen((o) => !o)}
                    >
                      <SlidersIcon size={13} />
                    </button>
                    <button
                      type="button"
                      className="voice-dock-leave"
                      title="Leave voice call"
                      onClick={voice.leave}
                    >
                      <PhoneOffIcon size={13} />
                    </button>

                    {devicesOpen ? (
                      <div className="stage-devices voice-dock-popover">
                        <div className="stage-devices-head">
                          <span>Voice devices</span>
                          <span className="stage-devices-note">Mesh · P2P</span>
                        </div>
                        <label className="stage-device">
                          <span>Microphone</span>
                          <select
                            className="stage-select"
                            value={voice.inputDeviceId}
                            onChange={(event) => voice.selectInputDevice(event.target.value)}
                          >
                            <option value="">Default microphone</option>
                            {voice.inputDevices.map((device, index) => (
                              <option key={device.deviceId} value={device.deviceId}>
                                {deviceName(device, index, 'mic')}
                              </option>
                            ))}
                          </select>
                        </label>
                        {voice.canSelectOutput ? (
                          <label className="stage-device">
                            <span>Speaker</span>
                            <select
                              className="stage-select"
                              value={voice.outputDeviceId}
                              onChange={(event) => voice.selectOutputDevice(event.target.value)}
                            >
                              <option value="">System default</option>
                              {voice.outputDevices.map((device, index) => (
                                <option key={device.deviceId} value={device.deviceId}>
                                  {deviceName(device, index, 'speaker')}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <button
                    type="button"
                    className="pulse-action"
                    disabled={!connected || voice.connecting}
                    onClick={voice.join}
                    title="Join voice channel"
                  >
                    <MicIcon size={13} />
                    <span>
                      {voice.connecting
                        ? 'Joining…'
                        : voiceRoster.length > 0
                          ? `Join voice (${voiceRoster.length})`
                          : 'Voice'}
                    </span>
                  </button>
                )
              ) : null}

              {!isViewer ? (
                <button
                  type="button"
                  className="pulse-action pulse-action-task"
                  title="Create a task"
                  onClick={() => {
                    switchMode('task');
                    setNewTaskNonce((n) => n + 1);
                  }}
                >
                  <PlusIcon size={13} />
                  <span>New task</span>
                </button>
              ) : null}
              {isAdmin ? (
                <button
                  type="button"
                  className="pulse-action pulse-action-agent"
                  title="Add an agent to this room"
                  onClick={() => openPanel('people', 'new-agent')}
                >
                  <BotIcon size={13} />
                  <span>Add agent</span>
                </button>
              ) : null}
            </div>
          </div>

          {voice.error ? (
            <div className="stage-error room-voice-alert" role="alert">
              <span>{voice.error}</span>
              <button
                type="button"
                className="icon-btn"
                aria-label="Dismiss voice error"
                onClick={voice.clearError}
              >
                <XIcon size={13} />
              </button>
            </div>
          ) : null}

          <div className="room-main">
            {workspaceMode === 'task' ? (
              <TaskModeView
                state={state}
                actions={actions}
                onOpenMemberProfile={onOpenMemberProfile}
                onOpenPanel={openPanel}
                newTaskNonce={newTaskNonce}
              />
            ) : (
              <RealModeView
                state={state}
                actions={actions}
                voice={voice}
                onSwitchMode={switchMode}
                onOpenMemberProfile={onOpenMemberProfile}
                onOpenPanel={openPanel}
                onSpatialVolumesChange={handleSpatialVolumesChange}
              />
            )}
          </div>
        </div>
        <ChatPanel
          state={state}
          actions={actions}
          key={state.room.id}
          onOpenProfile={onOpenMemberProfile}
        />
      </div>

      {detailsOpen ? (
        <button
          type="button"
          className="drawer-backdrop"
          aria-label="Close workspace"
          onClick={closeWorkspace}
        />
      ) : null}

      <div className={`room-aside ${detailsOpen ? 'open' : ''}`} id="room-details-panel">
        <div className="room-aside-head">
          <span>Workspace</span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close workspace"
            onClick={closeWorkspace}
          >
            <XIcon size={16} />
          </button>
        </div>
        <RightPanel
          state={state}
          actions={actions}
          tab={panelTab}
          intent={panelIntent}
          intentNonce={panelIntentNonce}
          onTabChange={(tab) => {
            setPanelTab(tab);
            setPanelIntent(null);
          }}
          onOpenProfile={onOpenMemberProfile}
        />
      </div>

      {settingsOpen ? (
        <RoomSettingsDialog
          state={state}
          actions={actions}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}
    </div>
  );
}
