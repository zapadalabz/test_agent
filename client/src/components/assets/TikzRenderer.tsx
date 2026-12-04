// client/src/components/assets/TikzRenderer.tsx
import React, { useEffect, useRef, useState } from 'react';

interface TikzRendererProps {
  tikzCode: string;
  fallbackPrompt?: string;
}

const ensureTikzEnvironment = (rawCode: string): string => {
  const trimmed = (rawCode || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('\\begin{tikzpicture}')) {
    return trimmed;
  }
  return `\\begin{tikzpicture}\n${trimmed}\n\\end{tikzpicture}`;
};

export const TikzRenderer: React.FC<TikzRendererProps> = ({ tikzCode, fallbackPrompt }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [workingCode, setWorkingCode] = useState<string>(() => ensureTikzEnvironment(tikzCode));
  const [draftCode, setDraftCode] = useState<string>(() => ensureTikzEnvironment(tikzCode));
  const [isEditingCode, setIsEditingCode] = useState<boolean>(false);
  const [renderStatus, setRenderStatus] = useState<'compiling' | 'ready' | 'timeout'>('compiling');
  const [copiedType, setCopiedType] = useState<'tikz' | 'prompt' | null>(null);
  const [manualOverrideUrl, setManualOverrideUrl] = useState<string | null>(null);

  useEffect(() => {
    const normalized = ensureTikzEnvironment(tikzCode);
    setWorkingCode(normalized);
    setDraftCode(normalized);
  }, [tikzCode]);

  useEffect(() => {
    if (manualOverrideUrl || !containerRef.current || !workingCode) return;

    const host = containerRef.current;
    host.innerHTML = '';
    setRenderStatus('compiling');

    // Create the <script type="text/tikz"> element imperatively inside an isolated ref
    // so TikZJax can safely replace it with <svg> without breaking React's virtual DOM.
    const scriptEl = document.createElement('script');
    scriptEl.type = 'text/tikz';
    scriptEl.setAttribute('data-show-console', 'true');
    scriptEl.textContent = workingCode;
    host.appendChild(scriptEl);

    const observer = new MutationObserver(() => {
      if (host.querySelector('svg')) {
        setRenderStatus('ready');
        observer.disconnect();
      }
    });
    observer.observe(host, { childList: true, subtree: true });

    const timeoutId = window.setTimeout(() => {
      if (!host.querySelector('svg')) {
        setRenderStatus('timeout');
      }
    }, 8000);

    return () => {
      observer.disconnect();
      window.clearTimeout(timeoutId);
    };
  }, [workingCode, manualOverrideUrl]);

  const handleCopy = (text: string, type: 'tikz' | 'prompt') => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedType(type);
      setTimeout(() => setCopiedType(null), 2000);
    });
  };

  const handleOverrideUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const url = URL.createObjectURL(e.target.files[0]);
      setManualOverrideUrl(url);
    }
  };

  return (
    <div className="w-full max-w-xl my-4 flex flex-col items-center">
      <div className="relative group w-full bg-white border border-gray-200 rounded-md p-6 flex flex-col items-center justify-center min-h-[160px] shadow-sm print:border-none print:shadow-none print:p-2">
        {manualOverrideUrl ? (
          <div className="flex flex-col items-center">
            <img src={manualOverrideUrl} alt="Manual Diagram Override" className="max-w-md rounded" />
            <button
              type="button"
              onClick={() => setManualOverrideUrl(null)}
              className="mt-2 text-xs text-blue-600 underline print:hidden"
            >
              Revert to TikZ Vector
            </button>
          </div>
        ) : (
          <>
            {renderStatus === 'compiling' && (
              <p className="text-xs text-gray-400 animate-pulse mb-2 print:hidden">
                Compiling TikZ vector graphic...
              </p>
            )}
            <div
              ref={containerRef}
              className="tikz-svg-container flex items-center justify-center overflow-x-auto w-full"
            />
            {renderStatus === 'timeout' && (
              <div className="mt-3 text-center bg-amber-50 border border-amber-200 rounded p-3 w-full print:hidden">
                <p className="text-xs font-semibold text-amber-800">
                  Browser TikZ preview timed out or encountered an unsupported command (it may still compile in full LaTeX).
                </p>
                {fallbackPrompt && (
                  <p className="text-xs text-gray-600 italic mt-1">
                    Fallback Raster Prompt: "{fallbackPrompt}"
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {/* Teacher Toolbar (hidden when printing) */}
        <div className="mt-3 flex flex-wrap gap-2 opacity-0 group-hover:opacity-100 transition-opacity print:hidden">
          <button
            type="button"
            onClick={() => setIsEditingCode((prev) => !prev)}
            className="text-xs bg-gray-100 hover:bg-gray-200 text-gray-700 px-2.5 py-1 rounded border border-gray-300"
          >
            {isEditingCode ? 'Hide TikZ Source' : 'Edit TikZ'}
          </button>

          <button
            type="button"
            onClick={() => handleCopy(workingCode, 'tikz')}
            className="text-xs bg-gray-100 hover:bg-gray-200 text-gray-700 px-2.5 py-1 rounded border border-gray-300"
          >
            {copiedType === 'tikz' ? 'Copied TikZ!' : 'Copy TikZ'}
          </button>

          {fallbackPrompt && (
            <button
              type="button"
              onClick={() => handleCopy(fallbackPrompt, 'prompt')}
              title={fallbackPrompt}
              className="text-xs bg-amber-50 hover:bg-amber-100 text-amber-800 px-2.5 py-1 rounded border border-amber-300"
            >
              {copiedType === 'prompt' ? 'Copied Fallback Prompt!' : 'Copy Raster Prompt'}
            </button>
          )}

          <label className="text-xs bg-gray-100 hover:bg-gray-200 text-gray-700 px-2.5 py-1 rounded border border-gray-300 cursor-pointer">
            Upload Raster Override
            <input type="file" accept="image/*" className="hidden" onChange={handleOverrideUpload} />
          </label>
        </div>
      </div>

      {/* Live TikZ Code Editor Drawer */}
      {isEditingCode && (
        <div className="w-full mt-2 bg-gray-900 text-gray-100 p-3 rounded-md shadow-inner print:hidden">
          <textarea
            value={draftCode}
            onChange={(e) => setDraftCode(e.target.value)}
            rows={7}
            className="w-full bg-gray-800 text-green-300 font-mono text-xs p-2 rounded border border-gray-700 focus:outline-none focus:border-blue-400"
          />
          <div className="flex justify-end gap-2 mt-2">
            <button
              type="button"
              onClick={() => setWorkingCode(ensureTikzEnvironment(draftCode))}
              className="text-xs bg-blue-600 hover:bg-blue-700 text-white font-semibold px-3 py-1 rounded"
            >
              Re-compile Preview
            </button>
          </div>
        </div>
      )}
    </div>
  );
};