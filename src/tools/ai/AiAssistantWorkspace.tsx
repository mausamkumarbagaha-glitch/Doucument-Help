import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  Loader2,
  MessageSquare,
  Mic,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  Zap,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { UniversalUploader } from '../../components/UniversalUploader';
import { usePlatform } from '../../context/PlatformContext';
import { buildDocxFromText, extractWordContent } from '../../services/documentService';
import { parseSpreadsheetFile } from '../../services/excelService';
import { extractPdfStructuredContent } from '../../services/pdfService';
import type { ToolDefinition } from '../../types/platform';
import { downloadBlob, stripExt } from '../../utils/fileUtils';

type StudioTab = 'analyze' | 'extract' | 'vision' | 'transcribe' | 'tts';
type AiModelMode = 'smart' | 'fast';

const AI_TASKS = [
  { id: 'summarize-pdf', label: 'Summarize PDF' },
  { id: 'summarize-word', label: 'Summarize Word Document' },
  { id: 'executive-summary', label: 'Executive Summary' },
  { id: 'contract-risks', label: 'Contract Risk & Obligation Audit' },
  { id: 'explain-simple', label: 'Explain in Simple English' },
  { id: 'technical-to-easy', label: 'Technical to Easy Language' },
  { id: 'rewrite-polish', label: 'Polish & Rewrite Professionally' },
  { id: 'translate', label: 'Translate Document' },
  { id: 'qa', label: 'Ask Questions About Document' },
  { id: 'extract-dates', label: 'Extract Important Dates' },
  { id: 'extract-contacts', label: 'Extract Names & Addresses' },
  { id: 'extract-invoice', label: 'Extract Invoice Details' },
  { id: 'extract-po', label: 'Extract Purchase Order Info' },
  { id: 'extract-quotation', label: 'Extract Quotation Details' },
  { id: 'extract-tables', label: 'Extract Tables' },
  { id: 'extract-totals', label: 'Extract Totals & Amounts' },
  { id: 'key-terms', label: 'Identify Key Terms & Clauses' },
  { id: 'meeting-notes', label: 'Create Meeting Notes' },
  { id: 'action-points', label: 'Generate Action Points' },
  { id: 'compare-docs', label: 'Compare Two Documents' },
  { id: 'missing-info', label: 'Identify Missing Information' },
  { id: 'study-flashcards', label: 'Generate Study Notes & Flashcards' },
  { id: 'email-draft', label: 'Draft Ready-to-Send Email' },
  { id: 'doc-summary', label: 'General Document Summary' },
] as const;

const OUTPUT_FORMATS = [
  { id: 'short', label: 'Short' },
  { id: 'detailed', label: 'Detailed' },
  { id: 'bullets', label: 'Bullets' },
  { id: 'table', label: 'Table' },
  { id: 'qa', label: 'Q&A' },
] as const;

const EXTRACTION_PRESETS = [
  { id: 'invoice', label: 'Invoice' },
  { id: 'receipt', label: 'Receipt' },
  { id: 'purchase-order', label: 'Purchase Order' },
  { id: 'resume', label: 'Resume / CV' },
  { id: 'contract', label: 'Contract' },
  { id: 'table-auto', label: 'Auto Table' },
] as const;

const TTS_VOICES = [
  { id: 'Kore', label: 'Kore (Clear & Balanced)' },
  { id: 'Puck', label: 'Puck (Bright & Upbeat)' },
  { id: 'Charon', label: 'Charon (Deep & Formal)' },
  { id: 'Fenrir', label: 'Fenrir (Warm & Expressive)' },
  { id: 'Zephyr', label: 'Zephyr (Calm & Crisp)' },
] as const;

const TTS_STYLES = [
  'Clear, natural, well-paced professional narrator',
  'Warm, engaging podcast host',
  'Slow, articulate study & accessibility reader',
  'Crisp executive news briefing',
];

interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

interface StructuredDataResult {
  documentType: string;
  title: string;
  summary: string;
  keyFields: Array<{ label: string; value: string }>;
  tableTitle: string;
  columns: string[];
  rows: string[][];
  model?: string;
}

function initialTabForTool(toolId?: string): StudioTab {
  if (toolId === 'ai-data-extractor') return 'extract';
  if (toolId === 'ai-vision') return 'vision';
  if (toolId === 'ai-audio-transcribe') return 'transcribe';
  if (toolId === 'ai-read-aloud') return 'tts';
  return 'analyze';
}

