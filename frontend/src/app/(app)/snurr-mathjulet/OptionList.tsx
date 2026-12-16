'use client';

import type { Recipe } from '@/lib/mock-data';
import type { Takeaway } from '@/lib/services/takeaway.service';

/** One thing the wheel can land on. Recipe and takeaway ids overlap, hence the key. */
export type WheelOption =
  | { kind: 'recipe'; key: string; label: string; recipe: Recipe }
  | { kind: 'takeaway'; key: string; label: string; takeaway: Takeaway };

export interface OptionCandidate {
  option: WheelOption;
  color: string;
}

interface OptionListProps {
  candidates: OptionCandidate[];
  excludedKeys: string[];
  onToggleOption: (key: string) => void;
  onIncludeAll: () => void;
}

export default function OptionList({
  candidates,
  excludedKeys,
  onToggleOption,
  onIncludeAll,
}: OptionListProps) {
  const excludedCount = candidates.filter(c => excludedKeys.includes(c.option.key)).length;
  const includedCount = candidates.length - excludedCount;

  if (candidates.length === 0) return null;

  return (
    <div className="w-full">
      <div className="flex items-baseline justify-between mb-2">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
          Alternativer på hjulet ({includedCount} av {candidates.length})
        </p>
        {excludedCount > 0 && (
          <button
            onClick={onIncludeAll}
            className="text-sm text-gray-500 hover:text-gray-700 underline"
          >
            Inkluder alle
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
        {candidates.map(({ option, color }) => {
          const included = !excludedKeys.includes(option.key);
          return (
            <label
              key={option.key}
              className="flex items-center gap-2 min-w-0 cursor-pointer py-0.5 group"
            >
              <input
                type="checkbox"
                checked={included}
                onChange={() => onToggleOption(option.key)}
                className="shrink-0 w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-2 focus:ring-blue-400 cursor-pointer"
              />
              <span
                className="shrink-0 rounded-full"
                style={{
                  width: 10,
                  height: 10,
                  background: color,
                  opacity: included ? 1 : 0.3,
                }}
              />
              <span
                className={`text-sm truncate ${
                  included ? 'text-gray-700' : 'text-gray-400 line-through'
                }`}
              >
                {option.label}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
