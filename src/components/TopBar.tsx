export type AppView = 'studio' | 'queue' | 'formats';

interface TopBarProps {
  activeView: AppView;
  activeJobCount: number;
  onNavigate: (view: AppView) => void;
  onNewVideo: () => void;
}

export function TopBar({ activeView, activeJobCount, onNavigate, onNewVideo }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 h-14 border-b border-[#252A33] bg-[#0D0F12]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-full max-w-[1600px] items-center justify-between gap-2 px-3 sm:gap-8 sm:px-6">
        {/* Zone 1: Single-element brand wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('studio')}
          className="text-sm sm:text-base font-semibold tracking-tight text-[#F2F4F8] whitespace-nowrap shrink-0 cursor-pointer hover:text-[#E5A032] transition-colors"
        >
          ClearFrame
        </button>

        {/* Zone 2: Concise single-line navigation links */}
        <nav aria-label="Primary" className="flex items-center gap-3 sm:gap-7">
          <button
            type="button"
            onClick={() => onNavigate('studio')}
            className={`relative py-1 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeView === 'studio'
                ? 'text-[#F2F4F8]'
                : 'text-[#9AA2B1] hover:text-[#F2F4F8]'
            }`}
          >
            Studio
            {activeView === 'studio' && (
              <span className="absolute right-0 -bottom-[17px] left-0 h-[2px] bg-[#E5A032]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onNavigate('queue')}
            className={`relative py-1 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeView === 'queue'
                ? 'text-[#F2F4F8]'
                : 'text-[#9AA2B1] hover:text-[#F2F4F8]'
            }`}
          >
            {activeJobCount > 0 ? `Queue (${activeJobCount})` : 'Queue'}
            {activeView === 'queue' && (
              <span className="absolute right-0 -bottom-[17px] left-0 h-[2px] bg-[#E5A032]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onNavigate('formats')}
            className={`relative py-1 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeView === 'formats'
                ? 'text-[#F2F4F8]'
                : 'text-[#9AA2B1] hover:text-[#F2F4F8]'
            }`}
          >
            Formats
            {activeView === 'formats' && (
              <span className="absolute right-0 -bottom-[17px] left-0 h-[2px] bg-[#E5A032]" />
            )}
          </button>
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onNewVideo}
            className="rounded-md bg-[#E5A032] px-2.5 sm:px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#0D0F12] whitespace-nowrap shrink-0 cursor-pointer hover:bg-[#F0AE42] transition-colors min-h-[36px]"
          >
            New Video
          </button>
        </div>
      </div>
    </header>
  );
}
