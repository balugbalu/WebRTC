import { useMemo, useState, FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Candy,
  Dices,
  Globe,
  Grid3X3,
  KeyRound,
  Loader2,
  Lock,
  Minus,
  Plus,
  QrCode,
  Shuffle,
  Smartphone,
  Ticket,
  Trophy,
  Users,
} from 'lucide-react';
import {
  BingoTicket as BingoTicketType,
  CoinIconPackId,
  ConnectionPhase,
  DEFAULT_HOUSIE_PRIZE_LIMITS,
  GameMode,
  GameTicket,
  HousiePatternId,
  HousiePrizeLimits,
  HousieTicket as HousieTicketType,
  MODE_CONFIGS,
  PlayerInfo,
  RoomPrivacy,
  SnakesLaddersDifficulty,
} from '../types/game';
import { AppThemeId, CustomThemeConfig } from '../types/theme';
import { generateTicketForMode } from '../utils/tickets';
import {
  SNAKES_LADDERS_CONFIGS,
  assignSeatIndices,
  createInitialCandyLandState,
  createInitialLudoState,
  createInitialSnakesLaddersState,
  getBoardThemeSetup,
} from '../utils/boardGames';
import {
  COIN_ICON_PACKS,
  CoinGlyph,
  getCoinPackDef,
  getSavedCoinPack,
  saveCoinPack,
} from '../utils/coinPacks';
import { CoinPackPicker } from './CoinPackPicker';
import { QrScannerModal } from './QrScannerModal';
import { BingoTicket } from './BingoTicket';
import { HousieTicket } from './HousieTicket';
import { SnakesLaddersBoard } from './SnakesLaddersBoard';
import { LudoBoard } from './LudoBoard';
import { CandyLandBoard } from './CandyLandBoard';
import { PWAInstallButton } from './PWAInstallButton';
import type { OfflineBoardMode } from './OfflineBoardArena';
import type { OfflineHousieView } from './SoloTicketArena';

interface EntryScreenProps {
  initialRoomCode: string;
  initialRoomGuid?: string;
  connectionPhase: ConnectionPhase;
  pendingAuthInfo: { roomId: string; roomName: string; mode: GameMode } | null;
  errorMessage: string | null;
  theme: AppThemeId;
  customTheme: CustomThemeConfig | null;
  bottomDockVisible?: boolean;
  onClearError: () => void;
  onCreateRoom: (params: {
    displayName: string;
    roomName: string;
    mode: GameMode;
    privacy: RoomPrivacy;
    housiePrizeLimits?: HousiePrizeLimits;
    snakesLaddersDifficulty?: SnakesLaddersDifficulty;
    coinPack?: CoinIconPackId;
  }) => void;
  onJoinRoom: (params: {
    displayName: string;
    roomId: string;
    roomGuid?: string;
    accessKey?: string;
    coinPack?: CoinIconPackId;
  }) => void;
  onStartSolo: (
    mode: GameMode,
    ticket: GameTicket,
    housieView?: OfflineHousieView
  ) => void;
  onStartOfflineBoard: (
    mode: OfflineBoardMode,
    playerNames: string[],
    options?: {
      snakesLaddersDifficulty?: SnakesLaddersDifficulty;
      playerCoinPacks?: CoinIconPackId[];
    }
  ) => void;
}

const HOUSIE_CREATION_ROWS: {
  key: HousiePatternId;
  label: string;
  hint: string;
  min: number;
}[] = [
  { key: 'FULL_HOUSE', label: 'Full House', hint: '1 to 5 houses', min: 1 },
  {
    key: 'EARLY_FIVE',
    label: 'Jaldi 5 (Early Five)',
    hint: '0 to 5 wins',
    min: 0,
  },
  { key: 'TOP_LINE', label: 'Top Line', hint: '0 to 5 wins', min: 0 },
  { key: 'MIDDLE_LINE', label: 'Middle Line', hint: '0 to 5 wins', min: 0 },
  { key: 'BOTTOM_LINE', label: 'Bottom Line', hint: '0 to 5 wins', min: 0 },
];

const ALL_CREATE_MODES: GameMode[] = [
  'BINGO_25',
  'HOUSIE_99',
  'SNAKES_LADDERS',
  'LUDO',
  'CANDY_LAND',
];

const DIFFICULTIES: SnakesLaddersDifficulty[] = ['EASY', 'MEDIUM', 'HARD'];

function isBoardGameMode(m: GameMode): m is OfflineBoardMode {
  return m === 'SNAKES_LADDERS' || m === 'LUDO' || m === 'CANDY_LAND';
}

