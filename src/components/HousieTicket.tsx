import { motion } from 'motion/react';
import { Check } from 'lucide-react';
import { HousieTicket as HousieTicketType } from '../types/game';

interface HousieTicketProps {
  ticket: HousieTicketType;
  calledSet: Set<number>;
  daubedSet: Set<number>;
  winningCellKeys: Set<string>;
  currentNumber: number | null;
  previewMode?: boolean;
  onCellTap: (num: number) => void;
}

const COL_LABELS = [
  '1–10',
  '11–20',
  '21–30',
  '31–40',
  '41–50',
  '51–60',
  '61–70',
  '71–80',
  '81–99',
];

export function HousieTicket({
  ticket,
  calledSet,
  daubedSet,
  winningCellKeys,
  currentNumber,
  previewMode = false,
  onCellTap,
}: HousieTicketProps) {
  return (
    <div className="w-full select-none">
      {/* Column Range Headers */}
      <div className="mb-1.5 grid grid-cols-9 gap-1 sm:gap-2">
        {COL_LABELS.map((label) => (
          <div
            key={label}
            className="text-center font-mono text-[10px] font-bold theme-text-muted tabular-nums sm:text-[11px]"
          >
            {label}
          </div>
        ))}
      </div>

      {/* 3x9 Grid */}
      <div className="space-y-1.5 sm:space-y-2">
        {ticket.map((row, rIdx) => (
          <div key={rIdx} className="grid grid-cols-9 gap-1 sm:gap-2">
            {row.map((cell, cIdx) => {
              if (cell === null) {
                return (
                  <div
                    key={`${rIdx}-${cIdx}-blank`}
                    aria-hidden="true"
                    className="flex min-h-[46px] sm:min-h-[56px] items-center justify-center rounded-xl border"
                    style={{
                      background: 'var(--tile-blank-bg)',
                      borderColor: 'var(--tile-blank-border)',
                    }}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--tile-blank-dot)' }}
                    />
                  </div>
                );
              }

              const isCalled = calledSet.has(cell);
              const isDaubed = daubedSet.has(cell);
              const isCurrent = currentNumber === cell;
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
                    borderColor: 'var(--tile-border)',
                    color: 'var(--tile-text)',
                  };

              return (
                <motion.button
                  key={`${rIdx}-${cIdx}-${cell}`}
                  type="button"
                  disabled={previewMode}
                  onClick={() => onCellTap(cell)}
                  whileTap={previewMode ? undefined : { scale: 0.9 }}
                  animate={isDaubed ? { scale: [1, 1.09, 1] } : { scale: 1 }}
                  transition={{
                    type: 'tween',
                    duration: 0.22,
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  style={tileStyle}
                  aria-label={`Number ${cell}${isDaubed ? ', marked' : ''}${
                    isCalled ? ', called' : ''
                  }`}
                  className={`ds-tile relative flex min-h-[46px] sm:min-h-[56px] items-center justify-center border-2 font-display text-sm font-extrabold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:text-lg ${isWinningCell ? 'ds-tile-win' : isDaubed ? 'ds-tile-lit' : ''} ${
                    previewMode
                      ? 'cursor-default'
                      : 'cursor-pointer hover:brightness-105'
                  }`}
                >
                  <span>{cell}</span>
                  {isDaubed && (
                    <motion.span
                      initial={{ scale: 0, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ type: 'spring', stiffness: 600, damping: 22 }}
                      className="absolute right-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full shadow"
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
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
