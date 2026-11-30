import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bold,
  Calendar,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  Database,
  Download,
  Eraser,
  FilePlus2,
  FormInput,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Layers,
  Link2,
  Loader2,
  Maximize,
  MessageSquare,
  MousePointer2,
  PanelLeft,
  PanelRight,
  PenTool,
  Printer,
  Redo2,
  Replace,
  RotateCw,
  Search,
  Signature,
  Sparkles,
  Square,
  Stamp,
  StickyNote,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Undo2,
  Volume2,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PDFDocument } from 'pdf-lib';
import { ResultDownloadPanel } from '../../components/ResultDownloadPanel';
import { UniversalUploader } from '../../components/UniversalUploader';
import { usePlatform } from '../../context/PlatformContext';
import { loadPdfJsDocument } from '../../services/pdfService';
import type { ProcessingReport } from '../../types/platform';
import { reportTelemetry, stripExt } from '../../utils/fileUtils';
import {
  COLOR_SWATCHES,
  cssFontForFamily,
  type DocumentOverlaysConfig,
  type EditorAnnotation,
  type EditorPageSpec,
  type EditorTool,
  type ExistingPdfFormField,
  exportEditedPdf,
  extractExistingPdfFormFields,
  extractPdfPageTextBoxes,
  type FontFamilyChoice,
  HIGHLIGHT_SWATCHES,
  type PdfTextSpanBox,
  sampleRegionColorsFromCanvas,
  STAMP_PRESETS,
  type TextAlignChoice,
} from './editorTypes';
import { SignatureStudioModal } from './SignatureStudioModal';

type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se' | 'e' | 'w' | 'n' | 's';

interface DragAction {
  mode: 'move' | 'resize' | 'draw' | 'box';
  annId?: string;
  handle?: ResizeHandle;
  origin: { x: number; y: number };
  initialBox?: { x: number; y: number; w: number; h: number };
  snapshot?: EditorAnnotation[];
}

const DEFAULT_OVERLAYS: DocumentOverlaysConfig = {
  watermarkText: '',
  watermarkOpacity: 0.22,
  watermarkColor: '#64748B',
  watermarkAngle: 35,
  headerLeft: '',
  headerCenter: '',
  headerRight: '',
  footerLeft: '',
  footerCenter: '',
  footerRight: '',
  addPageNumbers: false,
  pageNumberFormat: 'page-x-of-y',
  pageNumberPosition: 'bottom-right',
  metaTitle: '',
  metaAuthor: '',
  metaSubject: '',
  metaKeywords: '',
};

const ZOOM_PRESETS = [0.6, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];

