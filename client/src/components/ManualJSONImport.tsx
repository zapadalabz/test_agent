// client/src/components/ManualJSONImport.tsx
import React, { useState } from 'react';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

interface ManualJSONImportProps {
  onImportSuccess: (question: any) => void;
}

const VALID_COMMAND_TERMS = new Set([
  // AO1
  'State', 'Define', 'List', 'Label', 'Draw', 'Write down', 'Measure',
  // AO2
  'Calculate', 'Describe', 'Outline', 'Annotate', 'Distinguish', 'Estimate', 'Identify', 'Plot',
  // AO3
  'Explain', 'Evaluate', 'Discuss', 'Suggest', 'Deduce', 'Determine',
  'Show', 'Show that', 'Sketch', 'Predict', 'Justify', 'Compare', 'Compare and contrast', 'Derive'
]);

const COMMAND_TERM_ALIASES: Record<string, string> = {
  'compute': 'Calculate',
  'find': 'Calculate',
  'solve': 'Calculate',
  'prove': 'Show that',
  'graph': 'Plot',
  'contrast': 'Compare and contrast',
  'comment': 'Discuss',
  'design': 'Suggest',
  'construct': 'Draw'
};

const normalizeAssets = (assets: any): any[] => {
  if (!Array.isArray(assets)) return [];

  return assets
    .map((asset: any) => {
      if (!asset || typeof asset !== 'object') return null;

      if (asset.type === 'tikz') {
        const rawCode = String(asset.tikz_code || asset.code || asset.tikz || '').trim();
        if (!rawCode) return null;
        const wrappedCode = rawCode.includes('\\begin{tikzpicture}')
          ? rawCode
          : `\\begin{tikzpicture}\n${rawCode}\n\\end{tikzpicture}`;
        const fallbackPrompt = asset.fallback_prompt || asset.generated_prompt || asset.prompt || '';
        return {
          type: 'tikz',
          tikz_code: wrappedCode,
          ...(fallbackPrompt ? { fallback_prompt: String(fallbackPrompt) } : {})
        };
      }

      if (asset.type === 'image') {
        const prompt = asset.generated_prompt || asset.spec || asset.description || '';
        const imgData = asset.image_data || undefined;
        if (!imgData && !prompt) return null;
        return {
          type: 'image',
          ...(imgData ? { image_data: imgData } : {}),
          ...(prompt ? { generated_prompt: prompt } : {})
        };
      }

      if (asset.type === 'table') {
        const tableData = asset.table_data || asset.table_markdown || asset.markdown || '';
        if (!tableData) return null;
        return {
          type: 'table',
          table_data: String(tableData)
        };
      }

      if (asset.type === 'plot') {
        const rawPlot = asset.plot_data || asset;
        if (!rawPlot || !Array.isArray(rawPlot.x_data) || !Array.isArray(rawPlot.y_data)) return null;
        const chartType = ['line', 'scatter', 'bar'].includes(rawPlot.chart_type)
          ? rawPlot.chart_type
          : 'line';
        return {
          type: 'plot',
          plot_data: {
            chart_type: chartType,
            x_label: String(rawPlot.x_label || 'x'),
            y_label: String(rawPlot.y_label || 'y'),
            x_data: rawPlot.x_data.map(Number),
            y_data: rawPlot.y_data.map(Number)
          }
        };
      }

      return null;
    })
    .filter(Boolean);
};

const normalizeCommandTerm = (rawTerm: any): string => {
  const trimmed = String(rawTerm || '').trim();
  if (!trimmed) return 'Explain';

  // Case-insensitive match against valid IB command terms
  for (const valid of VALID_COMMAND_TERMS) {
    if (valid.toLowerCase() === trimmed.toLowerCase()) {
      return valid;
    }
  }

  const alias = COMMAND_TERM_ALIASES[trimmed.toLowerCase()];
  return alias || 'Explain';
};

const normalizePointType = (rawType: any): 'Mandatory' | 'Alternative (OWTTE)' | 'Do Not Accept (DNA)' => {
  const t = String(rawType || '').trim().toLowerCase();
  if (t.includes('owtte') || t.includes('alternative')) return 'Alternative (OWTTE)';
  if (t.includes('dna') || t.includes('do not accept')) return 'Do Not Accept (DNA)';
  return 'Mandatory';
};