async function extractAnyFileText(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    const pages = await extractPdfStructuredContent(file);
    return pages.map((p) => `[Page ${p.pageNumber}]\n${p.fullText}`).join('\n\n');
  }
  if (lower.endsWith('.docx') || lower.endsWith('.doc')) {
    const { text } = await extractWordContent(file);
    return text;
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const parsed = await parseSpreadsheetFile(file);
    return parsed.sheetNames
      .map((s) => `Sheet: ${s}\n${(parsed.sheetsPreview[s] || []).map((r) => r.join(' | ')).join('\n')}`)
      .join('\n\n');
  }
  return await file.text();
}

async function consumeSseStream(
  resp: Response,
  onChunk: (chunk: string) => void
): Promise<void> {
  if (!resp.ok) {
    let msg = 'AI request failed.';
    try {
      const data = await resp.json();
      msg = data.error || msg;
    } catch {
      // ignore parse failure
    }
    throw new Error(msg);
  }
  const reader = resp.body?.getReader();
  if (!reader) throw new Error('Streaming response is not supported in this browser.');
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() || '';
    for (const ev of events) {
      const line = ev.trim();
      if (!line.startsWith('data:')) continue;
      const payloadStr = line.slice(5).trim();
      if (!payloadStr) continue;
      const parsed = JSON.parse(payloadStr) as { chunk?: string; error?: string; done?: boolean };
      if (parsed.error) throw new Error(parsed.error);
      if (parsed.chunk) onChunk(parsed.chunk);
    }
  }
}

