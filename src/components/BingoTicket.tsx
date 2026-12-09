import { motion } from 'motion/react';
import { Check } from 'lucide-react';
import { BingoTicket as BingoTicketType } from '../types/game';
import { CompletedBingoLine } from '../utils/tickets';

interface BingoTicketProps {
  ticket: BingoTicketType;
  calledSet: Set<number>;
  daubedSet: Set<number>;
  winningCellKeys: Set<string>;
  completedLines?: CompletedBingoLine[];
  currentNumber: number | null;
  canPickUncalled?: boolean;
  previewMode?: boolean;
  onCellTap: (num: number) => void;
}

const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'];

function getLineCoordinates(line: CompletedBingoLine) {
  if (line.kind === 'horizontal') {
    const y = 9.2 + line.index * 20.4;
    return { x1: 4, y1: y, x2: 96, y2: y };
  }
  if (line.kind === 'vertical') {
    const x = 9.2 + line.index * 20.4;
    return { x1: x, y1: 4, x2: x, y2: 96 };
  }
  if (line.index === 0) {
    return { x1: 5, y1: 5, x2: 95, y2: 95 };
  }
  return { x1: 95, y1: 5, x2: 5, y2: 95 };
}

export function BingoTicket({
  ticket,
  calledSet,
  daubedSet,
  winningCellKeys,
  completedLines = [],
  currentNumber,
  canPickUncalled = false,
  previewMode = false,
  onCellTap,
}: BingoTicketProps) {
  const completedCount = completedLines.length;

  return (
    <div className="mx-auto w-full max-w-md select-none">
      {/* B-I-N-G-O Straight Line Progress Strip */}
      {!previewMode && (
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="grid flex-1 grid-cols-5 gap-2">
            {BINGO_LETTERS.map((letter, idx) => {
              const lit = idx < completedCount;
              return (
                <div
                  key={letter}
                  className={`flex h-9 items-center justify-center rounded-xl border font-display text-sm font-extrabold transition-all ${
                    lit
                      ? 'theme-secondary-box shadow-sm'
                      : 'theme-panel theme-text-muted'
                  }`}
                >
                  {letter}
                </div>
              );
            })}
          </div>
          <span className="shrink-0 font-mono text-xs font-bold theme-text-muted tabular-nums">
            {completedCount}/5 lines
          </span>
        </div>
      )}

      {/* 5x5 Ticket Grid with SVG Straight Line Overlays */}
      <div className="relative">
        <div className="grid grid-cols-5 gap-2 sm:gap-2.5">
          {ticket.map((row, rIdx) =>
            row.map((num, cIdx) => {
              const isCalled = calledSet.has(num);
              const isDaubed = daubedSet.has(num);
              const isCurrent = currentNumber === num;
              const isWinningCell = winningCellKeys.has(`${rIdx}-${cIdx}`);

              const tileStyle = isWinningCell
                ? {
                    background: 'var(--tile-win-bg)',
                    borderColor: 'var(--tile-win-border)',
                    color: 'var(--tile-win-text)',
                  }
                : isDaubed
                ? {
                    background: 'var(--tile-daubed-bg)',
                    borderColor: 'var(--tile-daubed-border)',
                    color: 'var(--tile-daubed-text)',
                  }
                : isCurrent
                ? {
                    background: 'var(--secondary-soft)',
                    borderColor: 'var(--secondary)',
                    color: 'var(--secondary-text)',
                  }
                : isCalled
                ? {
                    background: 'var(--tile-called-bg)',
                    borderColor: 'var(--tile-called-border)',
                    color: 'var(--tile-called-text)',
                  }
                : {
                    background: 'var(--tile-bg)',
                    borderColor: canPickUncalled
                      ? 'var(--accent-border)'
                      : 'var(--tile-border)',
                    color: 'var(--tile-text)',
                  };

              return (
                <motion.button
                  key={`${rIdx}-${cIdx}-${num}`}
                  type="button"
                  disabled={previewMode}
                  onClick={() => onCellTap(num)}
                  whileTap={previewMode ? undefined : { scale: 0.9 }}
                  animate={isDaubed ? { scale: [1, 1.09, 1] } : { scale: 1 }}
                  transition={{
                    type: 'tween',
                    duration: 0.22,
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  style={tileStyle}
                  aria-label={`Number ${num}${isDaubed ? ', marked' : ''}${
                    isCalled ? ', called' : canPickUncalled ? ', tap to call' : ''
                  }`}
                  className={`ds-tile relative flex aspect-square min-h-[48px] items-center justify-center border-2 font-display text-lg font-extrabold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:text-xl ${
                    isWinningCell ? 'ds-tile-win' : isDaubed ? 'ds-tile-lit' : ''
                  } ${
                    previewMode
                      ? 'cursor-default'
                      : 'cursor-pointer hover:brightness-105'
                  }`}
                >
                  <span>{num}</span>

                  {isDaubed && (
                    <motion.span
                      initial={{ scale: 0, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ type: 'spring', stiffness: 600, damping: 22 }}
                      className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full shadow"
                      style={{
                        backgroundColor: isWinningCell
                          ? 'var(--secondary)'
                          : 'var(--accent)',
                        color: '#FFFFFF',
                      }}
                    >
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </motion.span>
                  )}
                </motion.button>
              );
            })
          )}
        </div>

        {/* Straight Line Strike-Throughs: Horizontal, Vertical & Diagonal */}
        {completedLines.length > 0 && (
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            {completedLines.map((line) => {
              const coords = getLineCoordinates(line);
              return (
                <motion.line
                  key={`${line.kind}-${line.index}`}
                  x1={coords.x1}
                  y1={coords.y1}
                  x2={coords.x2}
                  y2={coords.y2}
                  stroke="#F59E0B"
                  strokeOpacity={0.85}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
                />
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}
