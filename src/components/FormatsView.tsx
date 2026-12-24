import { useState } from 'react';
import { Search } from 'lucide-react';
import { SUPPORTED_FORMATS } from '../lib/videoMath';

export function FormatsView() {
  const [query, setQuery] = useState('');

  const filtered = SUPPORTED_FORMATS.filter((item) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      item.extension.toLowerCase().includes(q) ||
      item.containerName.toLowerCase().includes(q) ||
      item.commonUse.toLowerCase().includes(q)
    );
  });

  return (
    <main className="mx-auto w-full max-w-[1160px] flex-1 px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex flex-col justify-between gap-4 border-b border-[#252A33] pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F2F4F8]">
            Supported Video Formats
          </h1>
          <p className="mt-1 text-sm text-[#9AA2B1]">
            Any container decoded by FFmpeg is accepted. Formats that browsers cannot play
            directly automatically receive a fast preview proxy.
          </p>
        </div>

        <label className="relative block w-full sm:w-64">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#6C7586]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter extension or codec…"
            aria-label="Filter supported video formats"
            className="h-9 w-full rounded-md border border-[#252A33] bg-[#14171C] pr-3 pl-9 text-sm text-[#F2F4F8] placeholder:text-[#6C7586]"
          />
        </label>
      </div>

      <div className="mt-6 overflow-x-auto rounded-xl border border-[#252A33] bg-[#14171C]">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-[#252A33] text-xs text-[#6C7586]">
              <th className="px-4 py-3 font-medium">Extension</th>
              <th className="px-4 py-3 font-medium">Container</th>
              <th className="px-4 py-3 font-medium">Typical Source</th>
              <th className="px-4 py-3 font-medium">Preview</th>
              <th className="px-4 py-3 text-right font-medium">Export Format</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#252A33]">
            {filtered.map((fmt) => (
              <tr key={fmt.extension} className="hover:bg-[#191D24] transition-colors">
                <td className="px-4 py-3 font-mono text-xs font-medium text-[#E5A032]">
                  {fmt.extension}
                </td>
                <td className="px-4 py-3 text-[#F2F4F8]">{fmt.containerName}</td>
                <td className="px-4 py-3 text-[#9AA2B1]">{fmt.commonUse}</td>
                <td className="px-4 py-3 text-xs text-[#9AA2B1]">{fmt.previewMode}</td>
                <td className="px-4 py-3 text-right font-mono text-xs text-[#9AA2B1]">
                  MP4 (H.264)
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