export const AiAssistantWorkspace: React.FC<{ tool?: ToolDefinition }> = ({ tool }) => {
  const { authToken, pendingFiles, setPendingFiles } = usePlatform();
  const [activeTab, setActiveTab] = useState<StudioTab>(() => initialTabForTool(tool?.id));
  const [modelMode, setModelMode] = useState<AiModelMode>('smart');

  useEffect(() => {
    setActiveTab(initialTabForTool(tool?.id));
  }, [tool?.id]);

  // Shared document upload + pasted text for Analyze, Chat, Extract, TTS
  const [files, setFiles] = useState<File[]>([]);
  const [pastedText, setPastedText] = useState('');
  const [extractedDocCache, setExtractedDocCache] = useState<{ key: string; text: string } | null>(null);

  // Pick up files dropped from HomePage hero
  useEffect(() => {
    if (pendingFiles.length > 0 && files.length === 0) {
      setFiles(pendingFiles);
      setPendingFiles([]);
    }
  }, [pendingFiles, files.length, setPendingFiles]);

  // Tab 1: Analyze + Multi-Turn Chat
  const [analyzeSubMode, setAnalyzeSubMode] = useState<'workflows' | 'chat'>('workflows');
  const [task, setTask] = useState<string>('summarize-pdf');
  const [outputFormat, setOutputFormat] = useState<'short' | 'detailed' | 'bullets' | 'table' | 'qa'>('detailed');
  const [question, setQuestion] = useState('');
  const [targetLanguage, setTargetLanguage] = useState('Spanish');
  const [streaming, setStreaming] = useState(false);
  const [aiResult, setAiResult] = useState('');
  const [copied, setCopied] = useState(false);

  // Chat state
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  // Inline quick audio narration on AI results
  const [quickAudioUrl, setQuickAudioUrl] = useState<string | null>(null);
  const [quickAudioLoading, setQuickAudioLoading] = useState(false);

  // Tab 2: Structured JSON / Excel Data Extractor
  const [extractPreset, setExtractPreset] = useState<(typeof EXTRACTION_PRESETS)[number]['id']>('invoice');
  const [extractCustom, setExtractCustom] = useState('');
  const [extractLoading, setExtractLoading] = useState(false);
  const [structuredData, setStructuredData] = useState<StructuredDataResult | null>(null);

  // Tab 3: Vision Multimodal Scanner
  const [visionFiles, setVisionFiles] = useState<File[]>([]);
  const [visionPreviewUrl, setVisionPreviewUrl] = useState<string | null>(null);
  const [visionMode, setVisionMode] = useState<'general' | 'extract-text' | 'extract-table' | 'receipt-invoice' | 'chart-diagram'>('general');
  const [visionPrompt, setVisionPrompt] = useState('');
  const [visionLoading, setVisionLoading] = useState(false);
  const [visionResult, setVisionResult] = useState('');

  // Tab 4: Audio Transcriber + Live Mic Recorder
  const [audioFiles, setAudioFiles] = useState<File[]>([]);
  const [audioMode, setAudioMode] = useState<'clean' | 'verbatim' | 'meeting-notes'>('clean');
  const [audioLang, setAudioLang] = useState('');
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const [transcribeLoading, setTranscribeLoading] = useState(false);
  const [transcriptResult, setTranscriptResult] = useState('');

  // Tab 5: Document to Speech (TTS)
  const [ttsText, setTtsText] = useState('');
  const [ttsVoice, setTtsVoice] = useState<(typeof TTS_VOICES)[number]['id']>('Kore');
  const [ttsStyle, setTtsStyle] = useState(TTS_STYLES[0]);
  const [ttsLoading, setTtsLoading] = useState(false);
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [ttsAudioBlob, setTtsAudioBlob] = useState<Blob | null>(null);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visionFiles.length === 0) {
      setVisionPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(visionFiles[0]);
    setVisionPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [visionFiles]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatHistory, chatLoading]);

  const getPrimaryDocumentText = async (): Promise<string> => {
    if (files.length === 0) return pastedText.trim();
    const key = `${files[0].name}_${files[0].size}_${files[0].lastModified}`;
    if (extractedDocCache && extractedDocCache.key === key) {
      return extractedDocCache.text;
    }
    const text = await extractAnyFileText(files[0]);
    setExtractedDocCache({ key, text });
    return text;
  };

  // 1A. Streamed AI Workflow Analysis
  const handleStreamAnalyze = async () => {
    setError(null);
    setAiResult('');
    setQuickAudioUrl(null);
    if (files.length === 0 && !pastedText.trim()) {
      setError('Upload a document (PDF, DOCX, XLSX, CSV, TXT, MD) or paste text below.');
      return;
    }
    if (task === 'compare-docs' && files.length < 2) {
      setError('Upload 2 documents to compare them with AI.');
      return;
    }
    if (task === 'qa' && !question.trim()) {
      setError('Enter a question about your uploaded document.');
      return;
    }

    setStreaming(true);
    try {
      const primaryText = await getPrimaryDocumentText();
      if (!primaryText.trim()) {
        throw new Error('No selectable text found in this file. For scanned documents or photos, switch to the Vision AI tab.');
      }
      let secondaryText: string | undefined;
      if (task === 'compare-docs' && files.length >= 2) {
        secondaryText = await extractAnyFileText(files[1]);
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const resp = await fetch('/api/ai/analyze-stream', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          task,
          outputFormat,
          documentText: primaryText,
          secondaryDocumentText: secondaryText,
          question: question.trim() || undefined,
          targetLanguage: task === 'translate' ? targetLanguage : undefined,
          fileName: files[0]?.name || 'Pasted Document',
          modelMode,
        }),
      });

      await consumeSseStream(resp, (chunk) => {
        setAiResult((prev) => prev + chunk);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI analysis failed.');
    } finally {
      setStreaming(false);
    }
  };

  // 1B. Multi-Turn Grounded Document Chat (Streaming)
  const handleSendChat = async (customMessage?: string) => {
    const msg = (customMessage ?? chatInput).trim();
    if (!msg || chatLoading) return;
    setError(null);

    if (files.length === 0 && !pastedText.trim()) {
      setError('Upload a PDF/Word/Excel/Text file or paste document content first to chat with it.');
      return;
    }

    setChatLoading(true);
    if (!customMessage) setChatInput('');

    const priorHistory = [...chatHistory];
    setChatHistory([...priorHistory, { role: 'user', content: msg }, { role: 'assistant', content: '' }]);

    try {
      const docText = await getPrimaryDocumentText();
      if (!docText.trim()) {
        throw new Error('Could not read text from this file. For scanned images, try the Vision AI tab.');
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          documentText: docText,
          fileName: files[0]?.name || 'Pasted Document',
          history: priorHistory,
          message: msg,
          modelMode,
        }),
      });

      await consumeSseStream(resp, (chunk) => {
        setChatHistory((prev) => {
          if (prev.length === 0) return prev;
          const next = [...prev];
          next[next.length - 1] = {
            ...next[next.length - 1],
            content: next[next.length - 1].content + chunk,
          };
          return next;
        });
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Chat failed.';
      setError(errMsg);
      setChatHistory(priorHistory);
    } finally {
      setChatLoading(false);
    }
  };

  // Quick TTS narration for any AI text output
  const handleQuickNarrate = async (textToSpeak: string) => {
    if (!textToSpeak.trim()) return;
    setQuickAudioLoading(true);
    setError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/ai/tts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text: textToSpeak.slice(0, 3800),
          voice: ttsVoice,
          style: ttsStyle,
        }),
      });
      if (!resp.ok) {
        const d = await resp.json().catch(() => ({}));
        throw new Error(d.error || 'Speech generation failed.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      setQuickAudioUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate audio.');
    } finally {
      setQuickAudioLoading(false);
    }
  };

  // 2. Structured Data Extraction -> Interactive Grid + Excel/CSV/JSON Export
  const handleStructuredExtract = async () => {
    setError(null);
    setStructuredData(null);
    if (files.length === 0 && !pastedText.trim()) {
      setError('Upload a document (PDF, DOCX, XLSX, CSV, TXT) or paste text to extract structured data.');
      return;
    }

    setExtractLoading(true);
    try {
      const docText = await getPrimaryDocumentText();
      if (!docText.trim()) {
        throw new Error('Could not extract readable text. For photographed receipts or invoices, use the Vision AI tab.');
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const resp = await fetch('/api/ai/extract-json', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          documentText: docText,
          preset: extractPreset,
          customInstructions: extractCustom.trim() || undefined,
          fileName: files[0]?.name || 'Pasted Document',
          modelMode,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Structured extraction failed.');
      setStructuredData(data as StructuredDataResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Structured extraction failed.');
    } finally {
      setExtractLoading(false);
    }
  };

  const exportStructuredToExcel = () => {
    if (!structuredData) return;
    const wb = XLSX.utils.book_new();
    if (structuredData.keyFields.length > 0) {
      const metaRows = [['Field', 'Value'], ...structuredData.keyFields.map((f) => [f.label, f.value])];
      const wsMeta = XLSX.utils.aoa_to_sheet(metaRows);
      XLSX.utils.book_append_sheet(wb, wsMeta, 'Key Fields');
    }
    if (structuredData.columns.length > 0) {
      const tableRows = [structuredData.columns, ...structuredData.rows];
      const wsTable = XLSX.utils.aoa_to_sheet(tableRows);
      XLSX.utils.book_append_sheet(wb, wsTable, (structuredData.tableTitle || 'Extracted Data').slice(0, 30));
    }
    const outBytes = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const base = stripExt(files[0]?.name || structuredData.title || 'extracted');
    downloadBlob(
      new Blob([outBytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      `${base}_ai_extracted.xlsx`
    );
  };

  const exportStructuredToCsv = () => {
    if (!structuredData) return;
    const escapeCell = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines: string[] = [];
    if (structuredData.columns.length > 0) {
      lines.push(structuredData.columns.map(escapeCell).join(','));
      for (const row of structuredData.rows) {
        lines.push(row.map(escapeCell).join(','));
      }
    } else {
      lines.push('Field,Value');
      for (const f of structuredData.keyFields) {
        lines.push(`${escapeCell(f.label)},${escapeCell(f.value)}`);
      }
    }
    const base = stripExt(files[0]?.name || structuredData.title || 'extracted');
    downloadBlob(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }), `${base}_ai_extracted.csv`);
  };

  // 3. Multimodal Vision AI
  const handleVisionAnalyze = async () => {
    setError(null);
    setVisionResult('');
    if (visionFiles.length === 0) {
      setError('Upload a photo, screenshot, receipt, chart, or scanned document image.');
      return;
    }
    setVisionLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', visionFiles[0]);
      fd.append('mode', visionMode);
      if (visionPrompt.trim()) fd.append('prompt', visionPrompt.trim());

      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const resp = await fetch('/api/ai/vision', { method: 'POST', headers, body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Vision analysis failed.');
      setVisionResult(data.text || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vision analysis failed.');
    } finally {
      setVisionLoading(false);
    }
  };

  // 4. Audio Transcription + Live Mic Recording
  const startMicRecording = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      recordedChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, { type: mimeType });
        const ext = mimeType.includes('mp4') ? 'm4a' : 'webm';
        const file = new File([blob], `voice_note_${Date.now()}.${ext}`, { type: mimeType });
        setAudioFiles([file]);
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecordingSec(0);
      setRecording(true);
    } catch {
      setError('Microphone access was denied or is unavailable. You can still upload MP3, WAV, M4A, or WEBM audio files.');
    }
  };

  const stopMicRecording = () => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      setRecording(false);
    }
  };

  const handleTranscribeAudio = async () => {
    setError(null);
    setTranscriptResult('');
    if (audioFiles.length === 0) {
      setError('Upload an audio file or record a voice note first.');
      return;
    }
    setTranscribeLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', audioFiles[0]);
      fd.append('mode', audioMode);
      if (audioLang.trim()) fd.append('language', audioLang.trim());

      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const resp = await fetch('/api/ai/transcribe', { method: 'POST', headers, body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Audio transcription failed.');
      setTranscriptResult(data.text || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio transcription failed.');
    } finally {
      setTranscribeLoading(false);
    }
  };

  // 5. Document to Speech (TTS WAV)
  const handleGenerateSpeech = async () => {
    setError(null);
    setTtsAudioUrl(null);
    setTtsAudioBlob(null);

    let textSource = ttsText.trim();
    if (!textSource && files.length > 0) {
      try {
        textSource = (await getPrimaryDocumentText()).slice(0, 3800);
        setTtsText(textSource);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to read text from uploaded file.');
        return;
      }
    }
    if (!textSource) {
      setError('Upload a PDF/Word/Text file or paste text to narrate.');
      return;
    }

    setTtsLoading(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const resp = await fetch('/api/ai/tts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text: textSource.slice(0, 4000),
          voice: ttsVoice,
          style: ttsStyle,
        }),
      });
      if (!resp.ok) {
        const d = await resp.json().catch(() => ({}));
        throw new Error(d.error || 'Speech generation failed.');
      }
      const blob = await resp.blob();
      setTtsAudioBlob(blob);
      setTtsAudioUrl(URL.createObjectURL(blob));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Speech synthesis failed.');
    } finally {
      setTtsLoading(false);
    }
  };

  const tabs: Array<{ id: StudioTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'analyze', label: 'Chat & Workflows', icon: MessageSquare },
    { id: 'extract', label: 'Data → Excel / JSON', icon: Database },
    { id: 'vision', label: 'Vision Scanner', icon: Eye },
    { id: 'transcribe', label: 'Audio Transcribe', icon: Mic },
    { id: 'tts', label: 'Read Aloud (WAV)', icon: Volume2 },
  ];

  return (
    <div className="space-y-6">
      {/* Top Studio Header Bar: 5 AI Modes + Free Model Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveTab(t.id);
                  setError(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-900 dark:bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {(activeTab === 'analyze' || activeTab === 'extract') && (
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-1 self-start lg:self-auto shrink-0">
            <button
              type="button"
              onClick={() => setModelMode('smart')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                modelMode === 'smart'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Sparkles className="w-3 h-3 text-blue-600 dark:text-blue-400" />
              Smart Free
            </button>
            <button
              type="button"
              onClick={() => setModelMode('fast')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                modelMode === 'fast'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Zap className="w-3 h-3 text-amber-500" />
              Ultra-Fast Free
            </button>
          </div>
        )}
      </div>

      {/* Security & Free-Tier Notice */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-4 py-3 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
        <span>
          <strong>100% Free-Tier AI Studio:</strong> Grounded directly in your uploaded files with strict prompt-injection isolation. Missing facts are explicitly marked <code>[Not found in document]</code>.
        </span>
      </div>

      {/* Shared Document Uploader for Document Tabs (analyze, extract, tts) */}
      {(activeTab === 'analyze' || activeTab === 'extract' || activeTab === 'tts') && (
        <div className="space-y-4">
          <UniversalUploader
            accept=".pdf,.docx,.doc,.xlsx,.xls,.csv,.txt,.md"
            acceptLabel="PDF, Word (DOCX), Excel (XLSX), CSV, TXT, Markdown"
            multiple={activeTab === 'analyze' && analyzeSubMode === 'workflows' && task === 'compare-docs'}
            files={files}
            onFilesChange={(next) => {
              setFiles(next);
              setExtractedDocCache(null);
              setChatHistory([]);
            }}
            helperText={
              activeTab === 'analyze' && task === 'compare-docs'
                ? 'Upload 2 documents to compare clauses, numbers, and revisions.'
                : 'Upload any document once — switch freely between Chat, 24 Workflows, Excel Extraction, and Read Aloud.'
            }
          />

          {files.length === 0 && activeTab !== 'tts' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Or paste document text directly
              </label>
              <textarea
                rows={4}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste invoice text, contract clauses, meeting transcript, resume, or technical notes..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3.5 text-sm text-slate-950 dark:text-white"
              />
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 1: CHAT & 24 STREAMING WORKFLOWS ==================== */}
      {activeTab === 'analyze' && (
        <div className="space-y-5">
          {/* Sub-mode switcher: 24 Guided Workflows vs Multi-Turn Chat */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-1">
            <button
              type="button"
              onClick={() => setAnalyzeSubMode('workflows')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
                analyzeSubMode === 'workflows'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              24 Guided Workflows (Streaming)
            </button>
            <button
              type="button"
              onClick={() => setAnalyzeSubMode('chat')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
                analyzeSubMode === 'chat'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Interactive Document Chat
            </button>
          </div>

          {analyzeSubMode === 'workflows' ? (
            <div className="space-y-5">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      AI Workflow
                    </label>
                    <select
                      value={task}
                      onChange={(e) => setTask(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
                    >
                      {AI_TASKS.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Output Format
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {OUTPUT_FORMATS.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setOutputFormat(f.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                            outputFormat === f.id
                              ? 'bg-slate-900 dark:bg-blue-600 text-white'
                              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {task === 'translate' && (
                  <div className="max-w-xs">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Target Language
                    </label>
                    <input
                      type="text"
                      value={targetLanguage}
                      onChange={(e) => setTargetLanguage(e.target.value)}
                      placeholder="e.g. Hindi, French, German, Spanish, Arabic"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-950 dark:text-white"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {task === 'qa' ? 'Your Question (Required)' : 'Custom Focus or Instruction (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="e.g. Highlight payment deadlines, late fees, and renewal dates..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-950 dark:text-white"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleStreamAnalyze}
                  disabled={streaming}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  {streaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  {streaming ? 'Streaming Answer...' : 'Run AI Workflow'}
                </button>
              </div>

              {(aiResult || streaming) && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                    <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                      {streaming ? 'Generating Live Response...' : 'AI Analysis Result'}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={streaming || quickAudioLoading || !aiResult}
                        onClick={() => void handleQuickNarrate(aiResult)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 disabled:opacity-45 cursor-pointer"
                      >
                        {quickAudioLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Volume2 className="w-3.5 h-3.5" />}
                        Listen
                      </button>
                      <button
                        type="button"
                        disabled={!aiResult}
                        onClick={async () => {
                          await navigator.clipboard.writeText(aiResult);
                          setCopied(true);
                          setTimeout(() => setCopied(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium cursor-pointer"
                      >
                        {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        disabled={!aiResult}
                        onClick={() => downloadBlob(new Blob([aiResult], { type: 'text/markdown' }), `ai_${task}.md`)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" /> Markdown
                      </button>
                      <button
                        type="button"
                        disabled={!aiResult}
                        onClick={async () => {
                          const out = await buildDocxFromText(aiResult, `ai_${task}.docx`, 'AI Document Analysis');
                          downloadBlob(out.blob, out.name);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" /> DOCX
                      </button>
                    </div>
                  </div>
                  {quickAudioUrl && (
                    <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-blue-50/50 dark:bg-blue-950/20 flex items-center gap-3">
                      <Volume2 className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
                      <audio controls src={quickAudioUrl} className="w-full h-9" />
                    </div>
                  )}
                  <div className="p-5 text-sm leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap font-sans">
                    {aiResult || 'Thinking...'}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Multi-Turn Conversational Document Chat */
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Chatting with: {files[0]?.name || (pastedText.trim() ? 'Pasted Text' : 'No document loaded yet')}
                </span>
                {chatHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setChatHistory([])}
                    className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    Clear chat
                  </button>
                )}
              </div>

              <div className="p-4 space-y-3 min-h-[280px] max-h-[440px] overflow-y-auto">
                {chatHistory.length === 0 ? (
                  <div className="py-6 space-y-4 text-center">
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      Ask follow-up questions, audit clauses, check numbers, or draft emails from your document.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      {[
                        'Summarize the top 5 key points with page references',
                        'List every date, deadline, and amount mentioned',
                        'Are there any risks or missing details I should check?',
                        'Draft a concise email summarizing this document',
                      ].map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => void handleSendChat(prompt)}
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:border-blue-500 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  chatHistory.map((turn, idx) => (
                    <div
                      key={idx}
                      className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                          turn.role === 'user'
                            ? 'bg-blue-700 text-white'
                            : 'bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {turn.content || (chatLoading ? 'Thinking...' : '')}
                      </div>
                    </div>
                  ))
                )}
                <div ref={chatBottomRef} />
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendChat();
                }}
                className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask anything about your uploaded document..."
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-950 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={chatLoading || !chatInput.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-45 px-4 py-2 text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {chatLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  Send
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: STRUCTURED DATA -> EXCEL / CSV / JSON ==================== */}
      {activeTab === 'extract' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Document Schema Preset
              </label>
              <div className="flex flex-wrap gap-2">
                {EXTRACTION_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setExtractPreset(p.id)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
                      extractPreset === p.id
                        ? 'bg-slate-900 dark:bg-blue-600 text-white'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Extra Fields or Column Instructions (Optional)
              </label>
              <input
                type="text"
                value={extractCustom}
                onChange={(e) => setExtractCustom(e.target.value)}
                placeholder="e.g. Also extract Tax ID, Bank Account, and Payment Reference"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-950 dark:text-white"
              />
            </div>

            <button
              type="button"
              onClick={handleStructuredExtract}
              disabled={extractLoading}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
              {extractLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}
              {extractLoading ? 'Extracting Schema...' : 'Extract Structured Data'}
            </button>
          </div>

          {structuredData && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden space-y-5 p-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                    {structuredData.documentType}
                  </p>
                  <h3 className="font-display text-lg font-bold text-slate-950 dark:text-white">
                    {structuredData.title}
                  </h3>
                  {structuredData.summary && (
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{structuredData.summary}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={exportStructuredToExcel}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={exportStructuredToCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> CSV
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        new Blob([JSON.stringify(structuredData, null, 2)], { type: 'application/json' }),
                        `${stripExt(structuredData.title || 'extracted')}.json`
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> JSON
                  </button>
                </div>
              </div>

              {structuredData.keyFields.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {structuredData.keyFields.map((f, i) => (
                    <div
                      key={i}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 px-3.5 py-2.5"
                    >
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{f.label}</p>
                      <p className="mt-0.5 text-sm font-semibold text-slate-950 dark:text-white break-words">
                        {f.value}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {structuredData.columns.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {structuredData.tableTitle} ({structuredData.rows.length} rows)
                  </p>
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-400 uppercase">
                        <tr>
                          {structuredData.columns.map((c, idx) => (
                            <th key={idx} className="px-3.5 py-2.5 font-semibold whitespace-nowrap">
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
                        {structuredData.rows.map((row, rIdx) => (
                          <tr key={rIdx} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40">
                            {structuredData.columns.map((_, cIdx) => (
                              <td key={cIdx} className="px-3.5 py-2 text-slate-800 dark:text-slate-200">
                                {row[cIdx] ?? ''}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: MULTIMODAL VISION AI ==================== */}
      {activeTab === 'vision' && (
        <div className="space-y-5">
          <UniversalUploader
            accept="image/*,.png,.jpg,.jpeg,.webp,.gif"
            acceptLabel="PNG, JPG, WebP, GIF (Receipts, Charts, Whiteboards, Scanned Pages)"
            files={visionFiles}
            onFilesChange={setVisionFiles}
          />

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {visionPreviewUrl && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 flex items-center justify-center">
                <img
                  src={visionPreviewUrl}
                  alt="Uploaded visual preview"
                  className="max-h-72 object-contain rounded-lg"
                />
              </div>
            )}

            <div className={`${visionPreviewUrl ? 'lg:col-span-2' : 'lg:col-span-3'} rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4`}>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                  Vision Analysis Mode
                </label>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'general', label: 'Full Visual Analysis' },
                      { id: 'extract-text', label: 'Extract All Text' },
                      { id: 'extract-table', label: 'Image → Table' },
                      { id: 'receipt-invoice', label: 'Scan Receipt / Invoice' },
                      { id: 'chart-diagram', label: 'Explain Chart / Diagram' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setVisionMode(m.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        visionMode === m.id
                          ? 'bg-slate-900 dark:bg-blue-600 text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Specific Question About This Image (Optional)
                </label>
                <input
                  type="text"
                  value={visionPrompt}
                  onChange={(e) => setVisionPrompt(e.target.value)}
                  placeholder="e.g. What is the grand total and tax breakdown? Or explain the trend in Q4."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-950 dark:text-white"
                />
              </div>

              <button
                type="button"
                onClick={handleVisionAnalyze}
                disabled={visionLoading || visionFiles.length === 0}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                {visionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
                {visionLoading ? 'Reading Image...' : 'Analyze with Vision AI'}
              </button>
            </div>
          </div>

          {visionResult && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                  Vision AI Output
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigator.clipboard.writeText(visionResult)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const out = await buildDocxFromText(visionResult, 'vision_analysis.docx', 'Vision AI Analysis');
                      downloadBlob(out.blob, out.name);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> DOCX
                  </button>
                </div>
              </div>
              <div className="p-5 text-sm leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                {visionResult}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 4: AUDIO & VOICE TRANSCRIBER ==================== */}
      {activeTab === 'transcribe' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <UniversalUploader
              accept="audio/*,.mp3,.wav,.m4a,.webm,.ogg"
              acceptLabel="MP3, WAV, M4A, WEBM, OGG Audio"
              files={audioFiles}
              onFilesChange={setAudioFiles}
            />

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 flex flex-col justify-between gap-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                  Or Record Voice Note Directly
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Capture meetings, lectures, or dictation from your microphone and transcribe instantly using free-tier Gemini Audio AI.
                </p>
              </div>
              <div className="flex items-center gap-3">
                {!recording ? (
                  <button
                    type="button"
                    onClick={startMicRecording}
                    className="inline-flex items-center gap-2 rounded-lg bg-rose-600 hover:bg-rose-700 px-4 py-2.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Mic className="w-4 h-4" />
                    Start Recording
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopMicRecording}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-950 px-4 py-2.5 text-xs font-semibold cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Stop ({recordingSec}s)
                  </button>
                )}
                {audioFiles.length > 0 && !recording && (
                  <span className="text-xs text-slate-600 dark:text-slate-400 truncate">
                    Ready: {audioFiles[0].name}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Transcription Style
                </label>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'clean', label: 'Clean & Punctuated' },
                      { id: 'verbatim', label: 'Verbatim' },
                      { id: 'meeting-notes', label: 'Transcript + Meeting Notes' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setAudioMode(m.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        audioMode === m.id
                          ? 'bg-slate-900 dark:bg-blue-600 text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Language Hint (Optional)
                </label>
                <input
                  type="text"
                  value={audioLang}
                  onChange={(e) => setAudioLang(e.target.value)}
                  placeholder="Auto-detect (or type English, Hindi, Spanish...)"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-950 dark:text-white"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleTranscribeAudio}
              disabled={transcribeLoading || audioFiles.length === 0}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
              {transcribeLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
              {transcribeLoading ? 'Transcribing Audio...' : 'Transcribe to Text'}
            </button>
          </div>

          {transcriptResult && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                  Transcript Output
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigator.clipboard.writeText(transcriptResult)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadBlob(new Blob([transcriptResult], { type: 'text/plain' }), 'transcript.txt')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> TXT
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const out = await buildDocxFromText(transcriptResult, 'transcript.docx', 'Audio Transcript');
                      downloadBlob(out.blob, out.name);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> DOCX
                  </button>
                </div>
              </div>
              <div className="p-5 text-sm leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                {transcriptResult}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 5: DOCUMENT TO SPEECH (FREE TTS WAV) ==================== */}
      {activeTab === 'tts' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Text to Narrate (or upload a PDF/Word file above — max 4,000 characters)
                </label>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  {ttsText.length} / 4000
                </span>
              </div>
              <textarea
                rows={5}
                maxLength={4000}
                value={ttsText}
                onChange={(e) => setTtsText(e.target.value)}
                placeholder="Paste any passage, summary, or script here—or leave blank if you uploaded a document above and click Generate Audio..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3.5 text-sm text-slate-950 dark:text-white"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  AI Voice
                </label>
                <select
                  value={ttsVoice}
                  onChange={(e) => setTtsVoice(e.target.value as (typeof TTS_VOICES)[number]['id'])}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-950 dark:text-white"
                >
                  {TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Narration Style
                </label>
                <select
                  value={ttsStyle}
                  onChange={(e) => setTtsStyle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-950 dark:text-white"
                >
                  {TTS_STYLES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={handleGenerateSpeech}
              disabled={ttsLoading}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
              {ttsLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Volume2 className="w-4 h-4" />}
              {ttsLoading ? 'Synthesizing Audio...' : 'Generate Spoken Audio (WAV)'}
            </button>
          </div>

          {ttsAudioUrl && ttsAudioBlob && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                    Generated Narration Ready
                  </h3>
                  <p className="text-xs text-slate-500">24kHz Mono WAV · Voice: {ttsVoice}</p>
                </div>
                <button
                  type="button"
                  onClick={() => downloadBlob(ttsAudioBlob, `${stripExt(files[0]?.name || 'document')}_narration.wav`)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download WAV
                </button>
              </div>
              <audio controls src={ttsAudioUrl} className="w-full" />
            </div>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200"
        >
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
};
