import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft, ChevronRight, Download, Loader2, Maximize2, Minimize2, Minus, MoveHorizontal,
  Plus, Printer, RotateCcw,
} from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

type SchedulePdfViewerProps = {
  file: Blob | null;
  documentName: string;
  loading?: boolean;
  error?: string;
  downloading?: boolean;
  onRetry?: () => void;
  onDownload?: () => void | Promise<void>;
  onGeneratePdf?: () => void;
};

type FitMode = "width" | "page" | "manual";

export default function SchedulePdfViewer({
  file, documentName, loading = false, error = "", downloading = false, onRetry, onDownload, onGeneratePdf,
}: SchedulePdfViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const [pdfDocument, setPdfDocument] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [renderError, setRenderError] = useState("");
  const [rendering, setRendering] = useState(false);
  const [fitMode, setFitMode] = useState<FitMode>("width");
  const [manualScale, setManualScale] = useState<number | null>(null);
  const [renderedScale, setRenderedScale] = useState(1);
  const [retryCount, setRetryCount] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<typeof import("pdfjs-dist").getDocument> | undefined;

    async function loadPdf() {
      setPdfError("");
      setRenderError("");
      setRendering(false);
      setPdfLoading(Boolean(file));
      if (!file) {
        setPdfDocument(null);
        setPageCount(0);
        setPageNumber(1);
        return;
      }
      let documentLoaded = false;
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
        const loaded = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy();
          return;
        }
        setPdfDocument(loaded);
        setPageCount(loaded.numPages);
        setPageNumber(1);
        setFitMode("width");
        setManualScale(null);
        documentLoaded = true;
      } catch (failure) {
        if (!cancelled) {
          setPdfError(failure instanceof Error ? failure.message : "Não foi possível carregar o PDF.");
          setPdfLoading(false);
        }
      } finally {
        if (!cancelled && !documentLoaded) setPdfLoading(false);
      }
    }

    void loadPdf();
    return () => {
      cancelled = true;
      void loadingTask?.destroy();
    };
  }, [file, retryCount]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const updateSize = () => setContainerSize({ width: container.clientWidth, height: container.clientHeight });
    updateSize();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateSize);
      return () => window.removeEventListener("resize", updateSize);
    }
    const observer = new ResizeObserver(updateSize);
    observer.observe(container);
    window.addEventListener("resize", updateSize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateSize);
    };
  }, []);

  useEffect(() => {
    if (!pdfDocument || !containerSize.width || !containerSize.height || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: RenderTask | undefined;

    async function renderPage() {
      setRendering(true);
      setRenderError("");
      try {
        const page = await pdfDocument!.getPage(pageNumber);
        if (cancelled || !canvasRef.current) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const widthScale = Math.min(4, Math.max(0.25, (containerSize.width - 32) / baseViewport.width));
        const pageScale = Math.min(widthScale, Math.max(0.25, (containerSize.height - 32) / baseViewport.height));
        const scale = fitMode === "width" ? widthScale : fitMode === "page" ? pageScale : manualScale ?? widthScale;
        const viewport = page.getViewport({ scale });
        const stagingCanvas = document.createElement("canvas");
        const context = stagingCanvas.getContext("2d");
        if (!context) throw new Error("Não foi possível desenhar a página do PDF.");
        const outputScale = window.devicePixelRatio || 1;
        stagingCanvas.width = Math.ceil(viewport.width * outputScale);
        stagingCanvas.height = Math.ceil(viewport.height * outputScale);
        const renderParameters = {
          canvas: stagingCanvas,
          canvasContext: context,
          viewport,
          transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
        };
        renderTask = page.render(renderParameters);
        await renderTask.promise;
        if (!cancelled) {
          const visibleCanvas = canvasRef.current;
          const visibleContext = visibleCanvas?.getContext("2d");
          if (!visibleCanvas || !visibleContext) throw new Error("Não foi possível exibir a página do PDF.");
          visibleCanvas.width = stagingCanvas.width;
          visibleCanvas.height = stagingCanvas.height;
          visibleCanvas.style.width = `${Math.floor(viewport.width)}px`;
          visibleCanvas.style.height = `${Math.floor(viewport.height)}px`;
          visibleContext.drawImage(stagingCanvas, 0, 0);
          setRenderedScale(scale);
          setRendering(false);
          setPdfLoading(false);
        }
      } catch (failure) {
        if (!cancelled) {
          if (!(failure instanceof Error && failure.name === "RenderingCancelledException"))
            setRenderError(failure instanceof Error ? failure.message : "Não foi possível renderizar a página do PDF.");
          setRendering(false);
          setPdfLoading(false);
        }
      }
    }

    void renderPage();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [containerSize.height, containerSize.width, fitMode, manualScale, pageNumber, pdfDocument]);

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(document.fullscreenElement === viewerRef.current);
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);

  const currentError = error || pdfError || renderError;
  const isLoading = loading || pdfLoading;
  const canNavigate = Boolean(pdfDocument && !isLoading && !currentError);

  function changeZoom(direction: 1 | -1) {
    const nextScale = (manualScale ?? renderedScale) * (direction === 1 ? 1.2 : 1 / 1.2);
    setFitMode("manual");
    setManualScale(Math.min(4, Math.max(0.25, nextScale)));
  }

  function retry() {
    setActionError("");
    if (onRetry) onRetry();
    else setRetryCount((value) => value + 1);
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement === viewerRef.current) await document.exitFullscreen();
      else await viewerRef.current?.requestFullscreen();
    } catch {
      setActionError("Não foi possível abrir o visualizador em tela cheia.");
    }
  }

  function printPdf() {
    if (!file) return;
    setActionError("");
    const objectUrl = URL.createObjectURL(file);
    const printWindow = window.open(objectUrl, "_blank");
    if (!printWindow) {
      URL.revokeObjectURL(objectUrl);
      setActionError("O navegador bloqueou a janela de impressão. Permita pop-ups e tente novamente.");
      return;
    }
    const revokeTimer = window.setTimeout(() => URL.revokeObjectURL(objectUrl), 120_000);
    printWindow.onafterprint = () => {
      window.clearTimeout(revokeTimer);
      URL.revokeObjectURL(objectUrl);
    };
    printWindow.onload = () => {
      printWindow.focus();
      printWindow.print();
    };
  }

  return (
    <div ref={viewerRef} className={`flex h-full min-h-0 flex-col overflow-hidden rounded-lg bg-surface text-foreground ${isFullscreen ? "rounded-none" : ""}`}>
      <div className="shrink-0 border-b border-border bg-surface-elevated px-2 py-2 sm:px-3">
        <div className="pdf-viewer-title mb-1 truncate px-1 text-xs font-semibold text-foreground" title={documentName}>{documentName}</div>
        <div role="toolbar" aria-label="Controles do PDF" className="pdf-viewer-toolbar flex flex-wrap items-center justify-center gap-1.5">
          <div className="flex items-center gap-1 border-r border-border pr-1.5">
            <button type="button" aria-label="Página anterior" title="Página anterior" disabled={pageNumber <= 1 || !canNavigate}
              className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40" onClick={() => setPageNumber((value) => Math.max(1, value - 1))}>
              <ChevronLeft size={17} />
            </button>
            <label className="flex items-center gap-1 text-xs text-muted-foreground">
              <input aria-label="Página atual" type="number" min={1} max={Math.max(1, pageCount)} value={pageNumber}
                disabled={!canNavigate} onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isInteger(value) && value >= 1 && value <= pageCount) setPageNumber(value);
                }} className="w-12 rounded border border-input bg-background px-1 py-1 text-center text-xs text-foreground disabled:opacity-50" />
              <span aria-live="polite">de {pageCount || "--"}</span>
            </label>
            <button type="button" aria-label="Próxima página" title="Próxima página" disabled={pageNumber >= pageCount || !canNavigate}
              className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40" onClick={() => setPageNumber((value) => Math.min(pageCount, value + 1))}>
              <ChevronRight size={17} />
            </button>
          </div>
          <div className="flex items-center gap-1 border-r border-border pr-1.5">
            <button type="button" title="Ajustar à largura" aria-label="Ajustar à largura" aria-pressed={fitMode === "width"} disabled={!canNavigate}
              className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary disabled:opacity-40"
              onClick={() => { setFitMode("width"); setManualScale(null); }}>
              <MoveHorizontal size={15} /><span>Largura</span>
            </button>
            <button type="button" title="Ajustar à página" aria-label="Ajustar à página" aria-pressed={fitMode === "page"} disabled={!canNavigate}
              className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary disabled:opacity-40"
              onClick={() => { setFitMode("page"); setManualScale(null); }}>
              <Maximize2 size={15} /><span>Página</span>
            </button>
          </div>
          <div className="flex items-center gap-1 border-r border-border pr-1.5">
            <button type="button" aria-label="Diminuir zoom" title="Diminuir zoom" disabled={!canNavigate || renderedScale <= 0.25}
              className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40" onClick={() => changeZoom(-1)}><Minus size={16} /></button>
            <span className="min-w-12 text-center text-xs tabular-nums text-muted-foreground">{Math.round(renderedScale * 100)}%</span>
            <button type="button" aria-label="Aumentar zoom" title="Aumentar zoom" disabled={!canNavigate || renderedScale >= 4}
              className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40" onClick={() => changeZoom(1)}><Plus size={16} /></button>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Baixar PDF" title="Baixar PDF" disabled={!file || isLoading || Boolean(currentError) || downloading || !onDownload}
              className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40" onClick={() => void onDownload?.()}><Download size={16} /></button>
            <button type="button" aria-label="Imprimir PDF" title="Imprimir PDF" disabled={!file || isLoading || Boolean(currentError)}
              className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40" onClick={printPdf}><Printer size={16} /></button>
            <button type="button" aria-label={isFullscreen ? "Sair da tela cheia" : "Tela cheia"} title={isFullscreen ? "Sair da tela cheia" : "Tela cheia"}
              className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => void toggleFullscreen()}>
              {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          </div>
        </div>
      </div>
      {actionError && <p role="alert" className="shrink-0 bg-rose-950/70 px-3 py-1.5 text-xs text-rose-100">{actionError}</p>}
      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-auto bg-surface-sunken p-3 sm:p-5">
        {(loading || pdfLoading) && <div role="status" className={`pdf-viewer-loading z-10 flex items-center justify-center gap-2 text-sm text-foreground ${file && pdfDocument ? "absolute inset-0 bg-surface-sunken/75" : "h-full min-h-40"}`}><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Carregando documento...</div>}
        {currentError && !isLoading && <div role="alert" className="mx-auto mt-6 max-w-xl rounded-lg border border-rose-300/30 bg-rose-950/50 p-4 text-sm text-rose-100">
          <p>Não foi possível exibir este PDF: {currentError}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="inline-flex min-h-9 items-center gap-2 rounded border border-danger/30 px-3 hover:bg-danger/10" onClick={retry}>
              <RotateCcw size={14} /> Tentar novamente
            </button>
            {onGeneratePdf && <button type="button" className="inline-flex min-h-9 items-center gap-2 rounded bg-primary px-3 font-semibold text-primary-foreground hover:bg-primary/90" onClick={onGeneratePdf}>
              <Download size={14} /> Gerar PDF geral
            </button>}
          </div>
        </div>}
        {!file && !isLoading && !currentError && <div className="pdf-viewer-empty flex h-full min-h-40 items-center justify-center text-sm text-muted-foreground">Selecione um documento para visualizar.</div>}
        {file && pdfDocument && !currentError && <div className="mx-auto w-fit shadow-xl" style={{ backgroundColor: "rgb(var(--michelin-white))" }}>
          <canvas ref={canvasRef} className="block" aria-label={`${documentName}, página ${pageNumber} de ${pageCount}`} />
          {rendering && <span role="status" className="sr-only">Renderizando página...</span>}
        </div>}
        {!file && error && <div className="sr-only">{documentName}</div>}
      </div>
    </div>
  );
}
