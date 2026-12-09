import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Peer, { DataConnection } from 'peerjs';
import confetti from 'canvas-confetti';
import {
  ClientMessage,
  CoinIconPackId,
  ConnectionPhase,
  DEFAULT_HOUSIE_PRIZE_LIMITS,
  GameMode,
  GameTicket,
  HostMessage,
  HousiePatternId,
  HousiePrizeLimits,
  MODE_CONFIGS,
  PATTERN_LABELS,
  PatternId,
  PlayerInfo,
  PublicRoomState,
  RoomPrivacy,
  SharedThemePayload,
  SnakesLaddersDifficulty,
  WinnerRecord,
} from '../types/game';
import {
  CustomThemeConfig,
  DEFAULT_CUSTOM_THEME,
  isValidHexColor,
} from '../types/theme';
import {
  cryptoRandomInt,
  drawCryptoRandomNumber,
  generateAccessKey,
  generateRoomGuid,
  generateRoomId,
  generateTicketForMode,
  getTicketNumbers,
  isTicketValidForMode,
  toPeerId,
  verifyWinClaim,
} from '../utils/tickets';
import {
  CANDY_LAND_LANDMARKS,
  CANDY_LAND_LICORICE_TILES,
  CANDY_LAND_SHORTCUTS,
  CANDY_LAND_TOTAL_TILES,
  LUDO_SAFE_TRACK_INDICES,
  SNAKES_LADDERS_CONFIGS,
  createInitialCandyLandState,
  createInitialLudoState,
  createInitialSnakesLaddersState,
  drawRandomCandyCard,
  findNextCandyColorTile,
  getLudoGlobalTrackIndex,
  getValidLudoTokenIndices,
} from '../utils/boardGames';
import {
  getSavedCoinPack,
  isValidCoinPackId,
  saveCoinPack,
} from '../utils/coinPacks';
import { soundEngine } from '../utils/sound';

function isTicketMode(mode: GameMode): boolean {
  return mode === 'BINGO_25' || mode === 'HOUSIE_99';
}

const PEER_CONFIG = {
  debug: 0,
  pingInterval: 5000,
  config: {
    iceCandidatePoolSize: 4,
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ],
  },
};

// True when the build was given a TURN relay (see docs/webrtc-connectivity.md).
const HAS_TURN_CONFIG = Boolean(
  (import.meta.env as { VITE_TURN_SERVERS?: string }).VITE_TURN_SERVERS?.trim()
);

function iceFailureMessage(roomId: string): string {
  return HAS_TURN_CONFIG
    ? `Could not connect to room ${roomId} even through the relay. The relay may be over its limit, or the Host may have closed the room. Ask the Host to tap Reconnect.`
    : `Could not reach room ${roomId}. No relay server is set up, so a mobile network or firewall may be blocking the direct connection. Try the same Wi-Fi as the Host.`;
}

// Logs only the candidate type (relay, srflx, host, prflx), never an IP address.
async function logSelectedCandidateType(
  pc: RTCPeerConnection | undefined
): Promise<void> {
  if (!pc) return;
  try {
    const reports: Record<string, unknown>[] = [];
    (await pc.getStats()).forEach((report) => {
      reports.push(report as unknown as Record<string, unknown>);
    });
    const pair = reports.find(
      (r) =>
        r.type === 'candidate-pair' &&
        r.state === 'succeeded' &&
        r.nominated === true
    );
    const local = reports.find((r) => r.id === pair?.localCandidateId);
    const type =
      typeof local?.candidateType === 'string' ? local.candidateType : 'unknown';
    console.info('[webrtc] selected candidate type:', type);
  } catch {
    // Stats are only for diagnostics; ignore failures.
  }
}

export type SignalingStatus = 'connected' | 'reconnecting' | 'offline';

export interface ToastItem {
  id: string;
  message: string;
  variant: 'info' | 'success' | 'error';
}