export const PdfEditorWorkspace: React.FC = () => {
  const { authToken, pendingFiles, setPendingFiles } = usePlatform();

  // Document & Page state
  const [files, setFiles] = useState<File[]>([]);
  const pdfJsRef = useRef<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<EditorPageSpec[]>([]);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [pageViewportSize, setPageViewportSize] = useState<{ w: number; h: number }>({ w: 595, h: 842 });
  const [zoom, setZoom] = useState(1.15);

  // Studio Panels
  const [showLeftRail, setShowLeftRail] = useState(true);
  const [leftTab, setLeftTab] = useState<'pages' | 'data' | 'ai' | 'comments'>('pages');
  const [showRightPanel, setShowRightPanel] = useState(true);

  // Tool & Style Defaults — start in Edit Text mode so uploaded PDF text is immediately click-to-edit
  const [activeTool, setActiveTool] = useState<EditorTool>('edit-text');
  const [strokeColor, setStrokeColor] = useState('#0F172A');
  const [fillColor, setFillColor] = useState<string>('transparent');
  const [strokeWidth, setStrokeWidth] = useState(2);
  const [fontFamily, setFontFamily] = useState<FontFamilyChoice>('helvetica');
  const [fontSize, setFontSize] = useState(14);
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(false);
  const [stampPreset, setStampPreset] = useState(STAMP_PRESETS[0]);
  const [linkUrlDraft, setLinkUrlDraft] = useState('https://');

  // Annotations + History
  const [annotations, setAnnotations] = useState<EditorAnnotation[]>([]);
  const [undoStack, setUndoStack] = useState<EditorAnnotation[][]>([]);
  const [redoStack, setRedoStack] = useState<EditorAnnotation[][]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);

  // Real PDF.js text boxes, existing AcroForm fields, Find & Replace, & Ctrl+F Search
  const [pageTextSpans, setPageTextSpans] = useState<PdfTextSpanBox[]>([]);
  const [existingFormFields, setExistingFormFields] = useState<ExistingPdfFormField[]>([]);
  const [existingFormValues, setExistingFormValues] = useState<Record<string, string | boolean>>({});
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [replaceFeedback, setReplaceFeedback] = useState<string | null>(null);
  const [dataFilter, setDataFilter] = useState('');
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Built-in Free AI PDF Copilot state
  const [aiPageInstruction, setAiPageInstruction] = useState('');
  const [aiPageLoading, setAiPageLoading] = useState(false);
  const [aiPageSummary, setAiPageSummary] = useState<string | null>(null);
  const [aiPageEdits, setAiPageEdits] = useState<
    Array<{ spanId: string; originalText: string; newText: string; reason: string }>
  >([]);
  const [aiBlockLoading, setAiBlockLoading] = useState(false);
  const [aiTranslateLang, setAiTranslateLang] = useState('Spanish');
  const [aiPageAnswer, setAiPageAnswer] = useState<string | null>(null);
  const [aiPageAudioUrl, setAiPageAudioUrl] = useState<string | null>(null);
  const [aiPageAudioLoading, setAiPageAudioLoading] = useState(false);

  // Document-wide overlays & metadata
  const [overlays, setOverlays] = useState<DocumentOverlaysConfig>(DEFAULT_OVERLAYS);

  // Interactive Canvas & Pointer State
  const pdfCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageScrollRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [pendingImageData, setPendingImageData] = useState<string | null>(null);
  const [savedSignatures, setSavedSignatures] = useState<string[]>([]);
  const [activeSignature, setActiveSignature] = useState<string | null>(null);
  const [showSigModal, setShowSigModal] = useState(false);

  const dragRef = useRef<DragAction | null>(null);
  const [livePoints, setLivePoints] = useState<Array<{ x: number; y: number }>>([]);
  const [liveBox, setLiveBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [snapGuide, setSnapGuide] = useState<{ x?: number; y?: number }>({});

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ProcessingReport | null>(null);

  const activePage = pages[activePageIndex] || null;
  const selectedAnn = useMemo(
    () => annotations.find((a) => a.id === selectedId) || null,
    [annotations, selectedId]
  );

  // Pick up files dragged onto Homepage Hero dropzone
  useEffect(() => {
    if (pendingFiles.length > 0 && files.length === 0) {
      const pdf = pendingFiles.find(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      );
      if (pdf) {
        setFiles([pdf]);
        setPendingFiles([]);
      }
    }
  }, [pendingFiles, files.length, setPendingFiles]);

  const commitAnnotations = useCallback(
    (next: EditorAnnotation[], snapshotOverride?: EditorAnnotation[]) => {
      setUndoStack((prev) => [...prev.slice(-39), snapshotOverride ?? annotations]);
      setRedoStack([]);
      setAnnotations(next);
    },
    [annotations]
  );

  const updateSelected = useCallback(
    (patch: Partial<EditorAnnotation>, recordHistory = true) => {
      if (!selectedId) return;
      const next = annotations.map((a) => (a.id === selectedId ? { ...a, ...patch } : a));
      if (recordHistory) {
        commitAnnotations(next);
      } else {
        setAnnotations(next);
      }
    },
    [selectedId, annotations, commitAnnotations]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, annotations]);
    setUndoStack((u) => u.slice(0, -1));
    setAnnotations(prev);
  }, [undoStack, annotations]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, annotations]);
    setRedoStack((r) => r.slice(0, -1));
    setAnnotations(next);
  }, [redoStack, annotations]);

  const deleteAnnotation = useCallback(
    (id: string) => {
      commitAnnotations(annotations.filter((a) => a.id !== id));
      if (selectedId === id) setSelectedId(null);
      if (editingTextId === id) setEditingTextId(null);
    },
    [annotations, commitAnnotations, selectedId, editingTextId]
  );

  const duplicateSelected = useCallback(() => {
    if (!selectedAnn) return;
    const copy: EditorAnnotation = {
      ...selectedAnn,
      id: `ann_${Date.now()}`,
      x: Math.min(0.92, selectedAnn.x + 0.025),
      y: Math.min(0.92, selectedAnn.y + 0.025),
    };
    commitAnnotations([...annotations, copy]);
    setSelectedId(copy.id);
  }, [selectedAnn, annotations, commitAnnotations]);

  const moveLayer = useCallback(
    (dir: 'front' | 'back') => {
      if (!selectedId) return;
      const target = annotations.find((a) => a.id === selectedId);
      if (!target) return;
      const rest = annotations.filter((a) => a.id !== selectedId);
      commitAnnotations(dir === 'front' ? [...rest, target] : [target, ...rest]);
    },
    [selectedId, annotations, commitAnnotations]
  );

  // Load PDF, prefill metadata, extract AcroForm fields, initialize page specs, and generate thumbnails asynchronously
  useEffect(() => {
    let active = true;
    if (files.length === 0) {
      pdfJsRef.current = null;
      setPages([]);
      setAnnotations([]);
      setPageTextSpans([]);
      setExistingFormFields([]);
      setExistingFormValues({});
      setFindText('');
      setReplaceText('');
      setReplaceFeedback(null);
      setDataFilter('');
      setActivePageIndex(0);
      setSelectedId(null);
      setEditingTextId(null);
      setReport(null);
      return;
    }

    setError(null);
    (async () => {
      try {
        const ab = await files[0].arrayBuffer();
        const pdfJs = await loadPdfJsDocument(ab.slice(0));
        if (!active) return;
        pdfJsRef.current = pdfJs;

        // Read existing metadata from pdf-lib
        try {
          const metaDoc = await PDFDocument.load(ab.slice(0), { ignoreEncryption: true });
          if (active) {
            setOverlays((prev) => ({
              ...prev,
              metaTitle: metaDoc.getTitle() || stripExt(files[0].name),
              metaAuthor: metaDoc.getAuthor() || '',
              metaSubject: metaDoc.getSubject() || '',
            }));
          }
        } catch {
          // ignore unreadable metadata
        }

        // Extract existing interactive AcroForm fields so users can edit uploaded form data natively
        const formFields = await extractExistingPdfFormFields(ab.slice(0));
        if (active) {
          setExistingFormFields(formFields);
          const initialVals: Record<string, string | boolean> = {};
          for (const f of formFields) {
            initialVals[f.name] = f.value;
          }
          setExistingFormValues(initialVals);
        }

        const initialPages: EditorPageSpec[] = Array.from({ length: pdfJs.numPages }, (_, idx) => ({
          id: `pg_${idx + 1}_${Date.now()}`,
          sourcePage: idx + 1,
          rotation: 0,
        }));
        setPages(initialPages);
        setActivePageIndex(0);

        // Render miniature thumbnails sequentially without blocking main canvas
        const thumbCanvas = document.createElement('canvas');
        for (let i = 0; i < initialPages.length; i++) {
          if (!active) return;
          const p = await pdfJs.getPage(i + 1);
          const vp = p.getViewport({ scale: 0.24 });
          thumbCanvas.width = Math.max(1, Math.floor(vp.width));
          thumbCanvas.height = Math.max(1, Math.floor(vp.height));
          const ctx = thumbCanvas.getContext('2d')!;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
          await p.render({ canvas: thumbCanvas, canvasContext: ctx, viewport: vp }).promise;
          const url = thumbCanvas.toDataURL('image/jpeg', 0.72);
          if (!active) return;
          setPages((prev) =>
            prev.map((spec) => (spec.id === initialPages[i].id ? { ...spec, thumbnail: url } : spec))
          );
        }
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to open PDF in studio.');
      }
    })();

    return () => {
      active = false;
    };
  }, [files]);

  // Render active page canvas + extract text span boxes for Edit Text & Search
  useEffect(() => {
    let active = true;
    const canvas = pdfCanvasRef.current;
    if (!activePage || !canvas) return;

    (async () => {
      try {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (activePage.sourcePage === null || !pdfJsRef.current) {
          // Render inserted blank page
          const baseW = activePage.rotation % 180 === 0 ? 595 : 842;
          const baseH = activePage.rotation % 180 === 0 ? 842 : 595;
          setPageViewportSize({ w: baseW, h: baseH });
          const cssW = Math.round(baseW * zoom);
          const cssH = Math.round(baseH * zoom);
          canvas.width = Math.round(cssW * dpr);
          canvas.height = Math.round(cssH * dpr);
          canvas.style.width = `${cssW}px`;
          canvas.style.height = `${cssH}px`;
          const ctx = canvas.getContext('2d')!;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          setPageTextSpans([]);
          return;
        }

        const pdfJs = pdfJsRef.current;
        const page = await pdfJs.getPage(activePage.sourcePage);
        if (!active) return;
        const totalRot = (page.rotate + activePage.rotation) % 360;
        const unscaledVp = page.getViewport({ scale: 1, rotation: totalRot });
        setPageViewportSize({ w: unscaledVp.width, h: unscaledVp.height });

        const renderVp = page.getViewport({ scale: zoom * dpr, rotation: totalRot });
        const cssW = Math.round(unscaledVp.width * zoom);
        const cssH = Math.round(unscaledVp.height * zoom);
        canvas.width = Math.max(1, Math.floor(renderVp.width));
        canvas.height = Math.max(1, Math.floor(renderVp.height));
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;

        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport: renderVp }).promise;
        if (!active) return;

        // Extract text bounding boxes for Edit Text & Ctrl+F Search
        const spans = await extractPdfPageTextBoxes(pdfJs, activePage.sourcePage, activePage.rotation);
        if (active) setPageTextSpans(spans);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to render page.');
      }
    })();

    return () => {
      active = false;
    };
  }, [activePage, zoom]);

  // Keyboard shortcuts (Adobe Acrobat style: Ctrl+Z, Ctrl+Y, Ctrl+F, Ctrl+D, Del, Esc, V/E/T/H/P/W)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (files.length === 0) return;
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (isInput) return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        if (isInput) return;
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowSearchBar(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedId && !isInput) {
        e.preventDefault();
        duplicateSelected();
        return;
      }
      if (e.key === 'Escape') {
        setEditingTextId(null);
        setSelectedId(null);
        setShowSearchBar(false);
        setActiveTool('select');
        return;
      }
      if (isInput) return;

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        deleteAnnotation(selectedId);
        return;
      }

      // Single-key Adobe tool shortcuts
      const keyMap: Record<string, EditorTool> = {
        v: 'select',
        e: 'edit-text',
        t: 'text',
        w: 'whiteout',
        h: 'highlight',
        u: 'underline',
        s: 'strike',
        p: 'draw',
        r: 'rect',
        o: 'circle',
        l: 'arrow',
        c: 'note',
        x: 'eraser',
      };
      const mapped = keyMap[e.key.toLowerCase()];
      if (mapped) {
        setActiveTool(mapped);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [files.length, handleUndo, handleRedo, selectedId, deleteAnnotation, duplicateSelected]);

  // Fit-to-width zoom calculator
  const fitPageToWidth = () => {
    const container = stageScrollRef.current;
    if (!container || !pageViewportSize.w) return;
    const available = Math.max(320, container.clientWidth - 64);
    const nextZoom = Math.max(0.55, Math.min(2.2, Number((available / pageViewportSize.w).toFixed(2))));
    setZoom(nextZoom);
  };

  // Page operations (baked into exported PDF)
  const rotatePage = (index: number) => {
    setPages((prev) =>
      prev.map((p, i) => (i === index ? { ...p, rotation: (p.rotation + 90) % 360 } : p))
    );
  };

  const duplicatePage = (index: number) => {
    const src = pages[index];
    if (!src) return;
    const newId = `pg_dup_${Date.now()}`;
    const copy: EditorPageSpec = { ...src, id: newId };
    const nextPages = [...pages.slice(0, index + 1), copy, ...pages.slice(index + 1)];
    setPages(nextPages);
    // Also clone annotations from that page
    const clonedAnns = annotations
      .filter((a) => a.pageId === src.id)
      .map((a, idx) => ({ ...a, id: `ann_dup_${Date.now()}_${idx}`, pageId: newId }));
    if (clonedAnns.length) commitAnnotations([...annotations, ...clonedAnns]);
    setActivePageIndex(index + 1);
  };

  const insertBlankPageAfter = (index: number) => {
    const blank: EditorPageSpec = {
      id: `pg_blank_${Date.now()}`,
      sourcePage: null,
      rotation: 0,
    };
    const nextPages = [...pages.slice(0, index + 1), blank, ...pages.slice(index + 1)];
    setPages(nextPages);
    setActivePageIndex(index + 1);
  };

  const deletePage = (index: number) => {
    if (pages.length <= 1) return;
    const removed = pages[index];
    const nextPages = pages.filter((_, i) => i !== index);
    setPages(nextPages);
    commitAnnotations(annotations.filter((a) => a.pageId !== removed.id));
    setActivePageIndex((prev) => Math.min(prev, nextPages.length - 1));
  };

  const reorderPage = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= pages.length) return;
    const next = [...pages];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setPages(next);
    setActivePageIndex(target);
  };

  // Image picker
  const handleImagePick = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setPendingImageData(String(reader.result));
      setActiveTool('image');
    };
    reader.readAsDataURL(file);
  };

  // Convert pointer event to 0..1 page ratio
  const getRelPoint = (e: { clientX: number; clientY: number }, stageEl: HTMLElement) => {
    const rect = stageEl.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  // Click an existing PDF text line/cell -> color-matched patch + immediate inline editing
  const handleEditExistingSpan = (span: PdfTextSpanBox, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!activePage) return;

    // If this uploaded span was already converted into an editable block, focus it directly
    const existing = annotations.find(
      (a) => a.pageId === activePage.id && a.sourceSpanId === span.id
    );
    if (existing) {
      setSelectedId(existing.id);
      setEditingTextId(existing.id);
      return;
    }

    const sampled = pdfCanvasRef.current
      ? sampleRegionColorsFromCanvas(pdfCanvasRef.current, span)
      : { bgHex: '#FFFFFF', fgHex: '#0F172A' };

    const newAnn: EditorAnnotation = {
      id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      pageId: activePage.id,
      kind: 'text',
      x: span.x,
      y: span.y,
      w: Math.max(0.12, Math.min(1 - span.x, span.w + 0.025)),
      h: Math.max(0.028, span.h + 0.008),
      color: sampled.fgHex,
      fillColor: sampled.bgHex,
      coverBackground: true,
      fontFamily: span.fontFamily,
      fontSize: span.fontSizePt,
      bold: span.bold,
      italic: span.italic,
      text: span.str,
      originalText: span.str,
      sourceSpanId: span.id,
      align: 'left',
      opacity: 1,
    };
    commitAnnotations([...annotations, newAnn]);
    setSelectedId(newAnn.id);
    setEditingTextId(newAnn.id);
  };

  // Bulk Find & Replace across current page or entire uploaded PDF (single Undo-able transaction)
  const handleFindAndReplace = async (scope: 'page' | 'all') => {
    const query = findText.trim();
    if (!query || !activePage) return;
    setReplaceFeedback(null);

    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'gi');
    const targetPages = scope === 'page' ? [activePage] : pages;

    let updatedCount = 0;
    const touchedPageIds = new Set<string>();
    const nextAnnotations: EditorAnnotation[] = annotations.map((ann) => {
      if (
        (ann.kind === 'text' || ann.kind === 'note' || ann.kind === 'textfield') &&
        ann.text &&
        targetPages.some((p) => p.id === ann.pageId) &&
        regex.test(ann.text)
      ) {
        regex.lastIndex = 0;
        const replaced = ann.text.replace(regex, replaceText);
        if (replaced !== ann.text) {
          updatedCount += 1;
          touchedPageIds.add(ann.pageId);
          return { ...ann, text: replaced };
        }
      }
      return ann;
    });

    for (const spec of targetPages) {
      if (spec.sourcePage === null) continue;
      let spans: PdfTextSpanBox[] = [];
      if (spec.id === activePage.id) {
        spans = pageTextSpans;
      } else if (pdfJsRef.current) {
        try {
          spans = await extractPdfPageTextBoxes(pdfJsRef.current, spec.sourcePage, spec.rotation);
        } catch {
          spans = [];
        }
      }

      for (const span of spans) {
        // Skip spans already turned into editable blocks (they were handled above)
        if (nextAnnotations.some((a) => a.pageId === spec.id && a.sourceSpanId === span.id)) {
          continue;
        }
        regex.lastIndex = 0;
        if (!regex.test(span.str)) continue;
        regex.lastIndex = 0;
        const replaced = span.str.replace(regex, replaceText);
        if (replaced === span.str) continue;

        const sampled =
          spec.id === activePage.id && pdfCanvasRef.current
            ? sampleRegionColorsFromCanvas(pdfCanvasRef.current, span)
            : { bgHex: '#FFFFFF', fgHex: '#0F172A' };

        nextAnnotations.push({
          id: `ann_fr_${Date.now()}_${updatedCount}`,
          pageId: spec.id,
          kind: 'text',
          x: span.x,
          y: span.y,
          w: Math.max(0.12, Math.min(1 - span.x, span.w + 0.03)),
          h: Math.max(0.028, span.h + 0.008),
          color: sampled.fgHex,
          fillColor: sampled.bgHex,
          coverBackground: true,
          fontFamily: span.fontFamily,
          fontSize: span.fontSizePt,
          bold: span.bold,
          italic: span.italic,
          text: replaced,
          originalText: span.str,
          sourceSpanId: span.id,
          align: 'left',
          opacity: 1,
        });
        updatedCount += 1;
        touchedPageIds.add(spec.id);
      }
    }

    if (updatedCount > 0) {
      commitAnnotations(nextAnnotations);
      setReplaceFeedback(
        `Updated ${updatedCount} text ${updatedCount === 1 ? 'item' : 'items'} across ${touchedPageIds.size} ${touchedPageIds.size === 1 ? 'page' : 'pages'}.`
      );
    } else {
      setReplaceFeedback(`No matches found for "${query}".`);
    }
  };

  // Free AI PDF Copilot: Rewrite/Translate the currently selected text block in 1 click
  const handleAiRewriteSelected = async (
    action: 'fix-grammar' | 'professional' | 'shorten' | 'translate'
  ) => {
    if (!selectedAnn || !selectedAnn.text?.trim()) return;
    setAiBlockLoading(true);
    setError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/ai/pdf-edit', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'rewrite-block',
          text: selectedAnn.text,
          action,
          targetLanguage: action === 'translate' ? aiTranslateLang : undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'AI rewrite failed.');
      if (data.text) {
        updateSelected({ text: data.text }, true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI rewrite failed.');
    } finally {
      setAiBlockLoading(false);
    }
  };

  // Free AI PDF Copilot: Prompt-to-Edit suggestions for the active PDF page
  const handleAiSuggestPageEdits = async (customPrompt?: string) => {
    const prompt = (customPrompt ?? aiPageInstruction).trim();
    if (!prompt || !activePage) return;
    if (pageTextSpans.length === 0) {
      setError('No selectable text lines detected on this page for AI page editing.');
      return;
    }
    if (customPrompt) setAiPageInstruction(customPrompt);
    setAiPageLoading(true);
    setAiPageSummary(null);
    setAiPageEdits([]);
    setError(null);
    try {
      const spansPayload = pageTextSpans.map((s) => {
        const edited = annotations.find((a) => a.pageId === activePage.id && a.sourceSpanId === s.id);
        return { id: s.id, text: edited?.text || s.str };
      });
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/ai/pdf-edit', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'suggest-page-edits',
          instruction: prompt,
          spans: spansPayload,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'AI page copilot failed.');
      setAiPageSummary(data.summary || null);
      setAiPageEdits(Array.isArray(data.edits) ? data.edits : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI page copilot failed.');
    } finally {
      setAiPageLoading(false);
    }
  };

  // Apply one or all AI-suggested text updates onto the PDF canvas (auto-matched color & font, Undo-able)
  const applyAiSuggestionsToCanvas = (
    editsToApply: Array<{ spanId: string; originalText: string; newText: string; reason: string }>
  ) => {
    if (!activePage || editsToApply.length === 0) return;
    const next = [...annotations];
    const appliedIds = new Set<string>();

    for (const edit of editsToApply) {
      const span = pageTextSpans.find((s) => s.id === edit.spanId);
      if (!span) continue;
      const existingIdx = next.findIndex(
        (a) => a.pageId === activePage.id && a.sourceSpanId === span.id
      );
      if (existingIdx >= 0) {
        next[existingIdx] = { ...next[existingIdx], text: edit.newText };
      } else {
        const sampled = pdfCanvasRef.current
          ? sampleRegionColorsFromCanvas(pdfCanvasRef.current, span)
          : { bgHex: '#FFFFFF', fgHex: '#0F172A' };
        next.push({
          id: `ann_ai_${Date.now()}_${appliedIds.size}`,
          pageId: activePage.id,
          kind: 'text',
          x: span.x,
          y: span.y,
          w: Math.max(0.12, Math.min(1 - span.x, span.w + 0.03)),
          h: Math.max(0.028, span.h + 0.008),
          color: sampled.fgHex,
          fillColor: sampled.bgHex,
          coverBackground: true,
          fontFamily: span.fontFamily,
          fontSize: span.fontSizePt,
          bold: span.bold,
          italic: span.italic,
          text: edit.newText,
          originalText: span.str,
          sourceSpanId: span.id,
          align: 'left',
          opacity: 1,
        });
      }
      appliedIds.add(edit.spanId);
    }

    if (appliedIds.size > 0) {
      commitAnnotations(next);
      setAiPageEdits((prev) => prev.filter((e) => !appliedIds.has(e.spanId)));
    }
  };

  // Free AI: Summarize active PDF page
  const handleAiSummarizeActivePage = async () => {
    const combinedText = pageTextSpans.map((s) => s.str).join('\n').trim();
    if (!combinedText) {
      setError('No selectable text on this page to summarize.');
      return;
    }
    setAiPageLoading(true);
    setAiPageAnswer(null);
    setError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          task: 'doc-summary',
          outputFormat: 'bullets',
          documentText: combinedText,
          fileName: `${files[0]?.name || 'PDF'} (Page ${activePageIndex + 1})`,
          modelMode: 'fast',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Page summary failed.');
      setAiPageAnswer(data.text || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Page summary failed.');
    } finally {
      setAiPageLoading(false);
    }
  };

  // Free AI: Read active PDF page aloud (WAV TTS)
  const handleAiReadPageAloud = async () => {
    const combinedText = pageTextSpans.map((s) => s.str).join(' ').trim();
    if (!combinedText) {
      setError('No selectable text on this page to narrate.');
      return;
    }
    setAiPageAudioLoading(true);
    setAiPageAudioUrl(null);
    setError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/ai/tts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text: combinedText.slice(0, 3500),
          voice: 'Kore',
          style: 'Clear, natural document reader',
        }),
      });
      if (!resp.ok) {
        const d = await resp.json().catch(() => ({}));
        throw new Error(d.error || 'Audio narration failed.');
      }
      const blob = await resp.blob();
      setAiPageAudioUrl(URL.createObjectURL(blob));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio narration failed.');
    } finally {
      setAiPageAudioLoading(false);
    }
  };

  // Stage pointer handlers (placement, drag-to-draw, move, 8-point resize)
  const stageOverlayRef = useRef<HTMLDivElement>(null);

  const handleStageDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePage || !stageOverlayRef.current) return;
    const pt = getRelPoint(e, stageOverlayRef.current);

    if (activeTool === 'select' || activeTool === 'edit-text' || activeTool === 'eraser') {
      setSelectedId(null);
      setEditingTextId(null);
      return;
    }

    // Single-click placement tools (immediately editable inline!)
    if (activeTool === 'text' || activeTool === 'date' || activeTool === 'stamp' || activeTool === 'note' || activeTool === 'link') {
      const value =
        activeTool === 'date'
          ? new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
          : activeTool === 'stamp'
          ? stampPreset.label
          : activeTool === 'note'
          ? 'Add your review comment here...'
          : activeTool === 'link'
          ? 'Visit Link'
          : 'Type here...';

      const newAnn: EditorAnnotation = {
        id: `ann_${Date.now()}`,
        pageId: activePage.id,
        kind: activeTool,
        x: Math.min(0.8, pt.x),
        y: Math.min(0.92, pt.y),
        w: activeTool === 'note' ? 0.27 : activeTool === 'stamp' ? 0.22 : 0.26,
        h: activeTool === 'note' ? 0.085 : activeTool === 'stamp' ? 0.05 : 0.045,
        color: activeTool === 'stamp' ? stampPreset.color : strokeColor,
        fillColor: activeTool === 'text' ? 'transparent' : undefined,
        fontFamily,
        fontSize: activeTool === 'stamp' ? 14 : fontSize,
        bold: activeTool === 'stamp' ? true : bold,
        italic,
        align: 'left',
        opacity: 1,
        text: value,
        author: activeTool === 'note' ? 'Reviewer' : undefined,
        url: activeTool === 'link' ? linkUrlDraft : undefined,
      };
      commitAnnotations([...annotations, newAnn]);
      setSelectedId(newAnn.id);
      if (['text', 'note', 'link'].includes(activeTool)) {
        setEditingTextId(newAnn.id);
      }
      setActiveTool('select');
      return;
    }

    if (activeTool === 'checkbox' || activeTool === 'textfield') {
      const newAnn: EditorAnnotation = {
        id: `ann_${Date.now()}`,
        pageId: activePage.id,
        kind: activeTool,
        x: pt.x,
        y: pt.y,
        w: activeTool === 'checkbox' ? 0.032 : 0.28,
        h: activeTool === 'checkbox' ? 0.025 : 0.042,
        color: '#1D4ED8',
        text: activeTool === 'textfield' ? 'Editable field' : 'Checkbox',
        checked: false,
        opacity: 1,
      };
      commitAnnotations([...annotations, newAnn]);
      setSelectedId(newAnn.id);
      setActiveTool('select');
      return;
    }

    if (activeTool === 'image') {
      if (!pendingImageData) {
        imageInputRef.current?.click();
        return;
      }
      const newAnn: EditorAnnotation = {
        id: `ann_${Date.now()}`,
        pageId: activePage.id,
        kind: 'image',
        x: Math.max(0, pt.x - 0.14),
        y: Math.max(0, pt.y - 0.09),
        w: 0.28,
        h: 0.18,
        color: strokeColor,
        imageDataUrl: pendingImageData,
        opacity: 1,
      };
      commitAnnotations([...annotations, newAnn]);
      setSelectedId(newAnn.id);
      setActiveTool('select');
      return;
    }

    if (activeTool === 'signature') {
      if (!activeSignature) {
        setShowSigModal(true);
        return;
      }
      const newAnn: EditorAnnotation = {
        id: `ann_${Date.now()}`,
        pageId: activePage.id,
        kind: 'signature',
        x: Math.max(0, pt.x - 0.13),
        y: Math.max(0, pt.y - 0.045),
        w: 0.26,
        h: 0.09,
        color: strokeColor,
        imageDataUrl: activeSignature,
        opacity: 1,
      };
      commitAnnotations([...annotations, newAnn]);
      setSelectedId(newAnn.id);
      setActiveTool('select');
      return;
    }

    // Drag tools: draw, highlight, underline, strike, rect, circle, arrow, whiteout
    stageOverlayRef.current.setPointerCapture(e.pointerId);
    if (activeTool === 'draw') {
      dragRef.current = { mode: 'draw', origin: pt };
      setLivePoints([pt]);
    } else {
      dragRef.current = { mode: 'box', origin: pt };
      setLiveBox({ x: pt.x, y: pt.y, w: 0, h: 0 });
    }
  };

  const startMoveAnnotation = (e: React.PointerEvent, ann: EditorAnnotation) => {
    e.stopPropagation();
    if (activeTool === 'eraser') {
      deleteAnnotation(ann.id);
      return;
    }
    if (editingTextId === ann.id) return; // Let user select text inside inline editor
    setSelectedId(ann.id);
    if (!stageOverlayRef.current) return;
    const pt = getRelPoint(e, stageOverlayRef.current);
    stageOverlayRef.current.setPointerCapture(e.pointerId);
    dragRef.current = {
      mode: 'move',
      annId: ann.id,
      origin: pt,
      initialBox: { x: ann.x, y: ann.y, w: ann.w, h: ann.h },
      snapshot: annotations,
    };
  };

  const startResizeAnnotation = (e: React.PointerEvent, ann: EditorAnnotation, handle: ResizeHandle) => {
    e.stopPropagation();
    if (!stageOverlayRef.current) return;
    const pt = getRelPoint(e, stageOverlayRef.current);
    stageOverlayRef.current.setPointerCapture(e.pointerId);
    dragRef.current = {
      mode: 'resize',
      annId: ann.id,
      handle,
      origin: pt,
      initialBox: { x: ann.x, y: ann.y, w: ann.w, h: ann.h },
      snapshot: annotations,
    };
  };

  const handleStageMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const action = dragRef.current;
    if (!action || !stageOverlayRef.current) return;
    const pt = getRelPoint(e, stageOverlayRef.current);

    if (action.mode === 'draw') {
      setLivePoints((prev) => [...prev, pt]);
      return;
    }

    if (action.mode === 'box') {
      setLiveBox({
        x: Math.min(action.origin.x, pt.x),
        y: Math.min(action.origin.y, pt.y),
        w: Math.abs(pt.x - action.origin.x),
        h: Math.abs(pt.y - action.origin.y),
      });
      return;
    }

    if (action.mode === 'move' && action.annId && action.initialBox) {
      const dx = pt.x - action.origin.x;
      const dy = pt.y - action.origin.y;
      let nx = Math.max(0, Math.min(1 - action.initialBox.w, action.initialBox.x + dx));
      let ny = Math.max(0, Math.min(1 - action.initialBox.h, action.initialBox.y + dy));

      // Gentle magnetic center snapping like Adobe Acrobat
      const nextSnap: { x?: number; y?: number } = {};
      const centerX = nx + action.initialBox.w / 2;
      const centerY = ny + action.initialBox.h / 2;
      if (Math.abs(centerX - 0.5) < 0.012) {
        nx = 0.5 - action.initialBox.w / 2;
        nextSnap.x = 0.5;
      }
      if (Math.abs(centerY - 0.5) < 0.012) {
        ny = 0.5 - action.initialBox.h / 2;
        nextSnap.y = 0.5;
      }
      setSnapGuide(nextSnap);

      setAnnotations((prev) =>
        prev.map((a) => (a.id === action.annId ? { ...a, x: nx, y: ny } : a))
      );
      return;
    }

    if (action.mode === 'resize' && action.annId && action.initialBox && action.handle) {
      const { x, y, w, h } = action.initialBox;
      const dx = pt.x - action.origin.x;
      const dy = pt.y - action.origin.y;
      const minW = 0.025;
      const minH = 0.016;
      let nx = x;
      let ny = y;
      let nw = w;
      let nh = h;

      if (action.handle.includes('e')) nw = Math.max(minW, Math.min(1 - x, w + dx));
      if (action.handle.includes('s')) nh = Math.max(minH, Math.min(1 - y, h + dy));
      if (action.handle.includes('w')) {
        const clampedDx = Math.min(w - minW, Math.max(-x, dx));
        nx = x + clampedDx;
        nw = w - clampedDx;
      }
      if (action.handle.includes('n')) {
        const clampedDy = Math.min(h - minH, Math.max(-y, dy));
        ny = y + clampedDy;
        nh = h - clampedDy;
      }

      setAnnotations((prev) =>
        prev.map((a) => (a.id === action.annId ? { ...a, x: nx, y: ny, w: nw, h: nh } : a))
      );
    }
  };

  const handleStageUp = () => {
    const action = dragRef.current;
    if (!action || !activePage) return;
    dragRef.current = null;
    setSnapGuide({});

    if (action.mode === 'move' || action.mode === 'resize') {
      if (action.snapshot) {
        setUndoStack((prev) => [...prev.slice(-39), action.snapshot!]);
        setRedoStack([]);
      }
      return;
    }

    if (action.mode === 'draw' && livePoints.length > 1) {
      const newAnn: EditorAnnotation = {
        id: `ann_${Date.now()}`,
        pageId: activePage.id,
        kind: 'draw',
        x: 0,
        y: 0,
        w: 1,
        h: 1,
        color: strokeColor,
        strokeWidth,
        opacity: 1,
        points: livePoints,
      };
      commitAnnotations([...annotations, newAnn]);
      setLivePoints([]);
      return;
    }

    if (action.mode === 'box' && liveBox && (liveBox.w > 0.008 || liveBox.h > 0.006)) {
      const kind = activeTool as EditorAnnotation['kind'];
      const newAnn: EditorAnnotation = {
        id: `ann_${Date.now()}`,
        pageId: activePage.id,
        kind,
        x: liveBox.x,
        y: liveBox.y,
        w: Math.max(liveBox.w, 0.02),
        h: Math.max(liveBox.h, 0.015),
        color: kind === 'highlight' ? '#FACC15' : kind === 'whiteout' ? '#FFFFFF' : strokeColor,
        fillColor: kind === 'whiteout' ? '#FFFFFF' : fillColor,
        strokeWidth,
        opacity: kind === 'highlight' ? 0.38 : 1,
      };
      commitAnnotations([...annotations, newAnn]);
      setSelectedId(newAnn.id);
      if (kind !== 'highlight' && kind !== 'underline' && kind !== 'strike') {
        setActiveTool('select');
      }
    }

    setLivePoints([]);
    setLiveBox(null);
  };

  const handleSaveEditedPdf = async () => {
    if (files.length === 0 || pages.length === 0) return;
    setSaving(true);
    setError(null);
    const started = Date.now();
    try {
      const { blob, pageCount, annotationCount, formFieldsUpdated } = await exportEditedPdf({
        sourceFile: files[0],
        pages,
        annotations,
        overlays,
        existingFormValues,
      });

      const stats = [
        { label: 'Text & Visual Edits', value: String(annotationCount) },
        { label: 'Output Pages', value: String(pageCount) },
      ];
      if (formFieldsUpdated > 0) {
        stats.push({ label: 'Form Fields Updated', value: String(formFieldsUpdated) });
      }

      setReport({
        outputs: [
          {
            id: 'edited_pdf',
            name: `${stripExt(files[0].name)}_edited.pdf`,
            blob,
            mimeType: 'application/pdf',
            size: blob.size,
          },
        ],
        stats,
        warnings: [
          'Existing PDF form fields are updated natively in the PDF AcroForm dictionary. Edits to static uploaded PDF text are saved using color-matched vector patch-and-replace layers while keeping untouched PDF streams intact.',
        ],
      });
      void reportTelemetry(
        {
          toolId: 'pdf-editor',
          toolName: 'Edit PDF',
          fileName: files[0].name,
          success: true,
          durationMs: Date.now() - started,
        },
        authToken
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to export edited PDF.';
      setError(msg);
      void reportTelemetry(
        {
          toolId: 'pdf-editor',
          toolName: 'Edit PDF',
          success: false,
          durationMs: Date.now() - started,
          errorMessage: msg,
        },
        authToken
      );
    } finally {
      setSaving(false);
    }
  };

  const pageAnnotations = useMemo(
    () => (activePage ? annotations.filter((a) => a.pageId === activePage.id) : []),
    [annotations, activePage]
  );

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return pageTextSpans.filter((s) => s.str.toLowerCase().includes(q));
  }, [pageTextSpans, searchQuery]);

  // Grouped Adobe-style Ribbon Tool Definitions
  const toolGroups: Array<{
    group: string;
    items: Array<{
      id: EditorTool;
      label: string;
      shortcut?: string;
      icon: React.ComponentType<{ className?: string }>;
    }>;
  }> = [
    {
      group: 'Edit',
      items: [
        { id: 'select', label: 'Select', shortcut: 'V', icon: MousePointer2 },
        { id: 'edit-text', label: 'Edit Text', shortcut: 'E', icon: FilePlus2 },
        { id: 'text', label: 'Add Text', shortcut: 'T', icon: Type },
        { id: 'whiteout', label: 'Whiteout', shortcut: 'W', icon: Square },
      ],
    },
    {
      group: 'Annotate',
      items: [
        { id: 'highlight', label: 'Highlight', shortcut: 'H', icon: Highlighter },
        { id: 'underline', label: 'Underline', shortcut: 'U', icon: Underline },
        { id: 'strike', label: 'Strike', shortcut: 'S', icon: Strikethrough },
        { id: 'note', label: 'Comment', shortcut: 'C', icon: StickyNote },
        { id: 'draw', label: 'Ink', shortcut: 'P', icon: PenTool },
      ],
    },
    {
      group: 'Insert',
      items: [
        { id: 'rect', label: 'Rect', shortcut: 'R', icon: Square },
        { id: 'circle', label: 'Ellipse', shortcut: 'O', icon: Circle },
        { id: 'arrow', label: 'Arrow', shortcut: 'L', icon: ArrowRight },
        { id: 'image', label: 'Image', icon: ImageIcon },
        { id: 'signature', label: 'Sign', icon: Signature },
        { id: 'stamp', label: 'Stamp', icon: Stamp },
        { id: 'checkbox', label: 'Check', icon: CheckSquare },
        { id: 'textfield', label: 'Field', icon: FormInput },
        { id: 'link', label: 'Link', icon: Link2 },
        { id: 'date', label: 'Date', icon: Calendar },
        { id: 'eraser', label: 'Erase', shortcut: 'X', icon: Eraser },
      ],
    },
  ];

  const handleSelectTool = (toolId: EditorTool) => {
    if (toolId === 'image') {
      imageInputRef.current?.click();
      return;
    }
    if (toolId === 'signature') {
      setShowSigModal(true);
      return;
    }
    setActiveTool(toolId);
    if (toolId !== 'select') setEditingTextId(null);
  };

  if (files.length === 0) {
    return (
      <div className="space-y-5">
        <UniversalUploader
          accept=".pdf,application/pdf"
          acceptLabel="PDF Documents (.pdf)"
          files={files}
          onFilesChange={(next) => {
            setFiles(next);
            setAnnotations([]);
            setUndoStack([]);
            setRedoStack([]);
            setReport(null);
          }}
        />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 text-xs text-slate-600 dark:text-slate-400">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
            <p className="font-semibold text-slate-900 dark:text-white">Edit Uploaded PDF Data Directly</p>
            <p className="mt-1">Click any line, number, or table cell on your uploaded PDF to change it in place with automatic background color matching, or bulk-update values with Find &amp; Replace.</p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
            <p className="font-semibold text-slate-900 dark:text-white">Native Form Fields &amp; Direct Canvas</p>
            <p className="mt-1">Modify existing fillable PDF form fields directly, drag and resize objects with 8-point handles, and double-click text or comments anywhere on the page.</p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
            <p className="font-semibold text-slate-900 dark:text-white">Page Manager &amp; Signature Studio</p>
            <p className="mt-1">Rotate, duplicate, reorder, or insert blank pages from the thumbnail rail, and sign with drawn, typed, or uploaded signatures.</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" ref={workspaceRef}>
      {/* Hidden image input */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          handleImagePick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Adobe-Style Studio Shell */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden flex flex-col">
        {/* TOP APPLICATION BAR: Document Info, History, Zoom, Search, Export */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-900 text-slate-100">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setShowLeftRail((v) => !v)}
              title="Toggle Pages & Comments Panel"
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                showLeftRail ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              <PanelLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate max-w-[200px] sm:max-w-[300px]">
                {files[0].name}
              </p>
              <p className="text-[11px] text-slate-400 tabular-nums">
                Page {activePageIndex + 1} / {pages.length || 1} · {annotations.length} edits
                {existingFormFields.length > 0 ? ` · ${existingFormFields.length} form fields` : ''}
              </p>
            </div>
          </div>

          {/* Center Zoom & Navigation Controls */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Undo (Ctrl+Z)"
              className="p-1.5 rounded-md text-slate-200 hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Redo (Ctrl+Y)"
              className="p-1.5 rounded-md text-slate-200 hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
            >
              <Redo2 className="w-4 h-4" />
            </button>

            <span className="mx-1.5 h-4 w-px bg-slate-700" />

            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
              title="Zoom Out"
              className="p-1.5 rounded-md text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <select
              aria-label="Zoom level"
              value={ZOOM_PRESETS.includes(zoom) ? String(zoom) : 'custom'}
              onChange={(e) => {
                if (e.target.value === 'fit') fitPageToWidth();
                else if (e.target.value !== 'custom') setZoom(Number(e.target.value));
              }}
              className="rounded-md bg-slate-800 border border-slate-700 px-2 py-1 text-xs font-mono tabular-nums text-white cursor-pointer"
            >
              {!ZOOM_PRESETS.includes(zoom) && (
                <option value="custom">{Math.round(zoom * 100)}%</option>
              )}
              <option value="fit">Fit Width</option>
              {ZOOM_PRESETS.map((zp) => (
                <option key={zp} value={String(zp)}>
                  {Math.round(zp * 100)}%
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
              title="Zoom In"
              className="p-1.5 rounded-md text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>

            <span className="mx-1.5 h-4 w-px bg-slate-700" />

            <button
              type="button"
              onClick={() => setShowSearchBar((v) => !v)}
              title="Find in PDF (Ctrl+F)"
              className={`p-1.5 rounded-md cursor-pointer ${
                showSearchBar ? 'bg-blue-600 text-white' : 'text-slate-200 hover:bg-slate-800'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => activePage && rotatePage(activePageIndex)}
              title="Rotate Current Page 90°"
              className="p-1.5 rounded-md text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <RotateCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              title="Print Document"
              className="hidden sm:inline-flex p-1.5 rounded-md text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => workspaceRef.current?.requestFullscreen?.().catch(() => {})}
              title="Fullscreen Studio"
              className="hidden sm:inline-flex p-1.5 rounded-md text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <Maximize className="w-4 h-4" />
            </button>
          </div>

          {/* Right Actions: Close, Inspector Toggle, Export PDF */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFiles([])}
              className="rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Change PDF
            </button>
            <button
              type="button"
              onClick={() => setShowRightPanel((v) => !v)}
              title="Toggle Properties Inspector"
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                showRightPanel ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              <PanelRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleSaveEditedPdf}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-3.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {saving ? 'Exporting...' : 'Export PDF'}
            </button>
          </div>
        </div>

        {/* SECOND RIBBON: Grouped Editing & Markup Tools */}
        <div className="flex items-center gap-2 overflow-x-auto px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
          {toolGroups.map((grp, gIdx) => (
            <React.Fragment key={grp.group}>
              {gIdx > 0 && <span className="h-6 w-px bg-slate-200 dark:bg-slate-800 shrink-0" />}
              <div className="flex items-center gap-1 shrink-0">
                {grp.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTool === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.shortcut ? `${item.label} (${item.shortcut})` : item.label}
                      onClick={() => handleSelectTool(item.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-700 text-white shadow-xs'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </React.Fragment>
          ))}
        </div>

        {/* CONTEXTUAL SUB-BAR: Active Tool Hints & Quick Search */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-400">
            {activeTool === 'edit-text' ? (
              <span>
                <strong className="text-blue-700 dark:text-blue-400">Edit Uploaded Text:</strong> Click any outlined line to edit in place, open{' '}
                <button
                  type="button"
                  onClick={() => {
                    setShowLeftRail(true);
                    setLeftTab('data');
                  }}
                  className="font-semibold text-blue-700 dark:text-blue-400 underline cursor-pointer"
                >
                  Data
                </button>{' '}
                for Find &amp; Replace / Form Fields, or launch{' '}
                <button
                  type="button"
                  onClick={() => {
                    setShowLeftRail(true);
                    setLeftTab('ai');
                  }}
                  className="font-semibold text-blue-700 dark:text-blue-400 underline cursor-pointer"
                >
                  Free AI Copilot
                </button>
                .
              </span>
            ) : activeTool === 'select' ? (
              <span>
                <strong className="text-slate-900 dark:text-white">Select &amp; Arrange:</strong> Drag any object to reposition, pull handles to resize, or double-click any uploaded PDF text to edit it inline.
              </span>
            ) : activeTool === 'eraser' ? (
              <span>
                <strong className="text-rose-700 dark:text-rose-400">Eraser:</strong> Click any placed annotation or overlay to remove it.
              </span>
            ) : (
              <span>
                <strong className="text-slate-900 dark:text-white">Active Tool ({activeTool}):</strong>{' '}
                {['draw', 'highlight', 'underline', 'strike', 'rect', 'circle', 'arrow', 'whiteout'].includes(activeTool)
                  ? 'Click and drag on the document page to draw.'
                  : 'Click anywhere on the page to place.'}
              </span>
            )}
          </div>

          {showSearchBar && (
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Find text on page..."
                  className="rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-8 pr-2.5 py-1 text-xs text-slate-900 dark:text-white w-48 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
              <span className="font-mono text-[11px] tabular-nums text-slate-500">
                {searchQuery.trim() ? `${searchMatches.length} matches` : ''}
              </span>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setShowSearchBar(false);
                }}
                className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* MAIN 3-PANE STUDIO WORKSPACE */}
        <div className="flex flex-1 min-h-[680px] max-h-[780px]">
          {/* LEFT RAIL: Page Thumbnails & Comments List */}
          {showLeftRail && (
            <aside className="w-72 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex flex-col">
              <div className="grid grid-cols-4 p-1.5 gap-1 border-b border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setLeftTab('pages')}
                  className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                    leftTab === 'pages'
                      ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Layers className="w-3 h-3 shrink-0" />
                  Pages
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab('data')}
                  className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                    leftTab === 'data'
                      ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Database className="w-3 h-3 shrink-0" />
                  Data
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab('ai')}
                  className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                    leftTab === 'ai'
                      ? 'bg-blue-700 text-white shadow-xs'
                      : 'text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40'
                  }`}
                >
                  <Sparkles className="w-3 h-3 shrink-0" />
                  AI
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab('comments')}
                  className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                    leftTab === 'comments'
                      ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <MessageSquare className="w-3 h-3 shrink-0" />
                  {annotations.length}
                </button>
              </div>

              {leftTab === 'pages' ? (
                <div className="flex-1 overflow-y-auto p-3 space-y-3">
                  {pages.map((spec, idx) => {
                    const isCurrent = idx === activePageIndex;
                    const countOnPage = annotations.filter((a) => a.pageId === spec.id).length;
                    return (
                      <div
                        key={spec.id}
                        onClick={() => setActivePageIndex(idx)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') setActivePageIndex(idx);
                        }}
                        className={`group rounded-lg border p-2 transition-colors cursor-pointer ${
                          isCurrent
                            ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="relative flex justify-center bg-slate-100 dark:bg-slate-950 rounded overflow-hidden aspect-[3/4]">
                          {spec.thumbnail ? (
                            <img
                              src={spec.thumbnail}
                              alt={`Page ${idx + 1}`}
                              style={{ transform: `rotate(${spec.rotation}deg)` }}
                              className="w-full h-full object-contain transition-transform"
                            />
                          ) : (
                            <div className="flex items-center justify-center text-[11px] text-slate-400">
                              {spec.sourcePage === null ? 'Blank Page' : `Page ${idx + 1}`}
                            </div>
                          )}
                        </div>
                        <div className="mt-2 flex items-center justify-between text-[11px]">
                          <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
                            {idx + 1}
                            {countOnPage > 0 ? ` · ${countOnPage}` : ''}
                          </span>
                          <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
                            <button
                              type="button"
                              title="Move Up"
                              disabled={idx === 0}
                              onClick={(e) => {
                                e.stopPropagation();
                                reorderPage(idx, -1);
                              }}
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-25 cursor-pointer"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              title="Move Down"
                              disabled={idx === pages.length - 1}
                              onClick={(e) => {
                                e.stopPropagation();
                                reorderPage(idx, 1);
                              }}
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-25 cursor-pointer"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              title="Rotate 90°"
                              onClick={(e) => {
                                e.stopPropagation();
                                rotatePage(idx);
                              }}
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              <RotateCw className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              title="Duplicate Page"
                              onClick={(e) => {
                                e.stopPropagation();
                                duplicatePage(idx);
                              }}
                              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              title="Delete Page"
                              disabled={pages.length <= 1}
                              onClick={(e) => {
                                e.stopPropagation();
                                deletePage(idx);
                              }}
                              className="p-1 text-slate-500 hover:text-rose-600 disabled:opacity-25 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => insertBlankPageAfter(activePageIndex)}
                    className="w-full rounded-lg border border-dashed border-slate-300 dark:border-slate-700 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-blue-600 hover:text-blue-700 dark:hover:text-blue-400 transition-colors cursor-pointer"
                  >
                    + Insert Blank Page
                  </button>
                </div>
              ) : leftTab === 'data' ? (
                <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
                  {/* Find & Replace Uploaded Text */}
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 space-y-2">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                      <Replace className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                      Find &amp; Replace Data
                    </div>
                    <input
                      type="text"
                      value={findText}
                      onChange={(e) => setFindText(e.target.value)}
                      placeholder="Find existing text..."
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={replaceText}
                      onChange={(e) => setReplaceText(e.target.value)}
                      placeholder="Replace with new value..."
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={!findText.trim()}
                        onClick={() => void handleFindAndReplace('page')}
                        className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 py-1.5 text-[11px] font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                      >
                        This Page
                      </button>
                      <button
                        type="button"
                        disabled={!findText.trim()}
                        onClick={() => void handleFindAndReplace('all')}
                        className="rounded-md bg-blue-700 hover:bg-blue-800 disabled:opacity-40 py-1.5 text-[11px] font-medium text-white whitespace-nowrap cursor-pointer"
                      >
                        All Pages
                      </button>
                    </div>
                    {replaceFeedback && (
                      <p className="text-[11px] text-blue-700 dark:text-blue-400 leading-snug">
                        {replaceFeedback}
                      </p>
                    )}
                  </div>

                  {/* Existing Native AcroForm Fields */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        PDF Form Fields
                      </p>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {existingFormFields.length}
                      </span>
                    </div>
                    {existingFormFields.length === 0 ? (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        No interactive AcroForm fields detected in this PDF. Edit static text lines below or directly on the page.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {existingFormFields.map((field) => {
                          const val = existingFormValues[field.name];
                          return (
                            <div
                              key={field.name}
                              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 space-y-1"
                            >
                              <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate">
                                {field.name}
                              </label>
                              {field.kind === 'checkbox' ? (
                                <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(val)}
                                    onChange={(e) =>
                                      setExistingFormValues((prev) => ({
                                        ...prev,
                                        [field.name]: e.target.checked,
                                      }))
                                    }
                                    className="accent-blue-700"
                                  />
                                  Checked
                                </label>
                              ) : field.kind === 'dropdown' || field.kind === 'radio' ? (
                                <select
                                  value={String(val ?? '')}
                                  onChange={(e) =>
                                    setExistingFormValues((prev) => ({
                                      ...prev,
                                      [field.name]: e.target.value,
                                    }))
                                  }
                                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-[11px] text-slate-900 dark:text-white"
                                >
                                  {(field.options || []).map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type="text"
                                  value={String(val ?? '')}
                                  onChange={(e) =>
                                    setExistingFormValues((prev) => ({
                                      ...prev,
                                      [field.name]: e.target.value,
                                    }))
                                  }
                                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-[11px] text-slate-900 dark:text-white"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Detected Uploaded Text Lines on Current Page */}
                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        Page {activePageIndex + 1} Text Lines
                      </p>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {pageTextSpans.length}
                      </span>
                    </div>
                    <input
                      type="text"
                      value={dataFilter}
                      onChange={(e) => setDataFilter(e.target.value)}
                      placeholder="Filter lines on this page..."
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-900 dark:text-white"
                    />
                    <div className="space-y-1.5">
                      {pageTextSpans.length === 0 ? (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          No selectable text layer on this page (it may be a scanned image — use OCR Scanner to extract text, or use Whiteout + Add Text).
                        </p>
                      ) : (
                        pageTextSpans
                          .filter((s) =>
                            dataFilter.trim()
                              ? s.str.toLowerCase().includes(dataFilter.trim().toLowerCase())
                              : true
                          )
                          .map((span) => {
                            const editedAnn = pageAnnotations.find((a) => a.sourceSpanId === span.id);
                            return (
                              <button
                                key={span.id}
                                type="button"
                                onClick={() => handleEditExistingSpan(span)}
                                className={`w-full text-left rounded-lg border px-2.5 py-1.5 transition-colors cursor-pointer ${
                                  editedAnn
                                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
                                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500'
                                }`}
                              >
                                <p className="text-[11px] text-slate-900 dark:text-slate-100 truncate font-medium">
                                  {editedAnn ? editedAnn.text : span.str}
                                </p>
                                <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-500">
                                  <span className="tabular-nums">{span.fontSizePt}pt · {span.fontFamily}</span>
                                  <span className={editedAnn ? 'text-blue-700 dark:text-blue-400 font-semibold' : ''}>
                                    {editedAnn ? 'Edited' : 'Click to edit'}
                                  </span>
                                </div>
                              </button>
                            );
                          })
                      )}
                    </div>
                  </div>
                </div>
              ) : leftTab === 'ai' ? (
                <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
                  {/* Prompt-to-Edit Uploaded PDF Page */}
                  <div className="rounded-lg border border-blue-200 dark:border-blue-900/60 bg-white dark:bg-slate-900 p-2.5 space-y-2.5">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-950 dark:text-white">
                      <Wand2 className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                      AI Prompt-to-Edit Page {activePageIndex + 1}
                    </div>
                    <textarea
                      rows={2}
                      value={aiPageInstruction}
                      onChange={(e) => setAiPageInstruction(e.target.value)}
                      placeholder='e.g. "Fix typos", "Update 2024 to 2026", "Translate headings to Spanish"...'
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                    />
                    <div className="flex flex-wrap gap-1">
                      {[
                        'Fix spelling & grammar',
                        'Make tone formal',
                        'Update 2024 to 2026',
                        'Translate to Spanish',
                      ].map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => void handleAiSuggestPageEdits(chip)}
                          disabled={aiPageLoading}
                          className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:border-blue-500 px-2 py-0.5 text-[10px] text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={aiPageLoading || !aiPageInstruction.trim()}
                      onClick={() => void handleAiSuggestPageEdits()}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-700 hover:bg-blue-800 disabled:opacity-45 py-1.5 text-xs font-semibold text-white cursor-pointer"
                    >
                      {aiPageLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      {aiPageLoading ? 'Analyzing Page...' : 'Suggest AI Edits'}
                    </button>
                    {aiPageSummary && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                        {aiPageSummary}
                      </p>
                    )}
                  </div>

                  {/* Proposed AI Edits with 1-Click Apply */}
                  {aiPageEdits.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-950 dark:text-white">
                          Proposed Changes ({aiPageEdits.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => applyAiSuggestionsToCanvas(aiPageEdits)}
                          className="rounded bg-emerald-700 hover:bg-emerald-800 px-2 py-0.5 text-[10px] font-semibold text-white cursor-pointer"
                        >
                          Apply All
                        </button>
                      </div>
                      <div className="space-y-2">
                        {aiPageEdits.map((ed) => (
                          <div
                            key={ed.spanId}
                            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 space-y-1"
                          >
                            <p className="text-[10px] text-rose-600 dark:text-rose-400 line-through break-words">
                              {ed.originalText}
                            </p>
                            <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 break-words">
                              {ed.newText}
                            </p>
                            <div className="flex items-center justify-between pt-1">
                              <span className="text-[10px] text-slate-500 truncate pr-2">{ed.reason}</span>
                              <button
                                type="button"
                                onClick={() => applyAiSuggestionsToCanvas([ed])}
                                className="rounded bg-blue-700 hover:bg-blue-800 px-2 py-0.5 text-[10px] font-semibold text-white shrink-0 cursor-pointer"
                              >
                                Apply
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Instant Page Summary & Read Aloud */}
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 space-y-2">
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Quick Free AI Page Tools
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={aiPageLoading}
                        onClick={() => void handleAiSummarizeActivePage()}
                        className="rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:border-blue-500 py-1.5 text-[11px] font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                      >
                        Summarize Page
                      </button>
                      <button
                        type="button"
                        disabled={aiPageAudioLoading}
                        onClick={() => void handleAiReadPageAloud()}
                        className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:border-blue-500 py-1.5 text-[11px] font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                      >
                        {aiPageAudioLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Volume2 className="w-3 h-3" />}
                        Read Aloud
                      </button>
                    </div>
                    {aiPageAudioUrl && (
                      <audio controls src={aiPageAudioUrl} className="w-full h-8 pt-1" />
                    )}
                    {aiPageAnswer && (
                      <div className="rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2 text-[11px] text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed max-h-52 overflow-y-auto">
                        {aiPageAnswer}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
                  {annotations.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 p-3 text-center">
                      No edits or comments added yet. Click any text on the page or select a tool from the ribbon above.
                    </p>
                  ) : (
                    annotations.map((ann) => {
                      const pIdx = pages.findIndex((p) => p.id === ann.pageId);
                      const isSel = ann.id === selectedId;
                      return (
                        <div
                          key={ann.id}
                          onClick={() => {
                            if (pIdx >= 0) setActivePageIndex(pIdx);
                            setSelectedId(ann.id);
                          }}
                          className={`rounded-lg border p-2.5 text-xs cursor-pointer transition-colors ${
                            isSel
                              ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold capitalize text-slate-900 dark:text-white">
                              {ann.coverBackground ? 'Edited Text' : ann.kind}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                              P.{pIdx >= 0 ? pIdx + 1 : 1}
                            </span>
                          </div>
                          {ann.text && (
                            <p className="mt-1 text-slate-600 dark:text-slate-400 truncate">{ann.text}</p>
                          )}
                          <div className="mt-1.5 flex items-center justify-between">
                            {ann.kind === 'note' ? (
                              <span className="text-[10px] text-slate-500">
                                {ann.author || 'Reviewer'} · {ann.resolved ? 'Resolved' : 'Open'}
                              </span>
                            ) : (
                              <span />
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteAnnotation(ann.id);
                              }}
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                              aria-label="Delete annotation"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </aside>
          )}

          {/* CENTER STAGE: Scrollable High-DPI PDF Canvas + Direct Manipulation Layer */}
          <div
            ref={stageScrollRef}
            className="flex-1 overflow-auto bg-slate-200/80 dark:bg-slate-950 p-6 flex flex-col items-center relative"
          >
            <div
              ref={stageOverlayRef}
              onPointerDown={handleStageDown}
              onPointerMove={handleStageMove}
              onPointerUp={handleStageUp}
              className={`relative inline-block bg-white shadow-xl ring-1 ring-slate-900/10 select-none touch-none ${
                activeTool === 'select'
                  ? 'cursor-default'
                  : activeTool === 'eraser'
                  ? 'cursor-not-allowed'
                  : 'cursor-crosshair'
              }`}
            >
              <canvas ref={pdfCanvasRef} className="block bg-white" />

              {/* LIVE PREVIEW: Document-Wide Watermark, Headers, Footers & Page Numbers */}
              <div className="pointer-events-none absolute inset-0 overflow-hidden">
                {overlays.watermarkText.trim() && (
                  <div
                    className="absolute inset-0 flex items-center justify-center"
                    style={{ opacity: overlays.watermarkOpacity }}
                  >
                    <span
                      style={{
                        color: overlays.watermarkColor,
                        transform: `rotate(${-overlays.watermarkAngle}deg)`,
                        fontSize: `${Math.round(42 * zoom)}px`,
                      }}
                      className="font-bold tracking-wider whitespace-nowrap"
                    >
                      {overlays.watermarkText}
                    </span>
                  </div>
                )}
                {(overlays.headerLeft || overlays.headerCenter || overlays.headerRight) && (
                  <div
                    className="absolute top-2 inset-x-6 flex items-center justify-between text-slate-600"
                    style={{ fontSize: `${Math.max(8, 9 * zoom)}px` }}
                  >
                    <span>{overlays.headerLeft}</span>
                    <span>{overlays.headerCenter}</span>
                    <span>{overlays.headerRight}</span>
                  </div>
                )}
                {(overlays.footerLeft || overlays.footerCenter || overlays.footerRight || overlays.addPageNumbers) && (
                  <div
                    className="absolute bottom-2 inset-x-6 flex items-center justify-between text-slate-600"
                    style={{ fontSize: `${Math.max(8, 9 * zoom)}px` }}
                  >
                    <span>{overlays.footerLeft}</span>
                    <span>
                      {overlays.addPageNumbers && overlays.pageNumberPosition === 'bottom-center'
                        ? overlays.pageNumberFormat === 'x-slash-y'
                          ? `${activePageIndex + 1} / ${pages.length}`
                          : overlays.pageNumberFormat === 'x'
                          ? `${activePageIndex + 1}`
                          : `Page ${activePageIndex + 1} of ${pages.length}`
                        : overlays.footerCenter}
                    </span>
                    <span>
                      {overlays.addPageNumbers && overlays.pageNumberPosition === 'bottom-right'
                        ? overlays.pageNumberFormat === 'x-slash-y'
                          ? `${activePageIndex + 1} / ${pages.length}`
                          : overlays.pageNumberFormat === 'x'
                          ? `${activePageIndex + 1}`
                          : `Page ${activePageIndex + 1} of ${pages.length}`
                        : overlays.footerRight}
                    </span>
                  </div>
                )}
                {overlays.addPageNumbers && overlays.pageNumberPosition === 'top-right' && (
                  <div
                    className="absolute top-2 right-6 text-slate-600"
                    style={{ fontSize: `${Math.max(8, 9 * zoom)}px` }}
                  >
                    {overlays.pageNumberFormat === 'x-slash-y'
                      ? `${activePageIndex + 1} / ${pages.length}`
                      : overlays.pageNumberFormat === 'x'
                      ? `${activePageIndex + 1}`
                      : `Page ${activePageIndex + 1} of ${pages.length}`}
                  </div>
                )}
              </div>

              {/* SEARCH MATCH HIGHLIGHTS */}
              {searchMatches.map((span) => (
                <div
                  key={`match_${span.id}`}
                  style={{
                    left: `${span.x * 100}%`,
                    top: `${span.y * 100}%`,
                    width: `${span.w * 100}%`,
                    height: `${span.h * 100}%`,
                  }}
                  className="pointer-events-none absolute bg-amber-400/45 ring-1 ring-amber-600 rounded-[2px]"
                />
              ))}

              {/* ACROBAT "EDIT TEXT" INTERACTIVE TEXT-SPAN BOUNDING BOXES (click in Edit Text, double-click in Select) */}
              {(activeTool === 'edit-text' || activeTool === 'select') &&
                pageTextSpans
                  .filter((span) => !pageAnnotations.some((a) => a.sourceSpanId === span.id))
                  .map((span) => (
                    <div
                      key={span.id}
                      role="button"
                      tabIndex={activeTool === 'edit-text' ? 0 : -1}
                      title={
                        activeTool === 'edit-text'
                          ? `Click to edit: "${span.str}"`
                          : `Double-click to edit: "${span.str}"`
                      }
                      onClick={(e) => {
                        if (activeTool === 'edit-text') handleEditExistingSpan(span, e);
                      }}
                      onDoubleClick={(e) => handleEditExistingSpan(span, e)}
                      onKeyDown={(e) => {
                        if (activeTool === 'edit-text' && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          handleEditExistingSpan(span);
                        }
                      }}
                      style={{
                        left: `${span.x * 100}%`,
                        top: `${span.y * 100}%`,
                        width: `${span.w * 100}%`,
                        height: `${span.h * 100}%`,
                      }}
                      className={
                        activeTool === 'edit-text'
                          ? 'absolute border border-dashed border-blue-500/55 bg-blue-500/5 hover:bg-blue-500/20 hover:border-blue-700 transition-colors cursor-text'
                          : 'absolute border border-transparent hover:border-blue-400/50 hover:bg-blue-500/5 transition-colors cursor-text'
                      }
                    />
                  ))}

              {/* MAGNETIC CENTER SNAP GUIDES */}
              {snapGuide.x !== undefined && (
                <div
                  style={{ left: `${snapGuide.x * 100}%` }}
                  className="pointer-events-none absolute inset-y-0 w-px bg-blue-500/80"
                />
              )}
              {snapGuide.y !== undefined && (
                <div
                  style={{ top: `${snapGuide.y * 100}%` }}
                  className="pointer-events-none absolute inset-x-0 h-px bg-blue-500/80"
                />
              )}

              {/* SVG VECTOR LAYER: Freehand Ink & Arrows */}
              <svg
                className="absolute inset-0 w-full h-full pointer-events-none"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                <defs>
                  {pageAnnotations
                    .filter((a) => a.kind === 'arrow')
                    .map((a) => (
                      <marker
                        key={`mk_${a.id}`}
                        id={`arrow_${a.id}`}
                        markerWidth="6"
                        markerHeight="6"
                        refX="4.5"
                        refY="3"
                        orient="auto"
                      >
                        <path d="M0,0 L6,3 L0,6 Z" fill={a.color} />
                      </marker>
                    ))}
                </defs>
                {pageAnnotations
                  .filter((a) => a.kind === 'draw' && a.points)
                  .map((a) => (
                    <polyline
                      key={a.id}
                      fill="none"
                      stroke={a.color}
                      strokeOpacity={a.opacity ?? 1}
                      strokeWidth={Math.max(0.25, (a.strokeWidth ?? 2) * 0.22)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={a.points!.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                    />
                  ))}
                {livePoints.length > 1 && (
                  <polyline
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={Math.max(0.25, strokeWidth * 0.22)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={livePoints.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                  />
                )}
                {pageAnnotations
                  .filter((a) => a.kind === 'arrow')
                  .map((a) => (
                    <line
                      key={a.id}
                      x1={a.x * 100}
                      y1={a.y * 100}
                      x2={(a.x + a.w) * 100}
                      y2={(a.y + a.h) * 100}
                      stroke={a.color}
                      strokeOpacity={a.opacity ?? 1}
                      strokeWidth={Math.max(0.3, (a.strokeWidth ?? 2) * 0.22)}
                      markerEnd={`url(#arrow_${a.id})`}
                    />
                  ))}
              </svg>

              {/* DIRECT-MANIPULATION ANNOTATION OVERLAYS */}
              {pageAnnotations
                .filter((a) => a.kind !== 'draw')
                .map((ann) => {
                  const isSel = selectedId === ann.id;
                  const isInlineEditing = editingTextId === ann.id;
                  const isResizable = !['checkbox', 'arrow'].includes(ann.kind);

                  return (
                    <div
                      key={ann.id}
                      onPointerDown={(e) => startMoveAnnotation(e, ann)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (['text', 'note', 'link', 'stamp', 'textfield', 'date'].includes(ann.kind)) {
                          setSelectedId(ann.id);
                          setEditingTextId(ann.id);
                        }
                      }}
                      style={{
                        left: `${ann.x * 100}%`,
                        top: `${ann.y * 100}%`,
                        width: `${ann.w * 100}%`,
                        height: `${ann.h * 100}%`,
                        opacity: ann.opacity ?? 1,
                      }}
                      className={`absolute group ${
                        activeTool === 'eraser'
                          ? 'cursor-pointer hover:ring-2 hover:ring-rose-500'
                          : isInlineEditing
                          ? 'cursor-text'
                          : 'cursor-move'
                      } ${isSel ? 'ring-1.5 ring-blue-600 z-20' : 'hover:ring-1 hover:ring-blue-400/70 z-10'}`}
                    >
                      {/* Floating Acrobat Quick Mini-Bar above selected object */}
                      {isSel && !isInlineEditing && (
                        <div
                          onPointerDown={(e) => e.stopPropagation()}
                          className="absolute -top-9 left-0 flex items-center gap-0.5 rounded-lg bg-slate-900 text-white px-1.5 py-1 shadow-lg whitespace-nowrap z-30"
                        >
                          {['text', 'note', 'link', 'stamp', 'textfield'].includes(ann.kind) && (
                            <button
                              type="button"
                              onClick={() => setEditingTextId(ann.id)}
                              className="px-2 py-0.5 text-[11px] font-medium hover:bg-slate-700 rounded cursor-pointer"
                            >
                              Edit
                            </button>
                          )}
                          <button
                            type="button"
                            title="Duplicate (Ctrl+D)"
                            onClick={duplicateSelected}
                            className="p-1 hover:bg-slate-700 rounded cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            title="Delete (Del)"
                            onClick={() => deleteAnnotation(ann.id)}
                            className="p-1 text-rose-400 hover:bg-slate-700 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}

                      {/* Whiteout patch */}
                      {ann.kind === 'whiteout' && (
                        <div
                          className="w-full h-full border border-dashed border-slate-300/80"
                          style={{ backgroundColor: ann.fillColor || '#FFFFFF' }}
                        />
                      )}

                      {/* Text / Date / Link / Edited Span */}
                      {(ann.kind === 'text' || ann.kind === 'date' || ann.kind === 'link') && (
                        <div
                          style={{
                            backgroundColor:
                              ann.coverBackground || (ann.fillColor && ann.fillColor !== 'transparent')
                                ? ann.fillColor && ann.fillColor !== 'transparent'
                                  ? ann.fillColor
                                  : '#FFFFFF'
                                : 'transparent',
                            fontFamily: cssFontForFamily(ann.fontFamily),
                            fontSize: `${(ann.fontSize || 14) * zoom}px`,
                            color: ann.kind === 'link' ? '#1D4ED8' : ann.color,
                            fontWeight: ann.bold || ann.kind === 'link' ? 700 : 400,
                            fontStyle: ann.italic ? 'italic' : 'normal',
                            textAlign: ann.align || 'left',
                            lineHeight: 1.22,
                          }}
                          className="w-full h-full px-0.5 overflow-visible"
                        >
                          {isInlineEditing ? (
                            <textarea
                              autoFocus
                              value={ann.text || ''}
                              onChange={(e) => updateSelected({ text: e.target.value }, false)}
                              onBlur={() => setEditingTextId(null)}
                              onPointerDown={(e) => e.stopPropagation()}
                              className="w-full h-full min-h-[24px] bg-white/95 text-inherit font-inherit resize-none outline-none ring-1 ring-blue-600 rounded-xs px-0.5"
                              style={{
                                fontFamily: 'inherit',
                                fontSize: 'inherit',
                                fontWeight: 'inherit',
                                fontStyle: 'inherit',
                                textAlign: ann.align || 'left',
                              }}
                            />
                          ) : (
                            <div
                              className={`whitespace-pre-wrap break-words ${
                                ann.kind === 'link' ? 'underline' : ''
                              }`}
                            >
                              {ann.text}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Stamp */}
                      {ann.kind === 'stamp' && (
                        <div
                          style={{
                            borderColor: ann.color,
                            color: ann.color,
                            fontSize: `${(ann.fontSize || 14) * zoom}px`,
                          }}
                          className="w-full h-full border-2 flex items-center justify-center font-bold tracking-wider uppercase px-2"
                        >
                          {isInlineEditing ? (
                            <input
                              autoFocus
                              value={ann.text || ''}
                              onChange={(e) => updateSelected({ text: e.target.value }, false)}
                              onBlur={() => setEditingTextId(null)}
                              onPointerDown={(e) => e.stopPropagation()}
                              className="w-full text-center bg-transparent outline-none uppercase font-bold"
                            />
                          ) : (
                            ann.text
                          )}
                        </div>
                      )}

                      {/* Sticky Comment Note */}
                      {ann.kind === 'note' && (
                        <div className="w-full h-full rounded-sm bg-amber-100 border border-amber-400 text-amber-950 p-1.5 shadow-sm flex flex-col overflow-hidden">
                          <div className="flex items-center justify-between text-[10px] font-bold text-amber-900 border-b border-amber-300/70 pb-0.5 mb-1">
                            <span className="truncate">{ann.author || 'Reviewer'}</span>
                            {ann.resolved && <Check className="w-3 h-3 text-emerald-700" />}
                          </div>
                          {isInlineEditing ? (
                            <textarea
                              autoFocus
                              value={ann.text || ''}
                              onChange={(e) => updateSelected({ text: e.target.value }, false)}
                              onBlur={() => setEditingTextId(null)}
                              onPointerDown={(e) => e.stopPropagation()}
                              className="flex-1 w-full bg-transparent text-[11px] resize-none outline-none"
                            />
                          ) : (
                            <p className="text-[11px] leading-snug overflow-hidden">{ann.text}</p>
                          )}
                        </div>
                      )}

                      {/* Highlight / Underline / Strike / Shapes */}
                      {ann.kind === 'highlight' && (
                        <div className="w-full h-full" style={{ backgroundColor: ann.color }} />
                      )}
                      {ann.kind === 'underline' && (
                        <div className="w-full h-full flex items-end">
                          <div
                            className="w-full"
                            style={{ borderBottom: `${ann.strokeWidth ?? 2}px solid ${ann.color}` }}
                          />
                        </div>
                      )}
                      {ann.kind === 'strike' && (
                        <div className="w-full h-full flex items-center">
                          <div
                            className="w-full"
                            style={{ borderTop: `${ann.strokeWidth ?? 2}px solid ${ann.color}` }}
                          />
                        </div>
                      )}
                      {ann.kind === 'rect' && (
                        <div
                          className="w-full h-full"
                          style={{
                            border: `${ann.strokeWidth ?? 2}px solid ${ann.color}`,
                            backgroundColor:
                              ann.fillColor && ann.fillColor !== 'transparent' ? ann.fillColor : 'transparent',
                          }}
                        />
                      )}
                      {ann.kind === 'circle' && (
                        <div
                          className="w-full h-full rounded-full"
                          style={{
                            border: `${ann.strokeWidth ?? 2}px solid ${ann.color}`,
                            backgroundColor:
                              ann.fillColor && ann.fillColor !== 'transparent' ? ann.fillColor : 'transparent',
                          }}
                        />
                      )}

                      {/* Image & Signature */}
                      {(ann.kind === 'image' || ann.kind === 'signature') && ann.imageDataUrl && (
                        <img
                          src={ann.imageDataUrl}
                          alt={ann.kind}
                          draggable={false}
                          className="w-full h-full object-contain pointer-events-none"
                        />
                      )}

                      {/* Interactive Form Controls */}
                      {ann.kind === 'checkbox' && (
                        <div className="w-full h-full flex items-center justify-center">
                          <input
                            type="checkbox"
                            checked={Boolean(ann.checked)}
                            onPointerDown={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              commitAnnotations(
                                annotations.map((x) =>
                                  x.id === ann.id ? { ...x, checked: e.target.checked } : x
                                )
                              );
                            }}
                            className="w-4 h-4 accent-blue-700 cursor-pointer"
                          />
                        </div>
                      )}
                      {ann.kind === 'textfield' && (
                        <div className="w-full h-full border border-blue-500 bg-blue-50/75 px-1.5 text-xs text-slate-800 flex items-center">
                          {isInlineEditing ? (
                            <input
                              autoFocus
                              value={ann.text || ''}
                              onChange={(e) => updateSelected({ text: e.target.value }, false)}
                              onBlur={() => setEditingTextId(null)}
                              onPointerDown={(e) => e.stopPropagation()}
                              className="w-full bg-transparent outline-none text-xs"
                            />
                          ) : (
                            <span className="truncate">{ann.text}</span>
                          )}
                        </div>
                      )}

                      {/* 8-Point Resize Handles when selected */}
                      {isSel && isResizable && !isInlineEditing && (
                        <>
                          {(
                            [
                              { h: 'nw' as const, cls: '-top-1.5 -left-1.5 cursor-nwse-resize' },
                              { h: 'ne' as const, cls: '-top-1.5 -right-1.5 cursor-nesw-resize' },
                              { h: 'sw' as const, cls: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
                              { h: 'se' as const, cls: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
                              { h: 'n' as const, cls: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                              { h: 's' as const, cls: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                              { h: 'w' as const, cls: 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize' },
                              { h: 'e' as const, cls: 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize' },
                            ] as const
                          ).map(({ h, cls }) => (
                            <span
                              key={h}
                              onPointerDown={(e) => startResizeAnnotation(e, ann, h)}
                              className={`absolute w-2.5 h-2.5 rounded-xs bg-white border-2 border-blue-600 shadow-xs z-30 ${cls}`}
                            />
                          ))}
                        </>
                      )}
                    </div>
                  );
                })}

              {/* Live drag box marquee */}
              {liveBox && (
                <div
                  style={{
                    left: `${liveBox.x * 100}%`,
                    top: `${liveBox.y * 100}%`,
                    width: `${liveBox.w * 100}%`,
                    height: `${liveBox.h * 100}%`,
                  }}
                  className="pointer-events-none absolute border-2 border-dashed border-blue-600 bg-blue-500/15"
                />
              )}
            </div>

            {/* Floating Bottom Page Stepper */}
            <div className="sticky bottom-2 mt-5 inline-flex items-center gap-2 rounded-full border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs px-3 py-1.5 shadow-md text-xs">
              <button
                type="button"
                disabled={activePageIndex <= 0}
                onClick={() => setActivePageIndex((i) => Math.max(0, i - 1))}
                className="p-1 text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200 px-1">
                {activePageIndex + 1} / {pages.length || 1}
              </span>
              <button
                type="button"
                disabled={activePageIndex >= pages.length - 1}
                onClick={() => setActivePageIndex((i) => Math.min(pages.length - 1, i + 1))}
                className="p-1 text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* RIGHT CONTEXTUAL PROPERTIES INSPECTOR (Acrobat Pro Style) */}
          {showRightPanel && (
            <aside className="w-72 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/80 overflow-y-auto p-4 space-y-5 text-xs">
              {selectedAnn ? (
                /* OBJECT PROPERTIES INSPECTOR */
                <div className="space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
                    <div>
                      <h3 className="font-display text-sm font-semibold capitalize text-slate-950 dark:text-white">
                        {selectedAnn.coverBackground ? 'Edited Text Block' : `${selectedAnn.kind} Properties`}
                      </h3>
                      <p className="text-[11px] text-slate-500">Live canvas &amp; export settings</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedId(null)}
                      className="text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Text content editor */}
                  {['text', 'date', 'link', 'stamp', 'note', 'textfield'].includes(selectedAnn.kind) && (
                    <div className="space-y-1.5">
                      <label className="block font-medium text-slate-600 dark:text-slate-400">
                        Content
                      </label>
                      <textarea
                        rows={selectedAnn.kind === 'note' || selectedAnn.kind === 'text' ? 3 : 1}
                        value={selectedAnn.text || ''}
                        onChange={(e) => updateSelected({ text: e.target.value }, false)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-950 dark:text-white"
                      />
                      {selectedAnn.originalText && (
                        <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-2 py-1.5 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
                              Original PDF Text
                            </span>
                            {selectedAnn.text !== selectedAnn.originalText && (
                              <button
                                type="button"
                                onClick={() => updateSelected({ text: selectedAnn.originalText })}
                                className="text-[10px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                              >
                                Reset
                              </button>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 break-words">
                            {selectedAnn.originalText}
                          </p>
                        </div>
                      )}

                      {/* 1-Click Free AI Rewrite & Translate on Selected Block */}
                      <div className="rounded-md border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 p-2 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 dark:text-blue-400 uppercase tracking-wide">
                            <Sparkles className="w-3 h-3" />
                            Free AI Rewrite
                          </span>
                          {aiBlockLoading && <Loader2 className="w-3 h-3 animate-spin text-blue-600" />}
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              { id: 'fix-grammar', label: 'Fix Text' },
                              { id: 'professional', label: 'Formal' },
                              { id: 'shorten', label: 'Shorter' },
                            ] as const
                          ).map((btn) => (
                            <button
                              key={btn.id}
                              type="button"
                              disabled={aiBlockLoading}
                              onClick={() => void handleAiRewriteSelected(btn.id)}
                              className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:border-blue-600 py-1 text-[10px] font-medium text-slate-800 dark:text-slate-200 disabled:opacity-45 cursor-pointer"
                            >
                              {btn.label}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={aiTranslateLang}
                            onChange={(e) => setAiTranslateLang(e.target.value)}
                            placeholder="Language"
                            className="flex-1 min-w-0 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-0.5 text-[10px] text-slate-900 dark:text-white"
                          />
                          <button
                            type="button"
                            disabled={aiBlockLoading || !aiTranslateLang.trim()}
                            onClick={() => void handleAiRewriteSelected('translate')}
                            className="rounded bg-blue-700 hover:bg-blue-800 disabled:opacity-45 px-2 py-1 text-[10px] font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Translate
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Link URL */}
                  {selectedAnn.kind === 'link' && (
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Clickable Destination URL
                      </label>
                      <input
                        type="url"
                        value={selectedAnn.url || ''}
                        onChange={(e) => updateSelected({ url: e.target.value }, false)}
                        placeholder="https://example.com"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </div>
                  )}

                  {/* Sticky note author & resolved */}
                  {selectedAnn.kind === 'note' && (
                    <div className="space-y-2.5">
                      <div>
                        <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Comment Author
                        </label>
                        <input
                          type="text"
                          value={selectedAnn.author || ''}
                          onChange={(e) => updateSelected({ author: e.target.value }, false)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                        />
                      </div>
                      <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedAnn.resolved)}
                          onChange={(e) => updateSelected({ resolved: e.target.checked })}
                          className="accent-emerald-600"
                        />
                        Mark comment as resolved
                      </label>
                    </div>
                  )}

                  {/* Stamp Preset Quick Switcher */}
                  {selectedAnn.kind === 'stamp' && (
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                        Stamp Preset
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {STAMP_PRESETS.map((st) => (
                          <button
                            key={st.label}
                            type="button"
                            onClick={() => updateSelected({ text: st.label, color: st.color })}
                            style={{ color: st.color, borderColor: st.color }}
                            className="rounded border px-2 py-1 text-[10px] font-bold tracking-wide hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Typography controls */}
                  {['text', 'date', 'link', 'stamp'].includes(selectedAnn.kind) && (
                    <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <label className="block font-medium text-slate-600 dark:text-slate-400">
                        Typography
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        <select
                          value={selectedAnn.fontFamily || 'helvetica'}
                          onChange={(e) =>
                            updateSelected({ fontFamily: e.target.value as FontFamilyChoice })
                          }
                          className="col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                        >
                          <option value="helvetica">Helvetica Sans</option>
                          <option value="times">Times Serif</option>
                          <option value="courier">Courier Mono</option>
                        </select>
                        <input
                          type="number"
                          min={7}
                          max={72}
                          value={selectedAnn.fontSize || 14}
                          onChange={(e) =>
                            updateSelected({ fontSize: Math.max(7, Math.min(72, Number(e.target.value) || 14)) })
                          }
                          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 font-mono tabular-nums"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateSelected({ bold: !selectedAnn.bold })}
                            className={`p-1.5 rounded border cursor-pointer ${
                              selectedAnn.bold
                                ? 'bg-slate-900 dark:bg-blue-600 text-white border-transparent'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950'
                            }`}
                          >
                            <Bold className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => updateSelected({ italic: !selectedAnn.italic })}
                            className={`p-1.5 rounded border cursor-pointer ${
                              selectedAnn.italic
                                ? 'bg-slate-900 dark:bg-blue-600 text-white border-transparent'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950'
                            }`}
                          >
                            <Italic className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          {(
                            [
                              { id: 'left' as TextAlignChoice, icon: AlignLeft },
                              { id: 'center' as TextAlignChoice, icon: AlignCenter },
                              { id: 'right' as TextAlignChoice, icon: AlignRight },
                            ] as const
                          ).map(({ id, icon: Icon }) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => updateSelected({ align: id })}
                              className={`p-1.5 rounded border cursor-pointer ${
                                (selectedAnn.align || 'left') === id
                                  ? 'bg-slate-900 dark:bg-blue-600 text-white border-transparent'
                                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950'
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5" />
                            </button>
                          ))}
                        </div>
                      </div>

                      {selectedAnn.kind === 'text' && (
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedAnn.coverBackground)}
                              onChange={(e) =>
                                updateSelected({
                                  coverBackground: e.target.checked,
                                  fillColor: e.target.checked
                                    ? selectedAnn.fillColor && selectedAnn.fillColor !== 'transparent'
                                      ? selectedAnn.fillColor
                                      : '#FFFFFF'
                                    : 'transparent',
                                })
                              }
                              className="accent-blue-700"
                            />
                            Cover original text
                          </label>
                          {selectedAnn.coverBackground && (
                            <input
                              type="color"
                              title="Background patch color"
                              value={
                                selectedAnn.fillColor && selectedAnn.fillColor !== 'transparent'
                                  ? selectedAnn.fillColor
                                  : '#FFFFFF'
                              }
                              onChange={(e) => updateSelected({ fillColor: e.target.value })}
                              className="w-6 h-6 rounded border border-slate-300 cursor-pointer shrink-0"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Color Swatches */}
                  {!['image', 'signature', 'checkbox'].includes(selectedAnn.kind) && (
                    <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div className="flex items-center justify-between">
                        <label className="font-medium text-slate-600 dark:text-slate-400">
                          {selectedAnn.kind === 'whiteout' ? 'Patch Color' : 'Color'}
                        </label>
                        <input
                          type="color"
                          value={selectedAnn.kind === 'whiteout' ? selectedAnn.fillColor || '#FFFFFF' : selectedAnn.color}
                          onChange={(e) =>
                            selectedAnn.kind === 'whiteout'
                              ? updateSelected({ fillColor: e.target.value })
                              : updateSelected({ color: e.target.value })
                          }
                          className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                        />
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(selectedAnn.kind === 'highlight' ? HIGHLIGHT_SWATCHES : COLOR_SWATCHES).map(
                          (hex) => (
                            <button
                              key={hex}
                              type="button"
                              onClick={() =>
                                selectedAnn.kind === 'whiteout'
                                  ? updateSelected({ fillColor: hex })
                                  : updateSelected({ color: hex })
                              }
                              style={{ backgroundColor: hex }}
                              className={`w-6 h-6 rounded-md border border-slate-300 dark:border-slate-700 cursor-pointer ${
                                (selectedAnn.kind === 'whiteout' ? selectedAnn.fillColor : selectedAnn.color) === hex
                                  ? 'ring-2 ring-blue-600 ring-offset-1'
                                  : ''
                              }`}
                            />
                          )
                        )}
                      </div>
                    </div>
                  )}

                  {/* Fill & Stroke Width for Shapes */}
                  {['rect', 'circle', 'underline', 'strike', 'arrow'].includes(selectedAnn.kind) && (
                    <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div>
                        <div className="flex justify-between text-slate-600 dark:text-slate-400 mb-1">
                          <span>Stroke Width</span>
                          <span className="font-mono tabular-nums">{selectedAnn.strokeWidth ?? 2}px</span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={8}
                          value={selectedAnn.strokeWidth ?? 2}
                          onChange={(e) => updateSelected({ strokeWidth: Number(e.target.value) })}
                          className="w-full accent-blue-700"
                        />
                      </div>

                      {['rect', 'circle'].includes(selectedAnn.kind) && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-600 dark:text-slate-400">Fill</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => updateSelected({ fillColor: 'transparent' })}
                              className={`px-2 py-1 rounded border text-[11px] cursor-pointer ${
                                !selectedAnn.fillColor || selectedAnn.fillColor === 'transparent'
                                  ? 'bg-slate-900 dark:bg-blue-600 text-white border-transparent'
                                  : 'border-slate-300 dark:border-slate-700'
                              }`}
                            >
                              None
                            </button>
                            <input
                              type="color"
                              value={
                                selectedAnn.fillColor && selectedAnn.fillColor !== 'transparent'
                                  ? selectedAnn.fillColor
                                  : '#EFF6FF'
                              }
                              onChange={(e) => updateSelected({ fillColor: e.target.value })}
                              className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Opacity */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex justify-between text-slate-600 dark:text-slate-400 mb-1">
                      <span>Opacity</span>
                      <span className="font-mono tabular-nums">
                        {Math.round((selectedAnn.opacity ?? 1) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={100}
                      value={Math.round((selectedAnn.opacity ?? 1) * 100)}
                      onChange={(e) => updateSelected({ opacity: Number(e.target.value) / 100 })}
                      className="w-full accent-blue-700"
                    />
                  </div>

                  {/* Layering & Quick Actions */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => moveLayer('front')}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Bring Front
                    </button>
                    <button
                      type="button"
                      onClick={() => moveLayer('back')}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Send Back
                    </button>
                    <button
                      type="button"
                      onClick={duplicateSelected}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteAnnotation(selectedAnn.id)}
                      className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-300 cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ) : (
                /* DOCUMENT-WIDE PROPERTIES & TOOL DEFAULTS */
                <div className="space-y-5">
                  {/* Default Style for Next Tool */}
                  <div className="space-y-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                    <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                      Tool Defaults
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      {COLOR_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setStrokeColor(hex)}
                          style={{ backgroundColor: hex }}
                          className={`w-6 h-6 rounded-md border border-slate-300 dark:border-slate-700 cursor-pointer ${
                            strokeColor === hex ? 'ring-2 ring-blue-600 ring-offset-1' : ''
                          }`}
                        />
                      ))}
                      <input
                        type="color"
                        value={strokeColor}
                        onChange={(e) => setStrokeColor(e.target.value)}
                        className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <select
                        value={fontFamily}
                        onChange={(e) => setFontFamily(e.target.value as FontFamilyChoice)}
                        className="col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5"
                      >
                        <option value="helvetica">Helvetica Sans</option>
                        <option value="times">Times Serif</option>
                        <option value="courier">Courier Mono</option>
                      </select>
                      <select
                        value={fontSize}
                        onChange={(e) => setFontSize(Number(e.target.value))}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1.5 font-mono tabular-nums"
                      >
                        {[9, 10, 11, 12, 14, 16, 18, 20, 24, 32, 42].map((s) => (
                          <option key={s} value={s}>
                            {s}pt
                          </option>
                        ))}
                      </select>
                    </div>

                    {activeTool === 'stamp' && (
                      <div className="grid grid-cols-2 gap-1.5">
                        {STAMP_PRESETS.map((st) => (
                          <button
                            key={st.label}
                            type="button"
                            onClick={() => setStampPreset(st)}
                            style={{ color: st.color, borderColor: st.color }}
                            className={`rounded border px-2 py-1 text-[10px] font-bold cursor-pointer ${
                              stampPreset.label === st.label ? 'bg-slate-200 dark:bg-slate-800' : ''
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {activeTool === 'link' && (
                      <input
                        type="url"
                        value={linkUrlDraft}
                        onChange={(e) => setLinkUrlDraft(e.target.value)}
                        placeholder="https://example.com"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                      />
                    )}

                    <div className="flex items-center justify-between">
                      <span className="text-slate-600 dark:text-slate-400">Stroke: {strokeWidth}px</span>
                      <input
                        type="range"
                        min={1}
                        max={8}
                        value={strokeWidth}
                        onChange={(e) => setStrokeWidth(Number(e.target.value))}
                        className="w-32 accent-blue-700"
                      />
                    </div>
                  </div>

                  {/* Watermark (Live Previewed!) */}
                  <div className="space-y-2.5 border-b border-slate-200 dark:border-slate-800 pb-4">
                    <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                      Watermark (Live Preview)
                    </h3>
                    <input
                      type="text"
                      value={overlays.watermarkText}
                      onChange={(e) => setOverlays({ ...overlays, watermarkText: e.target.value })}
                      placeholder="e.g. CONFIDENTIAL"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    />
                    {overlays.watermarkText.trim() && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-slate-500">
                          <span>Opacity {Math.round(overlays.watermarkOpacity * 100)}%</span>
                          <input
                            type="color"
                            value={overlays.watermarkColor}
                            onChange={(e) =>
                              setOverlays({ ...overlays, watermarkColor: e.target.value })
                            }
                            className="w-5 h-5 rounded border cursor-pointer"
                          />
                        </div>
                        <input
                          type="range"
                          min={5}
                          max={70}
                          value={Math.round(overlays.watermarkOpacity * 100)}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              watermarkOpacity: Number(e.target.value) / 100,
                            })
                          }
                          className="w-full accent-blue-700"
                        />
                      </div>
                    )}
                  </div>

                  {/* Headers, Footers & Page Numbers */}
                  <div className="space-y-2.5 border-b border-slate-200 dark:border-slate-800 pb-4">
                    <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                      Headers, Footers &amp; Numbering
                    </h3>
                    <input
                      type="text"
                      value={overlays.headerLeft}
                      onChange={(e) => setOverlays({ ...overlays, headerLeft: e.target.value })}
                      placeholder="Header left text"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={overlays.footerLeft}
                      onChange={(e) => setOverlays({ ...overlays, footerLeft: e.target.value })}
                      placeholder="Footer left text"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    />
                    <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={overlays.addPageNumbers}
                        onChange={(e) =>
                          setOverlays({ ...overlays, addPageNumbers: e.target.checked })
                        }
                        className="accent-blue-700"
                      />
                      Auto-number pages
                    </label>
                    {overlays.addPageNumbers && (
                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={overlays.pageNumberFormat}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              pageNumberFormat: e.target.value as DocumentOverlaysConfig['pageNumberFormat'],
                            })
                          }
                          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                        >
                          <option value="page-x-of-y">Page 1 of N</option>
                          <option value="x-slash-y">1 / N</option>
                          <option value="x">1</option>
                        </select>
                        <select
                          value={overlays.pageNumberPosition}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              pageNumberPosition: e.target.value as DocumentOverlaysConfig['pageNumberPosition'],
                            })
                          }
                          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                        >
                          <option value="bottom-right">Bottom Right</option>
                          <option value="bottom-center">Bottom Center</option>
                          <option value="top-right">Top Right</option>
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Metadata */}
                  <div className="space-y-2">
                    <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                      Document Metadata
                    </h3>
                    <input
                      type="text"
                      value={overlays.metaTitle}
                      onChange={(e) => setOverlays({ ...overlays, metaTitle: e.target.value })}
                      placeholder="Title"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={overlays.metaAuthor}
                      onChange={(e) => setOverlays({ ...overlays, metaAuthor: e.target.value })}
                      placeholder="Author"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={overlays.metaSubject}
                      onChange={(e) => setOverlays({ ...overlays, metaSubject: e.target.value })}
                      placeholder="Subject"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    />
                  </div>
                </div>
              )}
            </aside>
          )}
        </div>
      </div>

      {/* Signature Studio Modal */}
      <SignatureStudioModal
        open={showSigModal}
        savedSignatures={savedSignatures}
        onClose={() => setShowSigModal(false)}
        onSelectSignature={(dataUrl) => {
          setActiveSignature(dataUrl);
          setSavedSignatures((prev) => (prev.includes(dataUrl) ? prev : [dataUrl, ...prev].slice(0, 6)));
          setActiveTool('signature');
        }}
        onDeleteSaved={(idx) => {
          setSavedSignatures((prev) => prev.filter((_, i) => i !== idx));
        }}
      />

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200"
        >
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {report && <ResultDownloadPanel report={report} onReset={() => setReport(null)} />}
    </div>
  );
};