export function EntryScreen({
  initialRoomCode,
  initialRoomGuid = '',
  connectionPhase,
  pendingAuthInfo,
  errorMessage,
  theme,
  customTheme,
  bottomDockVisible = false,
  onClearError,
  onCreateRoom,
  onJoinRoom,
  onStartSolo,
  onStartOfflineBoard,
}: EntryScreenProps) {
  const [activeTab, setActiveTab] = useState<'CREATE' | 'JOIN' | 'SOLO'>(
    initialRoomCode ? 'JOIN' : 'CREATE'
  );
  const [displayName, setDisplayName] = useState<string>(() => {
    try {
      return localStorage.getItem('velvetcall_display_name') || '';
    } catch {
      return '';
    }
  });
  const [roomName, setRoomName] = useState<string>('');
  const [mode, setMode] = useState<GameMode>('BINGO_25');
  const [slDifficulty, setSlDifficulty] =
    useState<SnakesLaddersDifficulty>('EASY');
  const [coinPack, setCoinPack] = useState<CoinIconPackId>(() =>
    getSavedCoinPack()
  );
  const [privacy, setPrivacy] = useState<RoomPrivacy>('PUBLIC');
  const [housiePrizeLimits, setHousiePrizeLimits] = useState<HousiePrizeLimits>({
    ...DEFAULT_HOUSIE_PRIZE_LIMITS,
  });
  const [joinRoomId, setJoinRoomId] = useState<string>(initialRoomCode);
  const [joinRoomGuid, setJoinRoomGuid] = useState<string>(initialRoomGuid);
  const [accessKey, setAccessKey] = useState<string>('');
  const [scannerOpen, setScannerOpen] = useState<boolean>(false);
  const [localValidationError, setLocalValidationError] = useState<string | null>(
    null
  );

  // Offline Play state (Ticket Only OR Pass & Play Board Games)
  const [offlineMode, setOfflineMode] = useState<GameMode>('SNAKES_LADDERS');
  const [offlineHousieView, setOfflineHousieView] =
    useState<OfflineHousieView>('TICKET');
  const [offlineSlDifficulty, setOfflineSlDifficulty] =
    useState<SnakesLaddersDifficulty>('EASY');
  const [soloTicket, setSoloTicket] = useState<GameTicket>(() =>
    generateTicketForMode('HOUSIE_99')
  );
  const [offlinePlayerCount, setOfflinePlayerCount] = useState<number>(2);
  const [offlinePlayerNames, setOfflinePlayerNames] = useState<string[]>([
    'Player 1',
    'Player 2',
    'Player 3',
    'Player 4',
  ]);
  const [offlinePlayerCoinPacks, setOfflinePlayerCoinPacks] = useState<
    CoinIconPackId[]
  >(['ROYALTY', 'COSMOS', 'TREATS', 'ARCADE']);
  const [editingOfflinePackIdx, setEditingOfflinePackIdx] = useState<
    number | null
  >(null);

  const boardSetup = useMemo(
    () => getBoardThemeSetup(theme, customTheme),
    [theme, customTheme]
  );

  const previewOfflinePlayers: PlayerInfo[] = useMemo(() => {
    return Array.from({ length: offlinePlayerCount }, (_, idx) => ({
      id: `p-${idx + 1}`,
      name: offlinePlayerNames[idx]?.trim() || `Player ${idx + 1}`,
      isHost: idx === 0,
      joinedAt: idx,
      connected: true,
      daubCount: 0,
      coinPack: offlinePlayerCoinPacks[idx] ?? 'ROYALTY',
    }));
  }, [offlinePlayerCoinPacks, offlinePlayerCount, offlinePlayerNames]);

  const previewSeatMap = useMemo(
    () => assignSeatIndices(previewOfflinePlayers),
    [previewOfflinePlayers]
  );

  const previewSlState = useMemo(
    () =>
      createInitialSnakesLaddersState(previewOfflinePlayers, offlineSlDifficulty),
    [offlineSlDifficulty, previewOfflinePlayers]
  );

  const previewLudoState = useMemo(
    () => createInitialLudoState(previewOfflinePlayers),
    [previewOfflinePlayers]
  );

  const previewCandyState = useMemo(
    () => createInitialCandyLandState(previewOfflinePlayers),
    [previewOfflinePlayers]
  );

  const isBusy =
    connectionPhase === 'CREATING_ROOM' || connectionPhase === 'CONNECTING';
  const shownError = localValidationError || errorMessage;

  const totalHousiePrizes =
    housiePrizeLimits.FULL_HOUSE +
    housiePrizeLimits.EARLY_FIVE +
    housiePrizeLimits.TOP_LINE +
    housiePrizeLimits.MIDDLE_LINE +
    housiePrizeLimits.BOTTOM_LINE;

  const saveDisplayName = (name: string) => {
    try {
      localStorage.setItem('velvetcall_display_name', name);
    } catch {}
  };

  const handleSelectCoinPack = (nextPack: CoinIconPackId) => {
    setCoinPack(nextPack);
    saveCoinPack(nextPack);
  };

  const applyPrizePreset = (val: number) => {
    setHousiePrizeLimits({
      FULL_HOUSE: val,
      EARLY_FIVE: val,
      TOP_LINE: val,
      MIDDLE_LINE: val,
      BOTTOM_LINE: val,
    });
  };

  const stepPrize = (key: HousiePatternId, delta: number, min: number) => {
    setHousiePrizeLimits((prev) => ({
      ...prev,
      [key]: Math.max(min, Math.min(5, prev[key] + delta)),
    }));
  };

  const handleOfflineModeChange = (nextMode: GameMode) => {
    setOfflineMode(nextMode);
    if (nextMode === 'BINGO_25' || nextMode === 'HOUSIE_99') {
      setSoloTicket(generateTicketForMode(nextMode));
    }
  };

  const handleShuffleSoloTicket = () => {
    if (offlineMode === 'BINGO_25' || offlineMode === 'HOUSIE_99') {
      setSoloTicket(generateTicketForMode(offlineMode));
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setLocalValidationError(null);
    onClearError();

    if (activeTab === 'SOLO') {
      if (isBoardGameMode(offlineMode)) {
        const activeNames = offlinePlayerNames
          .slice(0, offlinePlayerCount)
          .map((n, idx) => n.trim() || `Player ${idx + 1}`);
        const activePacks = offlinePlayerCoinPacks.slice(0, offlinePlayerCount);
        onStartOfflineBoard(offlineMode, activeNames, {
          snakesLaddersDifficulty:
            offlineMode === 'SNAKES_LADDERS' ? offlineSlDifficulty : undefined,
          playerCoinPacks: activePacks,
        });
      } else {
        onStartSolo(
          offlineMode,
          soloTicket,
          offlineMode === 'HOUSIE_99' ? offlineHousieView : undefined
        );
      }
      return;
    }

    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setLocalValidationError('Please enter your Display Name first.');
      return;
    }
    saveDisplayName(trimmedName);

    if (activeTab === 'CREATE') {
      onCreateRoom({
        displayName: trimmedName,
        roomName: roomName.trim() || `${trimmedName}'s Table`,
        mode,
        privacy,
        housiePrizeLimits: mode === 'HOUSIE_99' ? housiePrizeLimits : undefined,
        snakesLaddersDifficulty:
          mode === 'SNAKES_LADDERS' ? slDifficulty : undefined,
        coinPack,
      });
    } else {
      const cleanedId = joinRoomId.trim().toUpperCase();
      if (cleanedId.length !== 6) {
        setLocalValidationError('Room ID must be 6 characters.');
        return;
      }
      if (
        connectionPhase === 'NEEDS_ACCESS_KEY' &&
        accessKey.trim().length !== 4
      ) {
        setLocalValidationError('Please enter the 4-digit Access Key.');
        return;
      }
      onJoinRoom({
        displayName: trimmedName,
        roomId: cleanedId,
        roomGuid: joinRoomGuid || undefined,
        accessKey: accessKey.trim() || undefined,
        coinPack,
      });
    }
  };

  const renderDifficultySelector = (
    value: SnakesLaddersDifficulty,
    onChange: (next: SnakesLaddersDifficulty) => void
  ) => (
    <div className="theme-panel rounded-2xl p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs sm:text-sm font-bold theme-text">
          Snakes &amp; Ladders Board Size
        </span>
        <span className="text-[11px] font-semibold theme-accent-text">
          Ladder = Extra Turn
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {DIFFICULTIES.map((diffKey) => {
          const dCfg = SNAKES_LADDERS_CONFIGS[diffKey];
          const selected = value === diffKey;
          return (
            <button
              key={diffKey}
              type="button"
              onClick={() => onChange(diffKey)}
              disabled={isBusy}
              className={`flex min-h-[54px] flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-all ${
                selected ? 'theme-accent-box' : 'theme-input hover:opacity-90'
              }`}
            >
              <span className="font-display text-xs sm:text-sm font-extrabold theme-text">
                {dCfg.label}
              </span>
              <span className="font-mono text-[11px] font-bold theme-accent-text">
                {dCfg.maxTile} Tiles
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <main
      className={`mx-auto w-full max-w-3xl px-4 py-5 sm:px-6 lg:py-8 space-y-5 ${
        bottomDockVisible ? 'pb-28' : ''
      }`}
    >
      <PWAInstallButton variant="banner" />

      <form
        onSubmit={handleSubmit}
        className="glass-surface rounded-3xl p-5 sm:p-8"
      >
        {/* Segmented Tabs: Create vs Join vs Offline Play */}
        <div
          role="tablist"
          aria-label="Play mode"
          className="theme-panel grid grid-cols-3 gap-1.5 rounded-2xl p-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'CREATE'}
            onClick={() => {
              setActiveTab('CREATE');
              setLocalValidationError(null);
              onClearError();
            }}
            className={`min-h-[44px] rounded-xl px-2 sm:px-3 text-xs sm:text-sm font-bold transition-all whitespace-nowrap ${
              activeTab === 'CREATE'
                ? 'theme-cta ds-cta'
                : 'theme-text-muted hover:opacity-85'
            }`}
          >
            Create Room
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'JOIN'}
            onClick={() => {
              setActiveTab('JOIN');
              setLocalValidationError(null);
              onClearError();
            }}
            className={`min-h-[44px] rounded-xl px-2 sm:px-3 text-xs sm:text-sm font-bold transition-all whitespace-nowrap ${
              activeTab === 'JOIN'
                ? 'theme-cta ds-cta'
                : 'theme-text-muted hover:opacity-85'
            }`}
          >
            Join Room
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'SOLO'}
            onClick={() => {
              setActiveTab('SOLO');
              setLocalValidationError(null);
              onClearError();
            }}
            className={`min-h-[44px] rounded-xl px-2 sm:px-3 text-xs sm:text-sm font-bold transition-all whitespace-nowrap ${
              activeTab === 'SOLO'
                ? 'theme-cta ds-cta'
                : 'theme-text-muted hover:opacity-85'
            }`}
          >
            Offline Play
          </button>
        </div>

        {/* Invited via QR / Link Banner */}
        {initialRoomCode && activeTab === 'JOIN' && (
          <div className="theme-accent-box mt-5 rounded-2xl px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-bold">
              <QrCode className="h-4 w-4 shrink-0" />
              <span>Invited to Room {joinRoomId || initialRoomCode}</span>
            </div>
            <p className="mt-1 text-xs theme-text-soft">
              Enter your name below and tap <strong>Join Room</strong> to enter
              the table.
            </p>
          </div>
        )}

        {/* Display Name + Room Name (single row when width permits on Create tab) */}
        {activeTab === 'CREATE' ? (
          <div className="mt-5">
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="display-name"
                  className="block text-sm font-semibold theme-text whitespace-nowrap"
                >
                  Your Display Name
                </label>
                <input
                  id="display-name"
                  type="text"
                  maxLength={24}
                  autoFocus={Boolean(initialRoomCode)}
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value);
                    setLocalValidationError(null);
                  }}
                  placeholder="e.g. Alex, Maya, Sam"
                  disabled={isBusy}
                  className="theme-input mt-2 w-full min-h-[48px] rounded-2xl px-4 text-base focus:outline-none focus:ring-2 focus:ring-emerald-400/50 disabled:opacity-60"
                />
              </div>

              <div>
                <label
                  htmlFor="room-name"
                  className="block text-sm font-semibold theme-text whitespace-nowrap"
                >
                  Room Name
                </label>
                <input
                  id="room-name"
                  type="text"
                  maxLength={36}
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="e.g. Friday Game Night"
                  disabled={isBusy}
                  className="theme-input mt-2 w-full min-h-[48px] rounded-2xl px-4 text-base focus:outline-none focus:ring-2 focus:ring-emerald-400/50 disabled:opacity-60"
                />
              </div>
            </div>
            <p className="mt-1.5 text-[11px] theme-text-muted">
              Each room is automatically assigned a unique backend GUID.
            </p>
          </div>
        ) : activeTab === 'JOIN' ? (
          <div className="mt-5">
            <label
              htmlFor="display-name"
              className="block text-sm font-semibold theme-text whitespace-nowrap"
            >
              Your Display Name
            </label>
            <input
              id="display-name"
              type="text"
              maxLength={24}
              autoFocus={Boolean(initialRoomCode)}
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                setLocalValidationError(null);
              }}
              placeholder="e.g. Alex, Maya, Sam"
              disabled={isBusy}
              className="theme-input mt-2 w-full min-h-[48px] rounded-2xl px-4 text-base focus:outline-none focus:ring-2 focus:ring-emerald-400/50 disabled:opacity-60"
            />
          </div>
        ) : null}

        {activeTab === 'CREATE' ? (
          <div className="mt-6 space-y-5">
            {/* Game Mode Selector (All 5 Games) */}
            <div>
              <span className="block text-sm font-semibold theme-text">
                Select Game Mode
              </span>
              <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {ALL_CREATE_MODES.map((mKey) => {
                  const cfg = MODE_CONFIGS[mKey];
                  const selected = mode === mKey;
                  return (
                    <button
                      key={mKey}
                      type="button"
                      onClick={() => setMode(mKey)}
                      disabled={isBusy}
                      className={`flex flex-col items-start rounded-2xl border p-4 text-left transition-all min-h-[44px] ${
                        mKey === 'CANDY_LAND' ? 'sm:col-span-2' : ''
                      } ${selected ? 'theme-accent-box' : 'theme-panel'}`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="font-display text-base font-bold theme-text">
                          {cfg.shortLabel}
                        </span>
                        <span className="text-xs font-mono font-bold theme-accent-text tabular-nums">
                          {cfg.minPlayers}–{cfg.maxPlayers} players
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed theme-text-muted">
                        {cfg.ticketDescription}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed theme-text-soft">
                        {cfg.turnRuleDescription}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {mode === 'SNAKES_LADDERS' &&
              renderDifficultySelector(slDifficulty, setSlDifficulty)}

            {/* Theme-based board setup + Coin Icon Pack for Board Games */}
            {isBoardGameMode(mode) && (
              <div className="space-y-4">
                <div className="theme-accent-box flex items-center gap-3 rounded-2xl px-4 py-3 text-xs">
                  {mode === 'CANDY_LAND' ? (
                    <Candy className="h-4 w-4 shrink-0" />
                  ) : (
                    <Dices className="h-4 w-4 shrink-0" />
                  )}
                  <span>
                    Theme-based setup active: <strong>{boardSetup.boardTitle}</strong>{' '}
                    — board colors, pieces, cards &amp; sounds adapt to your theme.
                  </span>
                </div>

                <div className="theme-panel rounded-2xl p-4">
                  <CoinPackPicker
                    value={coinPack}
                    onChange={handleSelectCoinPack}
                    title="Your Coin Icon Pack"
                  />
                </div>
              </div>
            )}

            {/* Housie Winning Prizes Selector AT ROOM CREATION */}
            {mode === 'HOUSIE_99' && (
              <div className="theme-panel rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Trophy className="h-4 w-4 theme-secondary-text" />
                    <span className="text-sm font-bold theme-text">
                      Housie Winning Prizes (Up to 5 Each)
                    </span>
                  </div>
                  <span className="font-mono text-xs font-bold theme-accent-text tabular-nums">
                    {totalHousiePrizes}{' '}
                    {totalHousiePrizes === 1 ? 'Prize' : 'Prizes'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: '1 Each', val: 1 },
                    { label: '3 Each', val: 3 },
                    { label: '5 Each (Max)', val: 5 },
                  ].map((preset) => {
                    const active =
                      housiePrizeLimits.FULL_HOUSE === preset.val &&
                      housiePrizeLimits.EARLY_FIVE === preset.val &&
                      housiePrizeLimits.TOP_LINE === preset.val &&
                      housiePrizeLimits.MIDDLE_LINE === preset.val &&
                      housiePrizeLimits.BOTTOM_LINE === preset.val;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => applyPrizePreset(preset.val)}
                        className={`min-h-[40px] rounded-xl border px-2.5 text-xs font-bold transition-all ${
                          active ? 'theme-accent-box' : 'theme-input'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <ul className="space-y-2">
                  {HOUSIE_CREATION_ROWS.map((row) => {
                    const count = housiePrizeLimits[row.key];
                    return (
                      <li
                        key={row.key}
                        className="theme-input flex items-center justify-between gap-3 rounded-xl px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold theme-text truncate">
                            {row.label}
                          </div>
                          <div className="text-[11px] theme-text-muted">
                            {row.hint}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={count <= row.min}
                            onClick={() => stepPrize(row.key, -1, row.min)}
                            aria-label={`Decrease ${row.label}`}
                            className="theme-panel inline-flex h-9 w-9 items-center justify-center rounded-lg disabled:opacity-30"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-6 text-center font-mono text-sm font-extrabold theme-accent-text tabular-nums">
                            {count}
                          </span>
                          <button
                            type="button"
                            disabled={count >= 5}
                            onClick={() => stepPrize(row.key, 1, row.min)}
                            aria-label={`Increase ${row.label}`}
                            className="theme-panel inline-flex h-9 w-9 items-center justify-center rounded-lg disabled:opacity-30"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {/* Room Privacy Selector */}
            <div>
              <span className="block text-sm font-semibold theme-text">
                Room Privacy
              </span>
              <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setPrivacy('PUBLIC')}
                  disabled={isBusy}
                  className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition-all min-h-[44px] ${
                    privacy === 'PUBLIC' ? 'theme-accent-box' : 'theme-panel'
                  }`}
                >
                  <Globe className="mt-0.5 h-5 w-5 shrink-0" />
                  <div>
                    <div className="text-sm font-bold theme-text">
                      Public Room
                    </div>
                    <div className="mt-0.5 text-xs theme-text-muted">
                      One-click shareable invite link, no password.
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPrivacy('PRIVATE')}
                  disabled={isBusy}
                  className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition-all min-h-[44px] ${
                    privacy === 'PRIVATE'
                      ? 'theme-secondary-box'
                      : 'theme-panel'
                  }`}
                >
                  <Lock className="mt-0.5 h-5 w-5 shrink-0" />
                  <div>
                    <div className="text-sm font-bold theme-text">
                      Private Room
                    </div>
                    <div className="mt-0.5 text-xs theme-text-muted">
                      6-character Room ID plus 4-digit Access Key.
                    </div>
                  </div>
                </button>
              </div>
            </div>
          </div>
        ) : activeTab === 'JOIN' ? (
          <div className="mt-6 space-y-5">
            {/* Room ID Input + Scan QR Button */}
            <div>
              <label
                htmlFor="join-room-id"
                className="block text-sm font-semibold theme-text"
              >
                6-Character Room ID
              </label>
              <div className="mt-2 flex items-stretch gap-2.5">
                <input
                  id="join-room-id"
                  type="text"
                  maxLength={6}
                  value={joinRoomId}
                  onChange={(e) => {
                    setJoinRoomId(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')
                    );
                    setJoinRoomGuid('');
                    setLocalValidationError(null);
                    onClearError();
                  }}
                  placeholder="e.g. K7M9P2"
                  disabled={isBusy}
                  className="theme-input min-w-0 flex-1 min-h-[52px] rounded-2xl px-4 font-mono text-xl font-bold tracking-[0.25em] uppercase placeholder:font-sans placeholder:text-base placeholder:font-normal placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-emerald-400/50 disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setLocalValidationError(null);
                    onClearError();
                    setScannerOpen(true);
                  }}
                  className="theme-accent-box inline-flex min-h-[52px] shrink-0 items-center justify-center gap-2 rounded-2xl px-4 text-xs font-bold transition-colors hover:opacity-90 active:scale-[0.98] disabled:opacity-50 whitespace-nowrap"
                >
                  <QrCode className="h-4 w-4" />
                  <span>Scan QR</span>
                </button>
              </div>
            </div>

            {/* Private Access Key prompt or optional field */}
            {connectionPhase === 'NEEDS_ACCESS_KEY' && pendingAuthInfo ? (
              <div className="theme-secondary-box rounded-2xl p-4">
                <div className="flex items-center gap-2 text-sm font-bold">
                  <KeyRound className="h-4 w-4 shrink-0" />
                  <span>
                    {pendingAuthInfo.roomName} requires a 4-digit Access Key
                  </span>
                </div>
                <p className="mt-1 text-xs theme-text-soft">
                  Mode: {MODE_CONFIGS[pendingAuthInfo.mode].shortLabel} · Ask
                  the Host for the secret 4-digit key.
                </p>
                <input
                  id="access-key-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  autoFocus
                  value={accessKey}
                  onChange={(e) => {
                    setAccessKey(e.target.value.replace(/\D/g, ''));
                    setLocalValidationError(null);
                    onClearError();
                  }}
                  placeholder="4-digit key"
                  className="theme-input mt-3 w-full min-h-[48px] rounded-xl px-4 font-mono text-lg font-bold tracking-[0.35em] placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:tracking-normal focus:outline-none"
                />
              </div>
            ) : (
              <div>
                <label
                  htmlFor="optional-access-key"
                  className="flex items-center justify-between text-sm font-semibold theme-text"
                >
                  <span>Access Key</span>
                  <span className="text-xs font-normal theme-text-muted">
                    Only for Private Rooms
                  </span>
                </label>
                <input
                  id="optional-access-key"
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={accessKey}
                  onChange={(e) =>
                    setAccessKey(e.target.value.replace(/\D/g, ''))
                  }
                  placeholder="Optional 4-digit key"
                  disabled={isBusy}
                  className="theme-input mt-2 w-full min-h-[48px] rounded-2xl px-4 font-mono text-base font-semibold tracking-[0.25em] placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-emerald-400/50 disabled:opacity-60"
                />
              </div>
            )}

            {/* Personal Coin Icon Pack for Joining Players */}
            <div className="theme-panel rounded-2xl p-4">
              <CoinPackPicker
                value={coinPack}
                onChange={handleSelectCoinPack}
                title="Your Coin Icon Pack (Board Games)"
                compact
              />
            </div>
          </div>
        ) : (
          /* OFFLINE PLAY (SINGLE-DEVICE PASS & PLAY OR PAPER TICKET) */
          <div className="mt-6 space-y-5">
            <div>
              <span className="block text-sm font-semibold theme-text">
                Choose Offline Mode
              </span>
              <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {ALL_CREATE_MODES.map((mKey) => {
                  const cfg = MODE_CONFIGS[mKey];
                  const selected = offlineMode === mKey;
                  const isBoard = isBoardGameMode(mKey);
                  return (
                    <button
                      key={mKey}
                      type="button"
                      onClick={() => handleOfflineModeChange(mKey)}
                      className={`rounded-2xl border p-3.5 text-left transition-all ${
                        mKey === 'CANDY_LAND' ? 'sm:col-span-2' : ''
                      } ${selected ? 'theme-accent-box' : 'theme-panel'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-sm font-bold theme-text">
                          {cfg.shortLabel}
                        </span>
                        <span className="text-[11px] font-bold theme-accent-text">
                          {isBoard
                            ? '2–4 Pass & Play'
                            : mKey === 'HOUSIE_99'
                            ? 'Ticket / Picker'
                            : 'Paper Ticket'}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] theme-text-muted">
                        {isBoard
                          ? 'Play together on this single phone — no internet needed'
                          : mKey === 'BINGO_25'
                          ? '5×5 grid (1–25)'
                          : '3×9 ticket or 1–99 number picker'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {isBoardGameMode(offlineMode) ? (
              <div className="space-y-4">
                {offlineMode === 'SNAKES_LADDERS' &&
                  renderDifficultySelector(
                    offlineSlDifficulty,
                    setOfflineSlDifficulty
                  )}

                {/* 2-4 Players Single-Device Setup + Per-Player Coin Icon Pack */}
                <div className="theme-panel rounded-2xl p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Smartphone className="h-4 w-4 theme-accent-text" />
                      <span className="text-xs sm:text-sm font-bold theme-text">
                        Single-Phone Multiplayer (2–4 Players)
                      </span>
                    </div>
                    <span className="text-[11px] theme-text-muted">
                      Tap coin badge to pick icon pack
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {[2, 3, 4].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setOfflinePlayerCount(cnt)}
                        className={`min-h-[42px] rounded-xl border text-xs font-bold transition-all ${
                          offlinePlayerCount === cnt
                            ? 'theme-accent-box'
                            : 'theme-input'
                        }`}
                      >
                        {cnt} Players
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {Array.from({ length: offlinePlayerCount }, (_, idx) => {
                      const seatIdx =
                        previewSeatMap[previewOfflinePlayers[idx]?.id] ?? idx;
                      const seat = boardSetup.seats[seatIdx % 4];
                      const pPack = offlinePlayerCoinPacks[idx] ?? 'ROYALTY';
                      const isEditingPack = editingOfflinePackIdx === idx;
                      return (
                        <div key={idx} className="space-y-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingOfflinePackIdx((cur) =>
                                  cur === idx ? null : idx
                                )
                              }
                              title={`${getCoinPackDef(pPack).label} icon pack — tap to change`}
                              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 shadow transition-transform active:scale-95 ${
                                isEditingPack ? 'ring-2 ring-white' : ''
                              }`}
                              style={{
                                backgroundColor: seat.fill,
                                borderColor: seat.border,
                                color: seat.text,
                              }}
                            >
                              <CoinGlyph
                                packId={pPack}
                                slotIndex={seatIdx}
                                fallbackText={`P${idx + 1}`}
                                iconClassName="h-4 w-4"
                              />
                            </button>
                            <input
                              type="text"
                              maxLength={20}
                              value={offlinePlayerNames[idx]}
                              onChange={(e) => {
                                const next = [...offlinePlayerNames];
                                next[idx] = e.target.value;
                                setOfflinePlayerNames(next);
                              }}
                              placeholder={`Player ${idx + 1}`}
                              aria-label={`Player ${idx + 1} name`}
                              className="theme-input min-w-0 flex-1 min-h-[44px] rounded-xl px-3 text-sm font-semibold focus:outline-none"
                            />
                          </div>

                          {isEditingPack && (
                            <div className="theme-input rounded-2xl p-2.5 space-y-1.5">
                              <div className="text-[11px] font-bold theme-text">
                                {offlinePlayerNames[idx]?.trim() ||
                                  `Player ${idx + 1}`}
                                &apos;s Coin Pack
                              </div>
                              <div className="grid grid-cols-3 gap-1.5">
                                {COIN_ICON_PACKS.map((pk) => {
                                  const sel = pk.id === pPack;
                                  return (
                                    <button
                                      key={pk.id}
                                      type="button"
                                      onClick={() => {
                                        const next = [...offlinePlayerCoinPacks];
                                        next[idx] = pk.id;
                                        setOfflinePlayerCoinPacks(next);
                                        setEditingOfflinePackIdx(null);
                                      }}
                                      className={`flex min-h-[34px] items-center justify-center gap-1 rounded-xl border px-2 text-[11px] font-bold ${
                                        sel ? 'theme-accent-box' : 'theme-panel'
                                      }`}
                                    >
                                      <CoinGlyph
                                        packId={pk.id}
                                        slotIndex={seatIdx}
                                        fallbackText={String(idx + 1)}
                                        iconClassName="h-3 w-3"
                                      />
                                      <span className="truncate">{pk.label}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Live Theme Board Preview */}
                <div className="theme-panel rounded-2xl p-4">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold theme-text">
                      {boardSetup.boardTitle} Preview
                    </span>
                    <span className="text-[11px] theme-accent-text font-semibold">
                      Matches your active theme
                    </span>
                  </div>
                  {offlineMode === 'SNAKES_LADDERS' ? (
                    <SnakesLaddersBoard
                      players={previewOfflinePlayers}
                      state={previewSlState}
                      activeTurnPlayerId={null}
                      myPlayerId={null}
                      theme={theme}
                      customTheme={customTheme}
                      previewMode
                    />
                  ) : offlineMode === 'CANDY_LAND' ? (
                    <CandyLandBoard
                      players={previewOfflinePlayers}
                      state={previewCandyState}
                      activeTurnPlayerId={null}
                      myPlayerId={null}
                      theme={theme}
                      customTheme={customTheme}
                      previewMode
                    />
                  ) : (
                    <LudoBoard
                      players={previewOfflinePlayers}
                      state={previewLudoState}
                      activeTurnPlayerId={null}
                      myPlayerId={null}
                      theme={theme}
                      customTheme={customTheme}
                      previewMode
                    />
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {offlineMode === 'HOUSIE_99' && (
                  <div className="theme-panel rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs sm:text-sm font-bold theme-text">
                        Offline Housie Mode
                      </span>
                      <span className="text-[11px] font-semibold theme-accent-text">
                        No internet needed
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          {
                            id: 'TICKET' as const,
                            label: 'Paper Ticket',
                            sub: 'Mark 3×9 card',
                          },
                          {
                            id: 'CALLER' as const,
                            label: 'Number Picker',
                            sub: 'Call 1–99',
                          },
                          {
                            id: 'BOTH' as const,
                            label: 'Picker + Ticket',
                            sub: 'Host & play',
                          },
                        ] as const
                      ).map((opt) => {
                        const selected = offlineHousieView === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setOfflineHousieView(opt.id)}
                            className={`flex min-h-[56px] flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-all ${
                              selected
                                ? 'theme-accent-box'
                                : 'theme-input hover:opacity-90'
                            }`}
                          >
                            <span className="font-display text-xs font-extrabold theme-text">
                              {opt.label}
                            </span>
                            <span className="text-[10px] font-semibold theme-text-muted">
                              {opt.sub}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {offlineMode === 'HOUSIE_99' &&
                offlineHousieView === 'CALLER' ? (
                  <div className="theme-panel rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Grid3X3 className="h-4 w-4 theme-accent-text" />
                        <span className="text-xs font-bold theme-text">
                          Offline 1–99 Number Picker Preview
                        </span>
                      </div>
                      <span className="font-mono text-[11px] font-bold theme-accent-text">
                        99 Numbers
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed theme-text-muted">
                      Draw random numbers 1–99, turn on Auto-Draw (5s / 8s / 12s)
                      with optional voice callout, or tap any number directly on
                      the 1–99 master board to mark &amp; call it out loud.
                    </p>
                    <div className="grid grid-cols-10 gap-1 rounded-xl theme-input p-2.5">
                      {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => {
                        const demoPicked = n === 7 || n === 14 || n === 19;
                        return (
                          <div
                            key={n}
                            className={`flex aspect-square items-center justify-center rounded-md border font-mono text-[10px] font-bold ${
                              demoPicked
                                ? 'theme-accent-box'
                                : 'theme-panel opacity-75'
                            }`}
                          >
                            {n}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="theme-panel rounded-2xl p-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold theme-text">
                        {offlineMode === 'HOUSIE_99' &&
                        offlineHousieView === 'BOTH'
                          ? 'Ticket Preview (+ 1–99 Picker)'
                          : 'Ticket Preview'}
                      </span>
                      <button
                        type="button"
                        onClick={handleShuffleSoloTicket}
                        className="theme-input inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold hover:opacity-85"
                      >
                        <Shuffle className="h-3.5 w-3.5 theme-accent-text" />
                        <span>Shuffle New Ticket</span>
                      </button>
                    </div>

                    {offlineMode === 'BINGO_25' ? (
                      <BingoTicket
                        ticket={soloTicket as BingoTicketType}
                        calledSet={new Set()}
                        daubedSet={new Set()}
                        winningCellKeys={new Set()}
                        currentNumber={null}
                        previewMode
                        onCellTap={() => {}}
                      />
                    ) : (
                      <HousieTicket
                        ticket={soloTicket as HousieTicketType}
                        calledSet={new Set()}
                        daubedSet={new Set()}
                        winningCellKeys={new Set()}
                        currentNumber={null}
                        previewMode
                        onCellTap={() => {}}
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Error Alert */}
        {shownError && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-2xl border border-rose-500/45 bg-rose-500/15 px-4 py-3 text-sm font-medium text-rose-500"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{shownError}</span>
          </div>
        )}

        {/* Primary CTA */}
        <button
          type="submit"
          disabled={isBusy}
          className="theme-cta ds-cta mt-6 flex w-full min-h-[52px] items-center justify-center gap-2.5 rounded-2xl px-6 py-3.5 text-base font-bold transition-all hover:brightness-105 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-65"
        >
          {isBusy ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>
                {connectionPhase === 'CREATING_ROOM'
                  ? 'Creating Room…'
                  : 'Joining Room…'}
              </span>
            </>
          ) : activeTab === 'CREATE' ? (
            <>
              <Users className="h-5 w-5" />
              <span>Create Room</span>
              <ArrowRight className="h-5 w-5" />
            </>
          ) : activeTab === 'JOIN' ? (
            <>
              <span>
                {connectionPhase === 'NEEDS_ACCESS_KEY'
                  ? 'Check Key & Join'
                  : 'Join Room'}
              </span>
              <ArrowRight className="h-5 w-5" />
            </>
          ) : isBoardGameMode(offlineMode) ? (
            <>
              {offlineMode === 'CANDY_LAND' ? (
                <Candy className="h-5 w-5" />
              ) : (
                <Dices className="h-5 w-5" />
              )}
              <span>
                Start Pass &amp; Play ({offlinePlayerCount} Players)
              </span>
              <ArrowRight className="h-5 w-5" />
            </>
          ) : offlineMode === 'HOUSIE_99' && offlineHousieView === 'CALLER' ? (
            <>
              <Grid3X3 className="h-5 w-5" />
              <span>Open Number Picker (1–99)</span>
              <ArrowRight className="h-5 w-5" />
            </>
          ) : offlineMode === 'HOUSIE_99' && offlineHousieView === 'BOTH' ? (
            <>
              <Grid3X3 className="h-5 w-5" />
              <span>Open Picker &amp; Ticket</span>
              <ArrowRight className="h-5 w-5" />
            </>
          ) : (
            <>
              <Ticket className="h-5 w-5" />
              <span>Play with This Ticket</span>
              <ArrowRight className="h-5 w-5" />
            </>
          )}
        </button>
      </form>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetectedRoomId={(scannedId, scannedGuid) => {
          setJoinRoomId(scannedId);
          setJoinRoomGuid(scannedGuid || '');
          setActiveTab('JOIN');
          setLocalValidationError(null);
          onClearError();
          const trimmedName = displayName.trim();
          if (trimmedName) {
            saveDisplayName(trimmedName);
            onJoinRoom({
              displayName: trimmedName,
              roomId: scannedId,
              roomGuid: scannedGuid || undefined,
              accessKey: accessKey.trim() || undefined,
              coinPack,
            });
          } else {
            setLocalValidationError(
              `Room ${scannedId} scanned! Enter your name above and tap Join Room.`
            );
          }
        }}
      />
    </main>
  );
}