const normalizeQuestionPayload = (raw: any): any => {
  const item = { ...raw };

  // Normalize Question_Type aliases
  const qType = String(item.Question_Type || item.type || '').trim();
  if (qType.toUpperCase() === 'MCQ') {
    item.Question_Type = 'MCQ';
  } else if (qType.toLowerCase().includes('structured') || qType.toUpperCase() === 'FRQ') {
    item.Question_Type = 'Structured_Question';
  }

  // Normalize Stem
  const stemText = typeof item.Stem === 'string' ? item.Stem : (item.Stem?.text ?? item.stem ?? '');
  const stemAssets = normalizeAssets(item.Stem?.assets ?? item.assets);
  item.Stem = {
    text: String(stemText),
    assets: stemAssets
  };

  if (item.Question_Type === 'MCQ') {
    // Clamp MCQ AO_Level strictly to ['AO1', 'AO2']
    const rawAO = String(item.AO_Level || item.AO_level || item.ao || 'AO2').toUpperCase();
    item.AO_Level = rawAO === 'AO1' ? 'AO1' : 'AO2';

    const rawOptions = item.Options || item.options || [];
    const labels = ['A', 'B', 'C', 'D'];
    item.Options = rawOptions.slice(0, 4).map((opt: any, idx: number) => ({
      label: labels.includes(String(opt?.label).toUpperCase()) ? String(opt.label).toUpperCase() : labels[idx],
      text: String(opt?.text ?? opt ?? '')
    }));

    const ans = String(item.Correct_Answer || item.correctAnswer || 'A').trim().toUpperCase();
    item.Correct_Answer = labels.includes(ans) ? ans : 'A';
    item.Distractor_Rationale = String(item.Distractor_Rationale || item.rationale || 'See markscheme.');
  } else if (item.Question_Type === 'Structured_Question') {
    const rawParts = item.Parts || item.parts || [];
    item.Parts = rawParts.map((part: any, idx: number) => {
      const rawAO = String(part.AO_level || part.AO_Level || part.ao || 'AO2').toUpperCase();
      const validAO = ['AO1', 'AO2', 'AO3'].includes(rawAO) ? rawAO : 'AO2';
      const commandTerm = normalizeCommandTerm(part.command_term || part.commandTerm);

      // Strip accidentally repeated leading command term from part text
      let partText = String(part.text || '').trim();
      if (partText.toLowerCase().startsWith(commandTerm.toLowerCase())) {
        partText = partText.slice(commandTerm.length).replace(/^[:\s]+/, '').trim();
      }

      return {
        part_label: String(part.part_label || part.label || String.fromCharCode(97 + idx)),
        AO_level: validAO,
        command_term: commandTerm,
        text: partText,
        assets: normalizeAssets(part.assets),
        marks: Math.max(1, Math.round(Number(part.marks) || 1))
      };
    });

    const rawMS = item.Markscheme || item.markscheme || [];
    item.Markscheme = rawMS.map((ms: any, idx: number) => ({
      part_label: String(ms.part_label || item.Parts[idx]?.part_label || String.fromCharCode(97 + idx)),
      points: Array.isArray(ms.points)
        ? ms.points.map((pt: any) => ({
            text: String(pt?.text ?? pt ?? ''),
            point_type: normalizePointType(pt?.point_type)
          }))
        : []
    }));
  }

  return item;
};

export const ManualJSONImport: React.FC<ManualJSONImportProps> = ({ onImportSuccess }) => {
  const [jsonInput, setJsonInput] = useState('');
  const [status, setStatus] = useState<{ type: 'idle' | 'loading' | 'success' | 'error'; message: string }>({
    type: 'idle',
    message: ''
  });

  const handleImport = async () => {
    setStatus({ type: 'loading', message: 'Importing...' });

    // Strip markdown ```json fences and ONLY single-backslash markdown escapes (\_, \[, \]),
    // preserving valid double-escaped JSON LaTeX sequences (\_, \[, \]).
    const cleanedInput = jsonInput
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .replace(/(?<!\\)\\([_\[\]])/g, '$1');

    let parsedJSON;
    try {
      parsedJSON = JSON.parse(cleanedInput);
    } catch {
      setStatus({ type: 'error', message: 'Invalid JSON format. Check for missing brackets or unescaped backslashes.' });
      return;
    }

    const rawItems = Array.isArray(parsedJSON)
      ? parsedJSON
      : Array.isArray(parsedJSON.questions)
        ? parsedJSON.questions
        : [parsedJSON];

    try {
      let importedCount = 0;

      for (const rawItem of rawItems) {
        const normalizedItem = normalizeQuestionPayload(rawItem);

        const response = await fetch(`${API_URL}/api/generate/import`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(normalizedItem)
        });

        const data = await response.json();
        if (!response.ok) {
          throw new Error(
            `Question ${importedCount + 1}: ${data.error || data.message || 'Import failed'}`
          );
        }

        onImportSuccess(data.question);
        importedCount++;
      }

      setStatus({
        type: 'success',
        message: `Successfully imported ${importedCount} question${importedCount > 1 ? 's' : ''}!`
      });
      setJsonInput('');
    } catch (err: any) {
      setStatus({ type: 'error', message: err.message });
    }
  };

  return (
    <div className="bg-white p-6 rounded-lg shadow-sm border border-gray-200 mt-8 w-full">
      <h3 className="text-lg font-bold text-gray-800 mb-2">Manual JSON Import</h3>
      <p className="text-sm text-gray-500 mb-4">
        Paste a single question JSON object or a full exam JSON array from Gemini to inject directly into your test layout.
      </p>

      <textarea
        className="w-full h-48 p-3 border border-gray-300 rounded-md font-mono text-sm shadow-inner focus:ring-blue-500 focus:border-blue-500"
        placeholder='[ { "Question_Type": "MCQ", ... }, { "Question_Type": "Structured_Question", ... } ]'
        value={jsonInput}
        onChange={(e) => setJsonInput(e.target.value)}
      />

      <div className="flex items-center justify-between mt-4">
        <div className="flex-1 pr-4">
          {status.type === 'error' && <p className="text-sm font-bold text-red-600">{status.message}</p>}
          {status.type === 'success' && <p className="text-sm font-bold text-green-600">{status.message}</p>}
        </div>
        <button
          onClick={handleImport}
          disabled={!jsonInput.trim() || status.type === 'loading'}
          className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-6 rounded disabled:opacity-50 transition-colors"
        >
          {status.type === 'loading' ? 'Saving...' : 'Import Question(s)'}
        </button>
      </div>
    </div>
  );
};