function getOrCreateClientToken(): string {
  const key = 'velvetcall_client_token';
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, token);
    return token;
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function usePeerRoom() {
  const [connectionPhase, setConnectionPhase] = useState<ConnectionPhase>('IDLE');
  const [roomState, setRoomState] = useState<PublicRoomState | null>(null);
  const [myPlayerId, setMyPlayerId] = useState<string | null>(null);
  const [myTicket, setMyTicket] = useState<GameTicket | null>(null);
  const [daubedNumbers, setDaubedNumbers] = useState<number[]>([]);
  const [autoDaub, setAutoDaub] = useState<boolean>(false);
  const [hostAccessKey, setHostAccessKey] = useState<string | null>(null);
  const [pendingAuthInfo, setPendingAuthInfo] = useState<{
    roomId: string;
    roomName: string;
    mode: GameMode;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [latestWinnerBanner, setLatestWinnerBanner] = useState<WinnerRecord | null>(null);
  const [sharedRoomThemes, setSharedRoomThemes] = useState<SharedThemePayload[]>([]);
  const [signalingStatus, setSignalingStatus] = useState<SignalingStatus>('connected');

  // Refs for authoritative Host operations
  const peerRef = useRef<Peer | null>(null);
  const isHostRef = useRef<boolean>(false);
  const hostConnRef = useRef<DataConnection | null>(null); // client -> host
  const clientConnsRef = useRef<Map<string, DataConnection>>(new Map()); // playerId -> conn
  const tokenToPlayerIdRef = useRef<Map<string, string>>(new Map()); // clientToken -> playerId
  const ticketsByPlayerIdRef = useRef<Map<string, GameTicket>>(new Map());
  const stateRef = useRef<PublicRoomState | null>(null);
  const secretKeyRef = useRef<string | null>(null);
  const prevWinnersCountRef = useRef<number>(0);
  const prevCallCountRef = useRef<number>(0);
  const prevTurnPlayerRef = useRef<string | null>(null);
  const prevBoardCueKeyRef = useRef<string>('');
  const clientTokenRef = useRef<string>(getOrCreateClientToken());
  const pendingPickedDaubRef = useRef<Set<number>>(new Set());
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const intentionalLeaveRef = useRef<boolean>(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const lastJoinParamsRef = useRef<{
    displayName: string;
    roomId: string;
    roomGuid?: string;
    accessKey?: string;
    coinPack?: CoinIconPackId;
  } | null>(null);
  const clientReconnectAttemptedRef = useRef<boolean>(false);

  const pushToast = useCallback(
    (message: string, variant: 'info' | 'success' | 'error' = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  const fireVictoryCelebration = useCallback(() => {
    soundEngine.playWin();
    try {
      confetti({
        particleCount: 90,
        spread: 75,
        origin: { y: 0.62 },
        colors: ['#10B981', '#F59E0B', '#FB7185', '#38BDF8', '#F8FAFC'],
      });
      setTimeout(() => {
        confetti({
          particleCount: 55,
          angle: 60,
          spread: 55,
          origin: { x: 0.1, y: 0.7 },
          colors: ['#10B981', '#F59E0B', '#FB7185'],
        });
        confetti({
          particleCount: 55,
          angle: 120,
          spread: 55,
          origin: { x: 0.9, y: 0.7 },
          colors: ['#10B981', '#F59E0B', '#FB7185'],
        });
      }, 220);
    } catch {
      // Ignore confetti errors in headless contexts
    }
  }, []);

  const broadcastState = useCallback((nextState: PublicRoomState) => {
    stateRef.current = nextState;
    setRoomState(nextState);
    const msg: HostMessage = { type: 'STATE_SYNC', state: nextState };
    clientConnsRef.current.forEach((conn) => {
      if (conn.open) {
        conn.send(msg);
      }
    });
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    if (wakeLockRef.current) {
      try {
        wakeLockRef.current.release().catch(() => {});
      } catch {}
      wakeLockRef.current = null;
    }
  }, []);

  const requestWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: {
          request: (type: 'screen') => Promise<{ release: () => Promise<void> }>;
        };
      };
      if (nav.wakeLock && !wakeLockRef.current) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      }
    } catch {
      // WakeLock not supported or denied (safe to ignore)
    }
  }, []);

  const destroyPeer = useCallback(() => {
    clearReconnectTimer();
    reconnectAttemptsRef.current = 0;

    if (hostConnRef.current) {
      try {
        hostConnRef.current.close();
      } catch {}
      hostConnRef.current = null;
    }
    clientConnsRef.current.forEach((conn) => {
      try {
        conn.close();
      } catch {}
    });
    clientConnsRef.current.clear();
    tokenToPlayerIdRef.current.clear();
    ticketsByPlayerIdRef.current.clear();

    if (peerRef.current) {
      try {
        peerRef.current.destroy();
      } catch {}
      peerRef.current = null;
    }
  }, [clearReconnectTimer]);

  const leaveRoom = useCallback(() => {
    intentionalLeaveRef.current = true;
    lastJoinParamsRef.current = null;
    clientReconnectAttemptedRef.current = false;
    releaseWakeLock();
    destroyPeer();
    isHostRef.current = false;
    stateRef.current = null;
    secretKeyRef.current = null;
    prevWinnersCountRef.current = 0;
    prevCallCountRef.current = 0;
    prevTurnPlayerRef.current = null;
    prevBoardCueKeyRef.current = '';
    setRoomState(null);
    setMyPlayerId(null);
    setMyTicket(null);
    setDaubedNumbers([]);
    setAutoDaub(false);
    setHostAccessKey(null);
    setPendingAuthInfo(null);
    setErrorMessage(null);
    setLatestWinnerBanner(null);
    setSharedRoomThemes([]);
    setSignalingStatus('connected');
    setConnectionPhase('IDLE');

    // Clean ?room= and ?guid= params from URL without reloading
    try {
      const url = new URL(window.location.href);
      let changed = false;
      if (url.searchParams.has('room')) {
        url.searchParams.delete('room');
        changed = true;
      }
      if (url.searchParams.has('guid')) {
        url.searchParams.delete('guid');
        changed = true;
      }
      if (changed) {
        window.history.replaceState({}, '', url.toString());
      }
    } catch {}
  }, [destroyPeer, releaseWakeLock]);

  useEffect(() => {
    return () => {
      releaseWakeLock();
      destroyPeer();
    };
  }, [destroyPeer, releaseWakeLock]);

  // Trigger audio cues & winner confetti when synced state changes
  useEffect(() => {
    if (!roomState) return;

    if (
      isTicketMode(roomState.mode) &&
      roomState.calledNumbers.length > prevCallCountRef.current
    ) {
      soundEngine.playCall();
    }
    prevCallCountRef.current = roomState.calledNumbers.length;

    if (roomState.phase === 'PLAYING' && roomState.mode === 'SNAKES_LADDERS' && roomState.snakesLaddersState) {
      const sl = roomState.snakesLaddersState;
      const cueKey = `SL-${roomState.roundNumber}-${roomState.turnIndex}-${sl.lastActorId}-${sl.lastDice}-${sl.lastEventKind}`;
      if (roomState.turnIndex > 0 && cueKey !== prevBoardCueKeyRef.current) {
        prevBoardCueKeyRef.current = cueKey;
        soundEngine.playDiceRoll();
        if (sl.lastEventKind === 'LADDER') {
          setTimeout(() => soundEngine.playLadderClimb(), 180);
        } else if (sl.lastEventKind === 'SNAKE') {
          setTimeout(() => soundEngine.playSnakeSlide(), 180);
        }
      }
    } else if (roomState.phase === 'PLAYING' && roomState.mode === 'LUDO' && roomState.ludoState) {
      const ld = roomState.ludoState;
      const cueKey = `LD-${roomState.roundNumber}-${roomState.turnIndex}-${ld.lastActorId}-${ld.lastDice}-${ld.lastEventKind}`;
      if (roomState.turnIndex > 0 && cueKey !== prevBoardCueKeyRef.current) {
        prevBoardCueKeyRef.current = cueKey;
        if (ld.lastEventKind === 'CAPTURE') {
          soundEngine.playCapture();
        } else if (ld.lastEventKind === 'HOME') {
          soundEngine.playLadderClimb();
        } else if (ld.lastEventKind === 'DEPLOY' || ld.lastEventKind === 'MOVE') {
          soundEngine.playDaub();
        } else if (ld.lastEventKind === 'ROLL' || ld.lastEventKind === 'PASS') {
          soundEngine.playDiceRoll();
        }
      }
    } else if (roomState.phase === 'PLAYING' && roomState.mode === 'CANDY_LAND' && roomState.candyLandState) {
      const cl = roomState.candyLandState;
      const cueKey = `CL-${roomState.roundNumber}-${roomState.turnIndex}-${cl.lastCard?.id ?? ''}-${cl.lastEventKind}`;
      if (roomState.turnIndex > 0 && cueKey !== prevBoardCueKeyRef.current) {
        prevBoardCueKeyRef.current = cueKey;
        if (cl.lastEventKind === 'SHORTCUT' || cl.lastEventKind === 'LANDMARK') {
          soundEngine.playLadderClimb();
        } else if (cl.lastEventKind === 'LICORICE' || cl.lastEventKind === 'SKIP') {
          soundEngine.playSnakeSlide();
        } else {
          soundEngine.playDaub();
        }
      }
    }

    if (
      roomState.phase === 'PLAYING' &&
      roomState.mode !== 'HOUSIE_99' &&
      roomState.activeTurnPlayerId === myPlayerId &&
      prevTurnPlayerRef.current !== myPlayerId
    ) {
      soundEngine.playTurnCue();
    }
    prevTurnPlayerRef.current = roomState.activeTurnPlayerId;

    if (roomState.winners.length > prevWinnersCountRef.current) {
      const newest = roomState.winners[roomState.winners.length - 1];
      setLatestWinnerBanner(newest);
      fireVictoryCelebration();
    } else if (roomState.winners.length === 0) {
      setLatestWinnerBanner(null);
    }
    prevWinnersCountRef.current = roomState.winners.length;
  }, [roomState, myPlayerId, fireVictoryCelebration]);

  // Auto-Daub synchronization whenever calledNumbers or autoDaub changes
  useEffect(() => {
    if (!roomState || !myTicket || roomState.phase === 'LOBBY') return;

    // Daub numbers the player just picked directly on their Bingo 25 ticket
    if (pendingPickedDaubRef.current.size > 0) {
      const confirmedPicks: number[] = [];
      pendingPickedDaubRef.current.forEach((n) => {
        if (roomState.calledNumbers.includes(n)) {
          confirmedPicks.push(n);
          pendingPickedDaubRef.current.delete(n);
        }
      });
      if (confirmedPicks.length > 0) {
        soundEngine.playDaub();
        setDaubedNumbers((prev) => {
          const merged = new Set(prev);
          confirmedPicks.forEach((n) => merged.add(n));
          return Array.from(merged);
        });
      }
    }

    if (!autoDaub) return;
    const ticketNumSet = new Set(getTicketNumbers(myTicket));
    const calledOnTicket = roomState.calledNumbers.filter((n) => ticketNumSet.has(n));
    setDaubedNumbers((prev) => {
      const merged = new Set(prev);
      let changed = false;
      for (const n of calledOnTicket) {
        if (!merged.has(n)) {
          merged.add(n);
          changed = true;
        }
      }
      return changed ? Array.from(merged) : prev;
    });
  }, [autoDaub, roomState, myTicket]);

  // Sync local daub count to Host so player roster reflects live progress
  const lastSentDaubCountRef = useRef<number>(0);
  useEffect(() => {
    if (!roomState || !myPlayerId || roomState.phase === 'LOBBY' || !isTicketMode(roomState.mode)) {
      lastSentDaubCountRef.current = 0;
      return;
    }
    if (daubedNumbers.length === lastSentDaubCountRef.current) return;
    lastSentDaubCountRef.current = daubedNumbers.length;

    if (isHostRef.current && stateRef.current) {
      const nextPlayers = stateRef.current.players.map((p) =>
        p.id === myPlayerId ? { ...p, daubCount: daubedNumbers.length } : p
      );
      broadcastState({ ...stateRef.current, players: nextPlayers });
    } else if (hostConnRef.current?.open) {
      const msg: ClientMessage = {
        type: 'UPDATE_DAUB_COUNT',
        daubCount: daubedNumbers.length,
      };
      hostConnRef.current.send(msg);
    }
  }, [daubedNumbers.length, myPlayerId, roomState, broadcastState]);

  // Host: Process authoritative actions
  const hostHandlePickOrDraw = useCallback(
    (num: number, actorPlayerId?: string) => {
      const cur = stateRef.current;
      if (!cur || cur.phase !== 'PLAYING') return;
      const cfg = MODE_CONFIGS[cur.mode];
      if (num < 1 || num > cfg.maxNumber || cur.calledNumbers.includes(num)) return;

      if (cur.mode === 'BINGO_25') {
        if (actorPlayerId && cur.activeTurnPlayerId !== actorPlayerId) return;
        const connectedPlayers = cur.players.filter((p) => p.connected);
        if (connectedPlayers.length === 0) return;

        const currentIdxInConnected = connectedPlayers.findIndex(
          (p) => p.id === cur.activeTurnPlayerId
        );
        const nextConnectedIdx =
          currentIdxInConnected >= 0
            ? (currentIdxInConnected + 1) % connectedPlayers.length
            : 0;
        const nextTurnPlayer = connectedPlayers[nextConnectedIdx];

        const nextState: PublicRoomState = {
          ...cur,
          calledNumbers: [...cur.calledNumbers, num],
          currentNumber: num,
          turnIndex: cur.turnIndex + 1,
          activeTurnPlayerId: nextTurnPlayer.id,
        };
        broadcastState(nextState);
      } else {
        const nextState: PublicRoomState = {
          ...cur,
          calledNumbers: [...cur.calledNumbers, num],
          currentNumber: num,
        };
        broadcastState(nextState);
      }
    },
    [broadcastState]
  );

  const hostHandleClaimWin = useCallback(
    (
      playerId: string,
      pattern: PatternId,
      daubedList: number[],
      replyConn?: DataConnection
    ) => {
      const cur = stateRef.current;
      if (!cur || cur.phase !== 'PLAYING') return;

      const player = cur.players.find((p) => p.id === playerId);
      const ticket = ticketsByPlayerIdRef.current.get(playerId);
      if (!player || !ticket) return;

      const sendReject = (reason: string) => {
        if (replyConn?.open) {
          replyConn.send({ type: 'WIN_REJECTED', reason } satisfies HostMessage);
        } else {
          pushToast(reason, 'error');
        }
      };

      const limit =
        cur.mode === 'HOUSIE_99'
          ? cur.housiePrizeLimits?.[pattern as HousiePatternId] ?? 0
          : 1;

      if (limit <= 0) {
        sendReject(`${PATTERN_LABELS[pattern]} is not enabled for this round.`);
        return;
      }

      const claimsForPattern = cur.winners.filter((w) => w.pattern === pattern);

      if (claimsForPattern.some((w) => w.playerId === playerId)) {
        sendReject(`You already claimed ${PATTERN_LABELS[pattern]} this round.`);
        return;
      }

      if (claimsForPattern.length >= limit) {
        sendReject(
          limit === 1
            ? `${PATTERN_LABELS[pattern]} has already been claimed this round.`
            : `All ${limit} ${PATTERN_LABELS[pattern]} prizes have already been claimed.`
        );
        return;
      }

      const valid = verifyWinClaim(
        cur.mode,
        ticket,
        pattern,
        cur.calledNumbers,
        daubedList
      );

      if (!valid) {
        sendReject(
          `Cannot claim yet: ${PATTERN_LABELS[pattern]} isn't finished with called numbers.`
        );
        return;
      }

      const claimIndex = claimsForPattern.length + 1;
      const patternLabel =
        limit > 1
          ? `${PATTERN_LABELS[pattern]} (#${claimIndex})`
          : PATTERN_LABELS[pattern];

      const record: WinnerRecord = {
        id: `${Date.now()}-${playerId}-${pattern}`,
        playerId,
        playerName: player.name,
        pattern,
        patternLabel,
        claimedAt: Date.now(),
        callCountAtWin: cur.calledNumbers.length,
      };

      const nextWinners = [...cur.winners, record];

      let shouldFinish = false;
      if (cur.mode === 'BINGO_25') {
        shouldFinish = pattern === 'FULL_HOUSE';
      } else {
        const limits = cur.housiePrizeLimits ?? DEFAULT_HOUSIE_PRIZE_LIMITS;
        const playerCount = Math.max(1, cur.players.length);
        const houseCap = Math.min(limits.FULL_HOUSE, playerCount);
        const fullHouseCount = nextWinners.filter(
          (w) => w.pattern === 'FULL_HOUSE'
        ).length;
        const allHousesClaimed = houseCap > 0 && fullHouseCount >= houseCap;

        const housieKeys: HousiePatternId[] = [
          'EARLY_FIVE',
          'TOP_LINE',
          'MIDDLE_LINE',
          'BOTTOM_LINE',
          'FULL_HOUSE',
        ];
        const allEnabledClaimed = housieKeys.every((key) => {
          const cap = Math.min(limits[key] ?? 0, playerCount);
          return nextWinners.filter((w) => w.pattern === key).length >= cap;
        });

        shouldFinish = allHousesClaimed || allEnabledClaimed;
      }

      const nextState: PublicRoomState = {
        ...cur,
        winners: nextWinners,
        phase: shouldFinish ? 'FINISHED' : cur.phase,
        autoDrawIntervalSec: shouldFinish ? 0 : cur.autoDrawIntervalSec,
      };
      broadcastState(nextState);
    },
    [broadcastState, pushToast]
  );

  const hostHandleShareTheme = useCallback(
    (senderId: string, rawTheme: SharedThemePayload['theme']) => {
      const cur = stateRef.current;
      if (!cur) return;
      const sender = cur.players.find((p) => p.id === senderId);
      if (!sender) return;

      const cleanTheme: SharedThemePayload['theme'] = {
        name: (rawTheme.name || 'Shared Theme').trim().slice(0, 20) || 'Shared Theme',
        isLight: Boolean(rawTheme.isLight),
        backgroundColor: isValidHexColor(rawTheme.backgroundColor)
          ? rawTheme.backgroundColor
          : DEFAULT_CUSTOM_THEME.backgroundColor,
        accentColor: isValidHexColor(rawTheme.accentColor)
          ? rawTheme.accentColor
          : DEFAULT_CUSTOM_THEME.accentColor,
        secondaryColor: isValidHexColor(rawTheme.secondaryColor)
          ? rawTheme.secondaryColor
          : DEFAULT_CUSTOM_THEME.secondaryColor,
        imageDataUrl:
          typeof rawTheme.imageDataUrl === 'string' &&
          rawTheme.imageDataUrl.startsWith('data:image/') &&
          rawTheme.imageDataUrl.length <= 600_000
            ? rawTheme.imageDataUrl
            : null,
      };

      const shared: SharedThemePayload = {
        id: `${senderId}-${Date.now()}`,
        senderId,
        senderName: sender.name,
        theme: cleanTheme,
        sharedAt: Date.now(),
      };

      setSharedRoomThemes((prev) => [
        shared,
        ...prev.filter((item) => item.senderId !== senderId),
      ].slice(0, 10));

      const msg: HostMessage = { type: 'THEME_SHARED', shared };
      clientConnsRef.current.forEach((conn) => {
        if (conn.open) {
          conn.send(msg);
        }
      });

      if (senderId !== cur.hostId) {
        pushToast(
          `${sender.name} shared theme "${cleanTheme.name}"! Open Themes menu to apply.`,
          'info'
        );
      }
    },
    [pushToast]
  );

  const getNextConnectedPlayerId = useCallback(
    (players: PlayerInfo[], currentId: string | null): string | null => {
      const connected = players.filter((p) => p.connected);
      if (connected.length === 0) return null;
      const idx = connected.findIndex((p) => p.id === currentId);
      return idx >= 0
        ? connected[(idx + 1) % connected.length].id
        : connected[0].id;
    },
    []
  );

  const hostHandleRollBoardDice = useCallback(
    (actorPlayerId: string) => {
      const cur = stateRef.current;
      if (!cur || cur.phase !== 'PLAYING' || cur.activeTurnPlayerId !== actorPlayerId) {
        return;
      }
      const actor = cur.players.find((p) => p.id === actorPlayerId);
      if (!actor) return;

      const dice = cryptoRandomInt(1, 6);

      if (cur.mode === 'SNAKES_LADDERS') {
        const sl = cur.snakesLaddersState;
        if (!sl) return;
        const diffCfg =
          SNAKES_LADDERS_CONFIGS[sl.difficulty ?? 'EASY'] ??
          SNAKES_LADDERS_CONFIGS.EASY;
        const maxTile = sl.maxTile || diffCfg.maxTile;
        const currentPos = sl.positions[actorPlayerId] ?? 0;

        if (dice === 6 && sl.consecutiveSixes >= 2) {
          const nextTurnId = getNextConnectedPlayerId(cur.players, actorPlayerId);
          broadcastState({
            ...cur,
            turnIndex: cur.turnIndex + 1,
            activeTurnPlayerId: nextTurnId,
            snakesLaddersState: {
              ...sl,
              lastDice: 6,
              lastActorId: actorPlayerId,
              lastEventKind: 'BOUNCE',
              lastEventText: `${actor.name} rolled a 3rd 6 in a row — turn passed!`,
              consecutiveSixes: 0,
            },
          });
          return;
        }

        const candidatePos = currentPos + dice;
        if (candidatePos > maxTile) {
          const nextTurnId = getNextConnectedPlayerId(cur.players, actorPlayerId);
          broadcastState({
            ...cur,
            turnIndex: cur.turnIndex + 1,
            activeTurnPlayerId: nextTurnId,
            snakesLaddersState: {
              ...sl,
              lastDice: dice,
              lastActorId: actorPlayerId,
              lastEventKind: 'BOUNCE',
              lastEventText: `${actor.name} rolled ${dice} — needs exact ${maxTile - currentPos} to finish.`,
              consecutiveSixes: 0,
            },
          });
          return;
        }

        const ladder = diffCfg.ladders.find((l) => l.from === candidatePos);
        const snake = diffCfg.snakes.find((s) => s.from === candidatePos);

        let finalPos = candidatePos;
        let eventKind: NonNullable<PublicRoomState['snakesLaddersState']>['lastEventKind'] = 'ROLL';
        let eventText = `${actor.name} rolled ${dice} → Tile ${candidatePos}${dice === 6 && candidatePos < maxTile ? ' (Bonus roll!)' : ''}`;

        if (ladder) {
          finalPos = ladder.to;
          eventKind = 'LADDER';
          eventText = `${actor.name} rolled ${dice} → climbed ladder ${candidatePos} to ${finalPos}!${finalPos < maxTile ? ' (Extra turn!)' : ''}`;
        } else if (snake) {
          finalPos = snake.to;
          eventKind = 'SNAKE';
          eventText = `${actor.name} rolled ${dice} → slid down snake ${candidatePos} to ${finalPos}!`;
        } else if (candidatePos === maxTile) {
          eventKind = 'WIN';
          eventText = `${actor.name} rolled ${dice} and reached Tile ${maxTile}!`;
        }

        const nextPositions = { ...sl.positions, [actorPlayerId]: finalPos };
        const nextPlayers = cur.players.map((p) =>
          p.id === actorPlayerId ? { ...p, daubCount: finalPos } : p
        );

        if (finalPos === maxTile) {
          const record: WinnerRecord = {
            id: `${Date.now()}-${actorPlayerId}-SL`,
            playerId: actorPlayerId,
            playerName: actor.name,
            pattern: 'SNAKES_LADDERS_WIN',
            patternLabel: `Reached Tile ${maxTile}`,
            claimedAt: Date.now(),
            callCountAtWin: cur.turnIndex + 1,
          };
          broadcastState({
            ...cur,
            phase: 'FINISHED',
            turnIndex: cur.turnIndex + 1,
            activeTurnPlayerId: null,
            players: nextPlayers,
            winners: [...cur.winners, record],
            snakesLaddersState: {
              ...sl,
              positions: nextPositions,
              lastDice: dice,
              lastActorId: actorPlayerId,
              lastEventKind: 'WIN',
              lastEventText: eventText,
              consecutiveSixes: 0,
            },
          });
          return;
        }

        const bonusRoll = dice === 6 || Boolean(ladder);
        const nextTurnId = bonusRoll
          ? actorPlayerId
          : getNextConnectedPlayerId(cur.players, actorPlayerId);

        broadcastState({
          ...cur,
          turnIndex: cur.turnIndex + 1,
          activeTurnPlayerId: nextTurnId,
          players: nextPlayers,
          snakesLaddersState: {
            ...sl,
            positions: nextPositions,
            lastDice: dice,
            lastActorId: actorPlayerId,
            lastEventKind: eventKind,
            lastEventText: eventText,
            consecutiveSixes: dice === 6 ? sl.consecutiveSixes + 1 : 0,
          },
        });
        return;
      }

      if (cur.mode === 'LUDO') {
        const ludo = cur.ludoState;
        if (!ludo || ludo.pendingRoll !== null) return;

        if (dice === 6 && ludo.consecutiveSixes >= 2) {
          const nextTurnId = getNextConnectedPlayerId(cur.players, actorPlayerId);
          broadcastState({
            ...cur,
            turnIndex: cur.turnIndex + 1,
            activeTurnPlayerId: nextTurnId,
            ludoState: {
              ...ludo,
              lastDice: 6,
              pendingRoll: null,
              consecutiveSixes: 0,
              lastActorId: actorPlayerId,
              lastEventKind: 'PASS',
              lastEventText: `${actor.name} rolled three 6s in a row — turn passed!`,
            },
          });
          return;
        }

        const myTokens = ludo.tokens[actorPlayerId] ?? [-1, -1, -1, -1];
        const validMoves = getValidLudoTokenIndices(myTokens, dice);

        if (validMoves.length === 0) {
          const nextTurnId = getNextConnectedPlayerId(cur.players, actorPlayerId);
          broadcastState({
            ...cur,
            turnIndex: cur.turnIndex + 1,
            activeTurnPlayerId: nextTurnId,
            ludoState: {
              ...ludo,
              lastDice: dice,
              pendingRoll: null,
              consecutiveSixes: 0,
              lastActorId: actorPlayerId,
              lastEventKind: 'PASS',
              lastEventText: `${actor.name} rolled ${dice} — no valid moves, turn passed.`,
            },
          });
          return;
        }

        broadcastState({
          ...cur,
          turnIndex: cur.turnIndex + 1,
          ludoState: {
            ...ludo,
            lastDice: dice,
            pendingRoll: dice,
            consecutiveSixes: dice === 6 ? ludo.consecutiveSixes + 1 : 0,
            lastActorId: actorPlayerId,
            lastEventKind: 'ROLL',
            lastEventText: `${actor.name} rolled ${dice} — pick a highlighted token to move!`,
          },
        });
      }
    },
    [broadcastState, getNextConnectedPlayerId]
  );

  const hostHandleMoveLudoToken = useCallback(
    (actorPlayerId: string, tokenIndex: number) => {
      const cur = stateRef.current;
      if (
        !cur ||
        cur.phase !== 'PLAYING' ||
        cur.mode !== 'LUDO' ||
        cur.activeTurnPlayerId !== actorPlayerId
      ) {
        return;
      }
      const ludo = cur.ludoState;
      if (!ludo || ludo.pendingRoll === null) return;
      const actor = cur.players.find((p) => p.id === actorPlayerId);
      if (!actor) return;

      const roll = ludo.pendingRoll;
      const myTokens = ludo.tokens[actorPlayerId] ?? [-1, -1, -1, -1];
      const valid = getValidLudoTokenIndices(myTokens, roll);
      if (!valid.includes(tokenIndex)) return;

      const oldPos = myTokens[tokenIndex];
      const newPos = oldPos === -1 ? 0 : oldPos + roll;

      const nextTokensMap: Record<string, [number, number, number, number]> = {
        ...ludo.tokens,
      };
      const nextMyTokens: [number, number, number, number] = [...myTokens] as [
        number,
        number,
        number,
        number,
      ];
      nextMyTokens[tokenIndex] = newPos;
      nextTokensMap[actorPlayerId] = nextMyTokens;

      const capturedNames: string[] = [];
      if (newPos >= 0 && newPos <= 50) {
        const mySeat = ludo.seatByPlayerId[actorPlayerId] ?? 0;
        const myGlobalIdx = getLudoGlobalTrackIndex(mySeat, newPos);
        if (myGlobalIdx !== null && !LUDO_SAFE_TRACK_INDICES.has(myGlobalIdx)) {
          for (const other of cur.players) {
            if (other.id === actorPlayerId) continue;
            const otherSeat = ludo.seatByPlayerId[other.id] ?? 0;
            const otherTokens = nextTokensMap[other.id] ?? [-1, -1, -1, -1];
            let changed = false;
            const updatedOther: [number, number, number, number] = [
              ...otherTokens,
            ] as [number, number, number, number];
            for (let t = 0; t < 4; t++) {
              const op = updatedOther[t];
              if (
                op >= 0 &&
                op <= 50 &&
                getLudoGlobalTrackIndex(otherSeat, op) === myGlobalIdx
              ) {
                updatedOther[t] = -1;
                changed = true;
                capturedNames.push(other.name);
              }
            }
            if (changed) {
              nextTokensMap[other.id] = updatedOther;
            }
          }
        }
      }

      const captured = capturedNames.length > 0;
      const reachedHome = newPos === 56;
      const allHome = nextMyTokens.every((p) => p === 56);

      const nextPlayers = cur.players.map((p) => ({
        ...p,
        daubCount: (nextTokensMap[p.id] ?? [-1, -1, -1, -1]).filter(
          (pos) => pos === 56
        ).length,
      }));

      let eventKind: NonNullable<PublicRoomState['ludoState']>['lastEventKind'] = 'MOVE';
      let eventText = `${actor.name} moved Token #${tokenIndex + 1} by ${roll}${roll === 6 ? ' (Bonus roll!)' : ''}`;

      if (allHome) {
        eventKind = 'WIN';
        eventText = `${actor.name} brought all 4 tokens Home and won!`;
      } else if (captured) {
        eventKind = 'CAPTURE';
        eventText = `${actor.name} captured ${capturedNames[0]}'s token! (Bonus roll!)`;
      } else if (reachedHome) {
        eventKind = 'HOME';
        eventText = `${actor.name}'s Token #${tokenIndex + 1} reached Home! (Bonus roll!)`;
      } else if (oldPos === -1) {
        eventKind = 'DEPLOY';
        eventText = `${actor.name} launched Token #${tokenIndex + 1} onto the board${roll === 6 ? ' (Bonus roll!)' : ''}`;
      }

      if (allHome) {
        const record: WinnerRecord = {
          id: `${Date.now()}-${actorPlayerId}-LUDO`,
          playerId: actorPlayerId,
          playerName: actor.name,
          pattern: 'LUDO_WIN',
          patternLabel: 'All 4 Tokens Home',
          claimedAt: Date.now(),
          callCountAtWin: cur.turnIndex + 1,
        };
        broadcastState({
          ...cur,
          phase: 'FINISHED',
          turnIndex: cur.turnIndex + 1,
          activeTurnPlayerId: null,
          players: nextPlayers,
          winners: [...cur.winners, record],
          ludoState: {
            ...ludo,
            tokens: nextTokensMap,
            pendingRoll: null,
            consecutiveSixes: 0,
            lastActorId: actorPlayerId,
            lastEventKind: 'WIN',
            lastEventText: eventText,
          },
        });
        return;
      }

      const bonusRoll = roll === 6 || captured || reachedHome;
      const nextTurnId = bonusRoll
        ? actorPlayerId
        : getNextConnectedPlayerId(cur.players, actorPlayerId);

      broadcastState({
        ...cur,
        turnIndex: cur.turnIndex + 1,
        activeTurnPlayerId: nextTurnId,
        players: nextPlayers,
        ludoState: {
          ...ludo,
          tokens: nextTokensMap,
          pendingRoll: null,
          consecutiveSixes: roll === 6 ? ludo.consecutiveSixes : 0,
          lastActorId: actorPlayerId,
          lastEventKind: eventKind,
          lastEventText: eventText,
        },
      });
    },
    [broadcastState, getNextConnectedPlayerId]
  );

  const hostHandleDrawCandyCard = useCallback(
    (actorPlayerId: string) => {
      const cur = stateRef.current;
      if (
        !cur ||
        cur.phase !== 'PLAYING' ||
        cur.mode !== 'CANDY_LAND' ||
        cur.activeTurnPlayerId !== actorPlayerId ||
        !cur.candyLandState
      ) {
        return;
      }
      const actor = cur.players.find((p) => p.id === actorPlayerId);
      if (!actor) return;

      const cl = cur.candyLandState;
      const currentPos = cl.positions[actorPlayerId] ?? 0;
      const card = drawRandomCandyCard();

      let targetPos = currentPos;
      let eventKind: NonNullable<PublicRoomState['candyLandState']>['lastEventKind'] = 'MOVE';
      let eventText = '';

      if (card.kind === 'SPECIAL' && card.landmark) {
        const lm = CANDY_LAND_LANDMARKS.find((l) => l.id === card.landmark)!;
        targetPos = lm.tile;
        eventKind = 'LANDMARK';
        eventText = `${actor.name} drew ${card.label} → zoomed to Tile ${targetPos}!`;
      } else if (card.color) {
        targetPos = findNextCandyColorTile(
          currentPos,
          card.color,
          card.count ?? 1
        );
        eventText = `${actor.name} drew ${card.label} → Tile ${targetPos}!`;
      }

      const nextSkipMap = { ...cl.skipNextTurn, [actorPlayerId]: false };
      const shortcut = CANDY_LAND_SHORTCUTS.find((s) => s.from === targetPos);
      const licoriceName = CANDY_LAND_LICORICE_TILES[targetPos];

      if (shortcut) {
        targetPos = shortcut.to;
        eventKind = 'SHORTCUT';
        eventText = `${actor.name} drew ${card.label} & rode ${shortcut.label} to Tile ${targetPos}!`;
      } else if (licoriceName) {
        nextSkipMap[actorPlayerId] = true;
        eventKind = 'LICORICE';
        eventText = `${actor.name} drew ${card.label} → stuck in ${licoriceName} (Tile ${targetPos})! Next turn skipped.`;
      }

      const nextPositions = { ...cl.positions, [actorPlayerId]: targetPos };
      const nextPlayers = cur.players.map((p) =>
        p.id === actorPlayerId ? { ...p, daubCount: targetPos } : p
      );

      if (targetPos >= CANDY_LAND_TOTAL_TILES) {
        const record: WinnerRecord = {
          id: `${Date.now()}-${actorPlayerId}-CANDY`,
          playerId: actorPlayerId,
          playerName: actor.name,
          pattern: 'CANDY_LAND_WIN',
          patternLabel: 'Reached Candy Castle',
          claimedAt: Date.now(),
          callCountAtWin: cur.turnIndex + 1,
        };
        broadcastState({
          ...cur,
          phase: 'FINISHED',
          turnIndex: cur.turnIndex + 1,
          activeTurnPlayerId: null,
          players: nextPlayers,
          winners: [...cur.winners, record],
          candyLandState: {
            ...cl,
            positions: nextPositions,
            skipNextTurn: nextSkipMap,
            lastCard: card,
            lastActorId: actorPlayerId,
            lastEventKind: 'WIN',
            lastEventText: `${actor.name} drew ${card.label} and reached Candy Castle!`,
          },
        });
        return;
      }

      // Advance to next connected player, skipping anyone stuck in Licorice
      const connected = cur.players.filter((p) => p.connected);
      let nextTurnId: string | null = getNextConnectedPlayerId(
        cur.players,
        actorPlayerId
      );
      const skippedNames: string[] = [];
      let safety = 0;
      while (
        nextTurnId &&
        nextSkipMap[nextTurnId] &&
        safety < connected.length
      ) {
        const skippedPlayer = connected.find((p) => p.id === nextTurnId);
        if (skippedPlayer) skippedNames.push(skippedPlayer.name);
        nextSkipMap[nextTurnId] = false;
        nextTurnId = getNextConnectedPlayerId(cur.players, nextTurnId);
        safety++;
      }

      if (skippedNames.length > 0) {
        eventText = `${eventText} (${skippedNames.join(', ')} skipped due to Sticky Licorice!)`;
        if (eventKind === 'MOVE') eventKind = 'SKIP';
      }

      broadcastState({
        ...cur,
        turnIndex: cur.turnIndex + 1,
        activeTurnPlayerId: nextTurnId,
        players: nextPlayers,
        candyLandState: {
          ...cl,
          positions: nextPositions,
          skipNextTurn: nextSkipMap,
          lastCard: card,
          lastActorId: actorPlayerId,
          lastEventKind: eventKind,
          lastEventText: eventText,
        },
      });
    },
    [broadcastState, getNextConnectedPlayerId]
  );

  const hostHandleSetCoinPack = useCallback(
    (playerId: string, coinPack: CoinIconPackId) => {
      const cur = stateRef.current;
      if (!cur || !isValidCoinPackId(coinPack)) return;
      const nextPlayers = cur.players.map((p) =>
        p.id === playerId ? { ...p, coinPack } : p
      );
      broadcastState({ ...cur, players: nextPlayers });
    },
    [broadcastState]
  );

  const setupHostConnectionListeners = useCallback(
    (conn: DataConnection) => {
      let boundPlayerId: string | null = null;

      conn.on('data', (raw) => {
        const msg = raw as ClientMessage;
        const cur = stateRef.current;
        if (!cur) return;

        if (msg.type === 'JOIN_REQUEST') {
          if (
            msg.expectedGuid &&
            cur.roomGuid &&
            msg.expectedGuid.toLowerCase() !== cur.roomGuid.toLowerCase()
          ) {
            conn.send({
              type: 'JOIN_REJECTED',
              reason: 'This invite link belongs to an expired or different room session.',
            } satisfies HostMessage);
            setTimeout(() => conn.close(), 300);
            return;
          }

          const cleanName = (msg.name || '').trim().slice(0, 24) || 'Player';
          const cfg = MODE_CONFIGS[cur.mode];

          // Reconnect check via clientToken
          const existingPlayerId = tokenToPlayerIdRef.current.get(msg.clientToken);
          const existingPlayer = existingPlayerId
            ? cur.players.find((p) => p.id === existingPlayerId)
            : undefined;

          if (existingPlayer) {
            boundPlayerId = existingPlayer.id;
            clientConnsRef.current.set(existingPlayer.id, conn);
            const nextPlayers = cur.players.map((p) =>
              p.id === existingPlayer.id ? { ...p, name: cleanName, connected: true } : p
            );
            const updatedState = { ...cur, players: nextPlayers };
            let existingTicket: GameTicket | null = null;
            if (isTicketMode(cur.mode)) {
              existingTicket =
                ticketsByPlayerIdRef.current.get(existingPlayer.id) ??
                generateTicketForMode(cur.mode);
              ticketsByPlayerIdRef.current.set(existingPlayer.id, existingTicket);
            }

            conn.send({
              type: 'JOIN_ACCEPTED',
              playerId: existingPlayer.id,
              state: updatedState,
              ticket: existingTicket,
            } satisfies HostMessage);
            broadcastState(updatedState);
            return;
          }

          // Private room access key check
          if (cur.privacy === 'PRIVATE') {
            if (!msg.accessKey) {
              conn.send({
                type: 'AUTH_REQUIRED',
                roomName: cur.roomName,
                mode: cur.mode,
              } satisfies HostMessage);
              return;
            }
            if (msg.accessKey.trim() !== secretKeyRef.current) {
              conn.send({
                type: 'JOIN_REJECTED',
                reason: 'Invalid 4-digit Access Key. Please try again.',
              } satisfies HostMessage);
              return;
            }
          }

          // Capacity enforcement
          if (cur.players.length >= cfg.maxPlayers) {
            conn.send({
              type: 'JOIN_REJECTED',
              reason: `Room is full (${cfg.maxPlayers}/${cfg.maxPlayers} players).`,
            } satisfies HostMessage);
            setTimeout(() => conn.close(), 300);
            return;
          }

          // Lobby lock check
          if (cur.phase !== 'LOBBY') {
            conn.send({
              type: 'JOIN_REJECTED',
              reason: 'This match has already started.',
            } satisfies HostMessage);
            setTimeout(() => conn.close(), 300);
            return;
          }

          const newPlayerId = `p-${Date.now().toString(36)}-${Math.random()
            .toString(36)
            .slice(2, 6)}`;
          boundPlayerId = newPlayerId;
          const ticket = isTicketMode(cur.mode)
            ? generateTicketForMode(cur.mode)
            : null;
          if (ticket) {
            ticketsByPlayerIdRef.current.set(newPlayerId, ticket);
          }
          tokenToPlayerIdRef.current.set(msg.clientToken, newPlayerId);
          clientConnsRef.current.set(newPlayerId, conn);

          const newPlayer: PlayerInfo = {
            id: newPlayerId,
            name: cleanName,
            isHost: false,
            joinedAt: Date.now(),
            connected: true,
            daubCount: 0,
            coinPack: isValidCoinPackId(msg.coinPack) ? msg.coinPack : 'ROYALTY',
          };

          const nextPlayers = [...cur.players, newPlayer];
          const slDiff = cur.snakesLaddersDifficulty ?? 'EASY';
          const updatedState: PublicRoomState = {
            ...cur,
            players: nextPlayers,
            snakesLaddersState:
              cur.mode === 'SNAKES_LADDERS'
                ? createInitialSnakesLaddersState(nextPlayers, slDiff)
                : cur.snakesLaddersState,
            ludoState:
              cur.mode === 'LUDO'
                ? createInitialLudoState(nextPlayers)
                : cur.ludoState,
            candyLandState:
              cur.mode === 'CANDY_LAND'
                ? createInitialCandyLandState(nextPlayers)
                : cur.candyLandState,
          };

          conn.send({
            type: 'JOIN_ACCEPTED',
            playerId: newPlayerId,
            state: updatedState,
            ticket,
          } satisfies HostMessage);
          broadcastState(updatedState);
          pushToast(`${cleanName} joined the room`, 'info');
          return;
        }

        if (!boundPlayerId) return;

        if (msg.type === 'SHUFFLE_TICKET') {
          if (cur.phase !== 'LOBBY' || !isTicketMode(cur.mode)) return;
          if (!isTicketValidForMode(msg.ticket, cur.mode)) return;
          ticketsByPlayerIdRef.current.set(boundPlayerId, msg.ticket);
          conn.send({ type: 'TICKET_UPDATED', ticket: msg.ticket } satisfies HostMessage);
        } else if (msg.type === 'PICK_NUMBER') {
          hostHandlePickOrDraw(msg.number, boundPlayerId);
        } else if (msg.type === 'UPDATE_DAUB_COUNT') {
          if (!isTicketMode(cur.mode)) return;
          const nextPlayers = cur.players.map((p) =>
            p.id === boundPlayerId ? { ...p, daubCount: msg.daubCount } : p
          );
          broadcastState({ ...cur, players: nextPlayers });
        } else if (msg.type === 'CLAIM_WIN') {
          hostHandleClaimWin(boundPlayerId, msg.pattern, msg.daubedNumbers, conn);
        } else if (msg.type === 'ROLL_BOARD_DICE') {
          hostHandleRollBoardDice(boundPlayerId);
        } else if (msg.type === 'MOVE_LUDO_TOKEN') {
          hostHandleMoveLudoToken(boundPlayerId, msg.tokenIndex);
        } else if (msg.type === 'DRAW_CANDY_CARD') {
          hostHandleDrawCandyCard(boundPlayerId);
        } else if (msg.type === 'SET_COIN_PACK') {
          hostHandleSetCoinPack(boundPlayerId, msg.coinPack);
        } else if (msg.type === 'SHARE_THEME') {
          hostHandleShareTheme(boundPlayerId, msg.theme);
        }
      });

      const handleDisconnect = () => {
        if (!boundPlayerId || !stateRef.current) return;
        const cur = stateRef.current;
        clientConnsRef.current.delete(boundPlayerId);

        if (cur.phase === 'LOBBY') {
          const leaving = cur.players.find((p) => p.id === boundPlayerId);
          ticketsByPlayerIdRef.current.delete(boundPlayerId);
          const nextPlayers = cur.players.filter((p) => p.id !== boundPlayerId);
          const slDiff = cur.snakesLaddersDifficulty ?? 'EASY';
          broadcastState({
            ...cur,
            players: nextPlayers,
            snakesLaddersState:
              cur.mode === 'SNAKES_LADDERS'
                ? createInitialSnakesLaddersState(nextPlayers, slDiff)
                : cur.snakesLaddersState,
            ludoState:
              cur.mode === 'LUDO'
                ? createInitialLudoState(nextPlayers)
                : cur.ludoState,
            candyLandState:
              cur.mode === 'CANDY_LAND'
                ? createInitialCandyLandState(nextPlayers)
                : cur.candyLandState,
          });
          if (leaving) pushToast(`${leaving.name} left the lobby`, 'info');
        } else {
          const nextPlayers = cur.players.map((p) =>
            p.id === boundPlayerId ? { ...p, connected: false } : p
          );
          let nextTurnId = cur.activeTurnPlayerId;
          let nextTurnIdx = cur.turnIndex;
          let nextLudo = cur.ludoState;
          let nextSL = cur.snakesLaddersState;
          let nextCandy = cur.candyLandState;

          if (cur.mode !== 'HOUSIE_99' && cur.activeTurnPlayerId === boundPlayerId) {
            const connected = nextPlayers.filter((p) => p.connected);
            if (connected.length > 0) {
              nextTurnIdx = cur.turnIndex + 1;
              nextTurnId = getNextConnectedPlayerId(nextPlayers, boundPlayerId);
            }
            if (nextLudo) {
              nextLudo = {
                ...nextLudo,
                pendingRoll: null,
                consecutiveSixes: 0,
                lastEventKind: 'PASS',
                lastEventText: 'Active player disconnected — turn passed.',
              };
            }
            if (nextSL) {
              nextSL = {
                ...nextSL,
                consecutiveSixes: 0,
              };
            }
            if (nextCandy) {
              nextCandy = {
                ...nextCandy,
                lastEventKind: 'SKIP',
                lastEventText: 'Active player disconnected — turn passed.',
              };
            }
          }
          broadcastState({
            ...cur,
            players: nextPlayers,
            activeTurnPlayerId: nextTurnId,
            turnIndex: nextTurnIdx,
            ludoState: nextLudo,
            snakesLaddersState: nextSL,
            candyLandState: nextCandy,
          });
        }
      };

      conn.on('close', handleDisconnect);
      conn.on('error', handleDisconnect);
    },
    [
      broadcastState,
      getNextConnectedPlayerId,
      hostHandleClaimWin,
      hostHandleDrawCandyCard,
      hostHandleMoveLudoToken,
      hostHandlePickOrDraw,
      hostHandleRollBoardDice,
      hostHandleSetCoinPack,
      hostHandleShareTheme,
      pushToast,
    ]
  );

  const scheduleHostSignalingReconnect = useCallback(
    (peer: Peer) => {
      if (
        intentionalLeaveRef.current ||
        !isHostRef.current ||
        stateRef.current === null ||
        peerRef.current !== peer ||
        peer.destroyed
      ) {
        return;
      }

      clearReconnectTimer();
      const attempt = reconnectAttemptsRef.current;
      if (attempt >= 6) {
        setSignalingStatus('offline');
        return;
      }

      setSignalingStatus('reconnecting');
      const delay = Math.min(8000, 700 * Math.pow(1.6, attempt));
      reconnectAttemptsRef.current = attempt + 1;

      reconnectTimerRef.current = setTimeout(() => {
        if (
          intentionalLeaveRef.current ||
          peerRef.current !== peer ||
          peer.destroyed
        ) {
          return;
        }
        try {
          if (peer.disconnected) {
            peer.reconnect();
          }
        } catch {
          setSignalingStatus('offline');
        }
      }, delay);
    },
    [clearReconnectTimer]
  );

  // Create a Room (Host)
  const createRoom = useCallback(
    (params: {
      displayName: string;
      roomName: string;
      mode: GameMode;
      privacy: RoomPrivacy;
      housiePrizeLimits?: HousiePrizeLimits;
      snakesLaddersDifficulty?: SnakesLaddersDifficulty;
      coinPack?: CoinIconPackId;
    }) => {
      intentionalLeaveRef.current = false;
      destroyPeer();
      setErrorMessage(null);
      setSignalingStatus('reconnecting');
      setConnectionPhase('CREATING_ROOM');
      isHostRef.current = true;

      const cleanHostName = params.displayName.trim().slice(0, 24) || 'Host';
      const cleanRoomName =
        params.roomName.trim().slice(0, 36) || `${cleanHostName}'s Room`;
      const accessKey = params.privacy === 'PRIVATE' ? generateAccessKey() : null;
      secretKeyRef.current = accessKey;
      setHostAccessKey(accessKey);

      const clamp = (val: number, min: number, max: number) =>
        Math.max(min, Math.min(max, Math.round(val)));
      const rawLimits = params.housiePrizeLimits ?? DEFAULT_HOUSIE_PRIZE_LIMITS;
      const sanitizedLimits: HousiePrizeLimits = {
        FULL_HOUSE: clamp(rawLimits.FULL_HOUSE, 1, 5),
        EARLY_FIVE: clamp(rawLimits.EARLY_FIVE, 0, 5),
        TOP_LINE: clamp(rawLimits.TOP_LINE, 0, 5),
        MIDDLE_LINE: clamp(rawLimits.MIDDLE_LINE, 0, 5),
        BOTTOM_LINE: clamp(rawLimits.BOTTOM_LINE, 0, 5),
      };

      const slDifficulty: SnakesLaddersDifficulty =
        params.snakesLaddersDifficulty ?? 'EASY';
      const chosenCoinPack: CoinIconPackId =
        params.coinPack && isValidCoinPackId(params.coinPack)
          ? params.coinPack
          : getSavedCoinPack();
      saveCoinPack(chosenCoinPack);

      const roomGuid = generateRoomGuid();

      const attemptPeerInit = (attemptsLeft: number) => {
        const roomId = generateRoomId();
        const peer = new Peer(toPeerId(roomId), PEER_CONFIG);
        peerRef.current = peer;

        peer.on('open', () => {
          reconnectAttemptsRef.current = 0;
          clearReconnectTimer();
          setSignalingStatus('connected');
          void requestWakeLock();

          if (stateRef.current !== null) {
            return;
          }

          const hostPlayerId = 'host-1';
          const initialTicket = isTicketMode(params.mode)
            ? generateTicketForMode(params.mode)
            : null;
          if (initialTicket) {
            ticketsByPlayerIdRef.current.set(hostPlayerId, initialTicket);
          }

          const hostPlayers: PlayerInfo[] = [
            {
              id: hostPlayerId,
              name: cleanHostName,
              isHost: true,
              joinedAt: Date.now(),
              connected: true,
              daubCount: 0,
              coinPack: chosenCoinPack,
            },
          ];

          const initialState: PublicRoomState = {
            roomId,
            roomGuid,
            roomName: cleanRoomName,
            mode: params.mode,
            privacy: params.privacy,
            phase: 'LOBBY',
            hostId: hostPlayerId,
            players: hostPlayers,
            calledNumbers: [],
            currentNumber: null,
            activeTurnPlayerId: null,
            turnIndex: 0,
            winners: [],
            roundNumber: 1,
            autoDrawIntervalSec: 0,
            housiePrizeLimits: sanitizedLimits,
            snakesLaddersDifficulty: slDifficulty,
            snakesLaddersState:
              params.mode === 'SNAKES_LADDERS'
                ? createInitialSnakesLaddersState(hostPlayers, slDifficulty)
                : null,
            ludoState:
              params.mode === 'LUDO'
                ? createInitialLudoState(hostPlayers)
                : null,
            candyLandState:
              params.mode === 'CANDY_LAND'
                ? createInitialCandyLandState(hostPlayers)
                : null,
          };

          stateRef.current = initialState;
          setMyPlayerId(hostPlayerId);
          setMyTicket(initialTicket);
          setDaubedNumbers([]);
          setRoomState(initialState);
          setConnectionPhase('IN_ROOM');
        });

        peer.on('connection', (conn) => {
          setupHostConnectionListeners(conn);
        });

        peer.on('disconnected', () => {
          scheduleHostSignalingReconnect(peer);
        });

        peer.on('error', (err) => {
          if (err.type === 'unavailable-id' && attemptsLeft > 0 && stateRef.current === null) {
            peer.destroy();
            attemptPeerInit(attemptsLeft - 1);
            return;
          }

          if (stateRef.current !== null) {
            if (
              err.type === 'network' ||
              err.type === 'socket-error' ||
              err.type === 'server-error' ||
              err.type === 'disconnected'
            ) {
              scheduleHostSignalingReconnect(peer);
            } else {
              setSignalingStatus('offline');
            }
            return;
          }

          setSignalingStatus('offline');
          setErrorMessage(
            err.message ||
              'Could not reach the room server. Check your internet connection and try again.'
          );
          setConnectionPhase('IDLE');
        });
      };

      attemptPeerInit(4);
    },
    [
      clearReconnectTimer,
      destroyPeer,
      requestWakeLock,
      scheduleHostSignalingReconnect,
      setupHostConnectionListeners,
    ]
  );

  const reconnectHost = useCallback(() => {
    const cur = stateRef.current;
    if (!isHostRef.current || !cur) return;

    const existing = peerRef.current;
    if (existing && !existing.destroyed) {
      reconnectAttemptsRef.current = 0;
      setSignalingStatus('reconnecting');
      try {
        if (existing.disconnected) {
          existing.reconnect();
          return;
        }
        if (existing.open) {
          setSignalingStatus('connected');
          pushToast('Room server connection is active.', 'success');
          return;
        }
      } catch {
        // Fall through to recreating the peer with the same roomId
      }
    }

    // Recreate Peer with exact same roomId while preserving room state & tickets
    clearReconnectTimer();
    reconnectAttemptsRef.current = 0;
    setSignalingStatus('reconnecting');

    if (existing) {
      try {
        existing.destroy();
      } catch {}
    }

    const peer = new Peer(toPeerId(cur.roomId), PEER_CONFIG);
    peerRef.current = peer;

    peer.on('open', () => {
      reconnectAttemptsRef.current = 0;
      clearReconnectTimer();
      setSignalingStatus('connected');
      void requestWakeLock();
      pushToast(`Room ${cur.roomId} reconnected! Friends can join again.`, 'success');
    });

    peer.on('connection', (conn) => {
      setupHostConnectionListeners(conn);
    });

    peer.on('disconnected', () => {
      scheduleHostSignalingReconnect(peer);
    });

    peer.on('error', (err) => {
      if (
        err.type === 'network' ||
        err.type === 'socket-error' ||
        err.type === 'server-error' ||
        err.type === 'disconnected'
      ) {
        scheduleHostSignalingReconnect(peer);
      } else {
        setSignalingStatus('offline');
        pushToast('Room server disconnected. Tap Reconnect when back online.', 'error');
      }
    });
  }, [
    clearReconnectTimer,
    pushToast,
    requestWakeLock,
    scheduleHostSignalingReconnect,
    setupHostConnectionListeners,
  ]);

  // Join a Room (Client)
  const joinRoom = useCallback(
    (params: {
      displayName: string;
      roomId: string;
      roomGuid?: string;
      accessKey?: string;
      coinPack?: CoinIconPackId;
    }) => {
      const cleanRoomId = params.roomId.trim().toUpperCase();
      if (cleanRoomId.length !== 6) {
        setErrorMessage('Please enter a valid 6-character Room ID.');
        return;
      }

      const cleanName = params.displayName.trim().slice(0, 24) || 'Player';
      const cleanGuid = params.roomGuid?.trim() || undefined;
      const chosenCoinPack: CoinIconPackId =
        params.coinPack && isValidCoinPackId(params.coinPack)
          ? params.coinPack
          : getSavedCoinPack();
      saveCoinPack(chosenCoinPack);
      intentionalLeaveRef.current = false;
      lastJoinParamsRef.current = {
        displayName: cleanName,
        roomId: cleanRoomId,
        roomGuid: cleanGuid,
        accessKey: params.accessKey?.trim() || undefined,
        coinPack: chosenCoinPack,
      };
      setErrorMessage(null);

      // If we already have an open connection waiting for an Access Key, reuse it!
      if (
        connectionPhase === 'NEEDS_ACCESS_KEY' &&
        hostConnRef.current?.open &&
        pendingAuthInfo?.roomId === cleanRoomId
      ) {
        setConnectionPhase('CONNECTING');
        hostConnRef.current.send({
          type: 'JOIN_REQUEST',
          name: cleanName,
          accessKey: params.accessKey?.trim(),
          expectedGuid: cleanGuid,
          clientToken: clientTokenRef.current,
          coinPack: chosenCoinPack,
        } satisfies ClientMessage);
        return;
      }

      destroyPeer();
      isHostRef.current = false;
      setSignalingStatus('reconnecting');
      setConnectionPhase('CONNECTING');

      const peer = new Peer(PEER_CONFIG);
      peerRef.current = peer;

      const timeoutTimer = setTimeout(() => {
        if (peerRef.current === peer && !hostConnRef.current?.open) {
          setSignalingStatus('offline');
          const iceState = hostConnRef.current?.peerConnection?.iceConnectionState;
          const iceStuck =
            iceState === 'checking' ||
            iceState === 'failed' ||
            iceState === 'disconnected';
          setErrorMessage(
            iceStuck
              ? iceFailureMessage(cleanRoomId)
              : `Could not reach room ${cleanRoomId}. Make sure the Host keeps their browser open on screen, or try switching Wi-Fi / mobile data.`
          );
          setConnectionPhase('IDLE');
          destroyPeer();
        }
      }, 16000);

      peer.on('open', () => {
        setSignalingStatus('connected');
        const conn = peer.connect(toPeerId(cleanRoomId), { reliable: true });
        hostConnRef.current = conn;

        const attachIceListener = () => {
          const pc = conn.peerConnection;
          if (!pc) return;
          pc.addEventListener('iceconnectionstatechange', () => {
            if (pc.iceConnectionState === 'failed' && stateRef.current === null) {
              clearTimeout(timeoutTimer);
              setSignalingStatus('offline');
              setErrorMessage(iceFailureMessage(cleanRoomId));
              setConnectionPhase('IDLE');
              destroyPeer();
            }
          });
        };
        attachIceListener();
        setTimeout(attachIceListener, 350);

        conn.on('open', () => {
          void logSelectedCandidateType(conn.peerConnection);
          conn.send({
            type: 'JOIN_REQUEST',
            name: cleanName,
            accessKey: params.accessKey?.trim() || undefined,
            expectedGuid: cleanGuid,
            clientToken: clientTokenRef.current,
            coinPack: chosenCoinPack,
          } satisfies ClientMessage);
        });

        conn.on('data', (raw) => {
          const msg = raw as HostMessage;

          if (msg.type === 'AUTH_REQUIRED') {
            clearTimeout(timeoutTimer);
            setPendingAuthInfo({
              roomId: cleanRoomId,
              roomName: msg.roomName,
              mode: msg.mode,
            });
            setConnectionPhase('NEEDS_ACCESS_KEY');
            return;
          }

          if (msg.type === 'JOIN_REJECTED') {
            clearTimeout(timeoutTimer);
            setErrorMessage(msg.reason);
            if (msg.reason.toLowerCase().includes('access key')) {
              setConnectionPhase('NEEDS_ACCESS_KEY');
            } else {
              setConnectionPhase('IDLE');
              destroyPeer();
            }
            return;
          }

          if (msg.type === 'JOIN_ACCEPTED') {
            clearTimeout(timeoutTimer);
            clientReconnectAttemptedRef.current = false;
            setSignalingStatus('connected');
            void requestWakeLock();
            stateRef.current = msg.state;
            setMyPlayerId(msg.playerId);
            setMyTicket(msg.ticket);
            setDaubedNumbers([]);
            setRoomState(msg.state);
            setPendingAuthInfo(null);
            setErrorMessage(null);
            setConnectionPhase('IN_ROOM');
            return;
          }

          if (msg.type === 'STATE_SYNC') {
            stateRef.current = msg.state;
            setRoomState(msg.state);
            return;
          }

          if (msg.type === 'TICKET_UPDATED') {
            setMyTicket(msg.ticket);
            return;
          }

          if (msg.type === 'NEW_ROUND_TICKET') {
            setMyTicket(msg.ticket);
            setDaubedNumbers([]);
            return;
          }

          if (msg.type === 'WIN_REJECTED') {
            soundEngine.playError();
            pushToast(msg.reason, 'error');
            return;
          }

          if (msg.type === 'THEME_SHARED') {
            setSharedRoomThemes((prev) => [
              msg.shared,
              ...prev.filter((item) => item.senderId !== msg.shared.senderId),
            ].slice(0, 10));
            if (msg.shared.senderId !== myPlayerId) {
              pushToast(
                `${msg.shared.senderName} shared theme "${msg.shared.theme.name}"! Open Themes menu to apply.`,
                'info'
              );
            }
            return;
          }

          if (msg.type === 'ROOM_CLOSED') {
            pushToast(msg.reason || 'Host ended the game.', 'info');
            leaveRoom();
            return;
          }

          if (msg.type === 'TOAST') {
            pushToast(msg.message, msg.variant || 'info');
          }
        });

        conn.on('close', () => {
          clearTimeout(timeoutTimer);
          if (intentionalLeaveRef.current || stateRef.current === null) return;

          if (!clientReconnectAttemptedRef.current && lastJoinParamsRef.current) {
            clientReconnectAttemptedRef.current = true;
            setSignalingStatus('reconnecting');
            pushToast('Connection dropped — reconnecting to Host…', 'info');
            const retryParams = lastJoinParamsRef.current;
            setTimeout(() => {
              if (!intentionalLeaveRef.current && stateRef.current !== null) {
                joinRoom(retryParams);
              }
            }, 1200);
          } else {
            pushToast('Host disconnected or closed the room.', 'error');
            leaveRoom();
          }
        });

        conn.on('error', () => {
          clearTimeout(timeoutTimer);
          if (stateRef.current === null) {
            setSignalingStatus('offline');
            setErrorMessage('Connection to the Host was interrupted.');
            setConnectionPhase('IDLE');
          }
        });
      });

      peer.on('disconnected', () => {
        if (!intentionalLeaveRef.current && !peer.destroyed) {
          setSignalingStatus('reconnecting');
          try {
            peer.reconnect();
          } catch {}
        }
      });

      peer.on('error', (err) => {
        clearTimeout(timeoutTimer);
        if (stateRef.current !== null && !clientReconnectAttemptedRef.current) {
          setSignalingStatus('reconnecting');
          return;
        }
        setSignalingStatus('offline');
        if (err.type === 'peer-unavailable') {
          setErrorMessage(
            `Room "${cleanRoomId}" is offline. Ask the Host to keep their browser tab open or tap Reconnect.`
          );
        } else {
          setErrorMessage(err.message || 'Could not connect to the room.');
        }
        setConnectionPhase('IDLE');
      });
    },
    [connectionPhase, destroyPeer, leaveRoom, myPlayerId, pendingAuthInfo, pushToast, requestWakeLock]
  );

  // Recover signaling & WakeLock automatically when returning from WhatsApp/background or regaining internet
  useEffect(() => {
    const handleRecover = () => {
      if (document.visibilityState === 'hidden' || intentionalLeaveRef.current) return;
      if (stateRef.current === null) return;

      void requestWakeLock();

      const peer = peerRef.current;
      if (isHostRef.current) {
        if (!peer || peer.destroyed) {
          reconnectHost();
        } else if (peer.disconnected) {
          setSignalingStatus('reconnecting');
          try {
            peer.reconnect();
          } catch {
            reconnectHost();
          }
        }
      } else {
        if (peer && peer.disconnected && !peer.destroyed) {
          setSignalingStatus('reconnecting');
          try {
            peer.reconnect();
          } catch {}
        }
        if (
          (!hostConnRef.current || !hostConnRef.current.open) &&
          lastJoinParamsRef.current &&
          !clientReconnectAttemptedRef.current
        ) {
          clientReconnectAttemptedRef.current = true;
          joinRoom(lastJoinParamsRef.current);
        }
      }
    };

    document.addEventListener('visibilitychange', handleRecover);
    window.addEventListener('online', handleRecover);
    return () => {
      document.removeEventListener('visibilitychange', handleRecover);
      window.removeEventListener('online', handleRecover);
    };
  }, [joinRoom, reconnectHost, requestWakeLock]);

  // Actions available in Room
  const shuffleTicket = useCallback(() => {
    const cur = stateRef.current;
    if (!cur || cur.phase !== 'LOBBY' || !myPlayerId || !isTicketMode(cur.mode)) return;
    const fresh = generateTicketForMode(cur.mode);
    soundEngine.playDaub();

    if (isHostRef.current) {
      ticketsByPlayerIdRef.current.set(myPlayerId, fresh);
      setMyTicket(fresh);
    } else if (hostConnRef.current?.open) {
      setMyTicket(fresh);
      hostConnRef.current.send({
        type: 'SHUFFLE_TICKET',
        ticket: fresh,
      } satisfies ClientMessage);
    }
  }, [myPlayerId]);

  const updateHousiePrizeLimits = useCallback(
    (limits: HousiePrizeLimits) => {
      const cur = stateRef.current;
      if (
        !isHostRef.current ||
        !cur ||
        cur.phase !== 'LOBBY' ||
        cur.mode !== 'HOUSIE_99'
      ) {
        return;
      }
      const clamp = (val: number, min: number, max: number) =>
        Math.max(min, Math.min(max, Math.round(val)));

      const sanitized: HousiePrizeLimits = {
        FULL_HOUSE: clamp(limits.FULL_HOUSE, 1, 5),
        EARLY_FIVE: clamp(limits.EARLY_FIVE, 0, 5),
        TOP_LINE: clamp(limits.TOP_LINE, 0, 5),
        MIDDLE_LINE: clamp(limits.MIDDLE_LINE, 0, 5),
        BOTTOM_LINE: clamp(limits.BOTTOM_LINE, 0, 5),
      };

      broadcastState({
        ...cur,
        housiePrizeLimits: sanitized,
      });
    },
    [broadcastState]
  );

  const startGame = useCallback(() => {
    const cur = stateRef.current;
    if (!isHostRef.current || !cur || cur.phase !== 'LOBBY') return;
    const cfg = MODE_CONFIGS[cur.mode];
    const connected = cur.players.filter((p) => p.connected);
    if (connected.length < cfg.minPlayers) return;

    const resetPlayers = cur.players.map((p) => ({ ...p, daubCount: 0 }));
    const slDiff = cur.snakesLaddersDifficulty ?? 'EASY';

    const nextState: PublicRoomState = {
      ...cur,
      phase: 'PLAYING',
      calledNumbers: [],
      currentNumber: null,
      winners: [],
      turnIndex: 0,
      activeTurnPlayerId: cur.mode === 'HOUSIE_99' ? null : connected[0].id,
      players: resetPlayers,
      snakesLaddersState:
        cur.mode === 'SNAKES_LADDERS'
          ? createInitialSnakesLaddersState(resetPlayers, slDiff)
          : null,
      ludoState:
        cur.mode === 'LUDO' ? createInitialLudoState(resetPlayers) : null,
      candyLandState:
        cur.mode === 'CANDY_LAND'
          ? createInitialCandyLandState(resetPlayers)
          : null,
    };
    setDaubedNumbers([]);
    broadcastState(nextState);
  }, [broadcastState]);

  const pickBingoNumber = useCallback(
    (num: number) => {
      const cur = stateRef.current;
      if (!cur || cur.phase !== 'PLAYING' || cur.mode !== 'BINGO_25') return;
      if (cur.activeTurnPlayerId !== myPlayerId) return;
      if (cur.calledNumbers.includes(num)) return;

      pendingPickedDaubRef.current.add(num);

      if (isHostRef.current) {
        hostHandlePickOrDraw(num, myPlayerId ?? undefined);
      } else if (hostConnRef.current?.open) {
        hostConnRef.current.send({
          type: 'PICK_NUMBER',
          number: num,
        } satisfies ClientMessage);
      }
    },
    [hostHandlePickOrDraw, myPlayerId]
  );

  const drawHousieNumber = useCallback(() => {
    const cur = stateRef.current;
    if (!isHostRef.current || !cur || cur.phase !== 'PLAYING' || cur.mode !== 'HOUSIE_99') {
      return;
    }
    const nextNum = drawCryptoRandomNumber(cur.calledNumbers, 99);
    if (nextNum === null) {
      pushToast('All 99 numbers have been drawn!', 'info');
      return;
    }
    hostHandlePickOrDraw(nextNum);
  }, [hostHandlePickOrDraw, pushToast]);

  const setAutoDrawInterval = useCallback(
    (seconds: number) => {
      const cur = stateRef.current;
      if (!isHostRef.current || !cur || cur.mode !== 'HOUSIE_99') return;
      broadcastState({ ...cur, autoDrawIntervalSec: seconds });
    },
    [broadcastState]
  );

  // Host Auto-Draw interval runner for Housie 99
  useEffect(() => {
    if (
      !isHostRef.current ||
      !roomState ||
      roomState.mode !== 'HOUSIE_99' ||
      roomState.phase !== 'PLAYING' ||
      roomState.autoDrawIntervalSec <= 0 ||
      roomState.calledNumbers.length >= 99
    ) {
      return;
    }

    const timer = setInterval(() => {
      drawHousieNumber();
    }, roomState.autoDrawIntervalSec * 1000);

    return () => clearInterval(timer);
  }, [
    roomState?.mode,
    roomState?.phase,
    roomState?.autoDrawIntervalSec,
    roomState?.calledNumbers.length,
    drawHousieNumber,
  ]);

  const toggleDaubNumber = useCallback(
    (num: number): boolean => {
      const cur = stateRef.current;
      if (!cur || cur.phase === 'LOBBY') {
        pushToast('Wait for the Host to start the game before marking numbers.', 'info');
        return false;
      }
      if (!cur.calledNumbers.includes(num)) {
        soundEngine.playError();
        if (cur.mode === 'BINGO_25' && cur.activeTurnPlayerId !== myPlayerId) {
          const activeName =
            cur.players.find((p) => p.id === cur.activeTurnPlayerId)?.name ||
            'another player';
          pushToast(
            `${num} isn't called yet — wait for ${activeName}'s turn.`,
            'error'
          );
        } else {
          pushToast(`Number ${num} hasn't been called yet.`, 'error');
        }
        return false;
      }

      soundEngine.playDaub();
      setDaubedNumbers((prev) =>
        prev.includes(num) ? prev.filter((n) => n !== num) : [...prev, num]
      );
      return true;
    },
    [pushToast]
  );

  const claimWin = useCallback(
    (pattern: PatternId) => {
      const cur = stateRef.current;
      if (!cur || cur.phase !== 'PLAYING' || !myPlayerId) return;

      if (isHostRef.current) {
        hostHandleClaimWin(myPlayerId, pattern, daubedNumbers);
      } else if (hostConnRef.current?.open) {
        hostConnRef.current.send({
          type: 'CLAIM_WIN',
          pattern,
          daubedNumbers,
        } satisfies ClientMessage);
      }
    },
    [daubedNumbers, hostHandleClaimWin, myPlayerId]
  );

  const playAgain = useCallback(() => {
    const cur = stateRef.current;
    if (!isHostRef.current || !cur) return;

    const updatedPlayers = cur.players.map((p) => {
      const freshTicket = isTicketMode(cur.mode)
        ? generateTicketForMode(cur.mode)
        : null;
      if (freshTicket) {
        ticketsByPlayerIdRef.current.set(p.id, freshTicket);
      } else {
        ticketsByPlayerIdRef.current.delete(p.id);
      }
      if (p.id === cur.hostId) {
        setMyTicket(freshTicket);
      } else {
        const conn = clientConnsRef.current.get(p.id);
        if (conn?.open) {
          conn.send({
            type: 'NEW_ROUND_TICKET',
            ticket: freshTicket,
          } satisfies HostMessage);
        }
      }
      return { ...p, daubCount: 0 };
    });

    setDaubedNumbers([]);
    setLatestWinnerBanner(null);

    const slDiff = cur.snakesLaddersDifficulty ?? 'EASY';

    broadcastState({
      ...cur,
      phase: 'LOBBY',
      calledNumbers: [],
      currentNumber: null,
      activeTurnPlayerId: null,
      turnIndex: 0,
      winners: [],
      roundNumber: cur.roundNumber + 1,
      autoDrawIntervalSec: 0,
      players: updatedPlayers,
      snakesLaddersState:
        cur.mode === 'SNAKES_LADDERS'
          ? createInitialSnakesLaddersState(updatedPlayers, slDiff)
          : null,
      ludoState:
        cur.mode === 'LUDO' ? createInitialLudoState(updatedPlayers) : null,
      candyLandState:
        cur.mode === 'CANDY_LAND'
          ? createInitialCandyLandState(updatedPlayers)
          : null,
    });
  }, [broadcastState]);

  const rollBoardDice = useCallback(() => {
    const cur = stateRef.current;
    if (!cur || cur.phase !== 'PLAYING' || !myPlayerId) return;
    if (cur.activeTurnPlayerId !== myPlayerId) return;
    if (cur.mode !== 'SNAKES_LADDERS' && cur.mode !== 'LUDO') return;
    if (cur.mode === 'LUDO' && cur.ludoState?.pendingRoll !== null) return;

    if (isHostRef.current) {
      hostHandleRollBoardDice(myPlayerId);
    } else if (hostConnRef.current?.open) {
      hostConnRef.current.send({ type: 'ROLL_BOARD_DICE' } satisfies ClientMessage);
    }
  }, [hostHandleRollBoardDice, myPlayerId]);

  const moveLudoToken = useCallback(
    (tokenIndex: number) => {
      const cur = stateRef.current;
      if (
        !cur ||
        cur.phase !== 'PLAYING' ||
        cur.mode !== 'LUDO' ||
        !myPlayerId ||
        cur.activeTurnPlayerId !== myPlayerId ||
        cur.ludoState?.pendingRoll === null
      ) {
        return;
      }

      if (isHostRef.current) {
        hostHandleMoveLudoToken(myPlayerId, tokenIndex);
      } else if (hostConnRef.current?.open) {
        hostConnRef.current.send({
          type: 'MOVE_LUDO_TOKEN',
          tokenIndex,
        } satisfies ClientMessage);
      }
    },
    [hostHandleMoveLudoToken, myPlayerId]
  );

  const drawCandyCard = useCallback(() => {
    const cur = stateRef.current;
    if (
      !cur ||
      cur.phase !== 'PLAYING' ||
      cur.mode !== 'CANDY_LAND' ||
      !myPlayerId ||
      cur.activeTurnPlayerId !== myPlayerId
    ) {
      return;
    }
    if (isHostRef.current) {
      hostHandleDrawCandyCard(myPlayerId);
    } else if (hostConnRef.current?.open) {
      hostConnRef.current.send({ type: 'DRAW_CANDY_CARD' } satisfies ClientMessage);
    }
  }, [hostHandleDrawCandyCard, myPlayerId]);

  const updateMyCoinPack = useCallback(
    (coinPack: CoinIconPackId) => {
      if (!isValidCoinPackId(coinPack)) return;
      saveCoinPack(coinPack);
      const cur = stateRef.current;
      if (!cur || !myPlayerId) return;
      if (isHostRef.current) {
        hostHandleSetCoinPack(myPlayerId, coinPack);
      } else if (hostConnRef.current?.open) {
        hostConnRef.current.send({
          type: 'SET_COIN_PACK',
          coinPack,
        } satisfies ClientMessage);
      }
    },
    [hostHandleSetCoinPack, myPlayerId]
  );

  const finishRoundEarly = useCallback(() => {
    const cur = stateRef.current;
    if (!isHostRef.current || !cur) return;
    broadcastState({
      ...cur,
      phase: 'FINISHED',
      autoDrawIntervalSec: 0,
    });
  }, [broadcastState]);

  const shareThemeToRoom = useCallback(
    (themeCfg: CustomThemeConfig) => {
      const cur = stateRef.current;
      if (!cur || !myPlayerId) return;

      const payload: SharedThemePayload['theme'] = {
        name: themeCfg.name,
        isLight: themeCfg.isLight,
        backgroundColor: themeCfg.backgroundColor,
        accentColor: themeCfg.accentColor,
        secondaryColor: themeCfg.secondaryColor,
        imageDataUrl: themeCfg.imageDataUrl,
      };

      if (isHostRef.current) {
        hostHandleShareTheme(myPlayerId, payload);
        pushToast(`Shared "${themeCfg.name}" with the room!`, 'success');
      } else if (hostConnRef.current?.open) {
        hostConnRef.current.send({
          type: 'SHARE_THEME',
          theme: payload,
        } satisfies ClientMessage);
        pushToast(`Shared "${themeCfg.name}" with the room!`, 'success');
      }
    },
    [hostHandleShareTheme, myPlayerId, pushToast]
  );

  const isHost = useMemo(
    () => Boolean(roomState && myPlayerId && roomState.hostId === myPlayerId),
    [roomState, myPlayerId]
  );

  const endGameForAll = useCallback(() => {
    if (!isHostRef.current) return;
    const msg: HostMessage = {
      type: 'ROOM_CLOSED',
      reason: 'Host ended the game and closed the room.',
    };
    clientConnsRef.current.forEach((conn) => {
      if (conn.open) {
        try {
          conn.send(msg);
        } catch {}
      }
    });
    setTimeout(() => {
      leaveRoom();
    }, 120);
  }, [leaveRoom]);

  return {
    connectionPhase,
    signalingStatus,
    roomState,
    myPlayerId,
    isHost,
    myTicket,
    daubedNumbers,
    autoDaub,
    setAutoDaub,
    hostAccessKey,
    pendingAuthInfo,
    errorMessage,
    setErrorMessage,
    toasts,
    latestWinnerBanner,
    sharedRoomThemes,
    dismissWinnerBanner: () => setLatestWinnerBanner(null),
    createRoom,
    joinRoom,
    leaveRoom,
    endGameForAll,
    reconnectHost,
    shuffleTicket,
    updateHousiePrizeLimits,
    startGame,
    pickBingoNumber,
    drawHousieNumber,
    setAutoDrawInterval,
    toggleDaubNumber,
    claimWin,
    rollBoardDice,
    moveLudoToken,
    drawCandyCard,
    updateMyCoinPack,
    playAgain,
    finishRoundEarly,
    shareThemeToRoom,
  };
}
