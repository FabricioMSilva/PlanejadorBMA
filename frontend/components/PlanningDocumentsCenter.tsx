import { useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, ChevronDown, ChevronUp, Download, FileText, Loader2, Search, Send, UsersRound } from "lucide-react";
import SchedulePdfViewer from "@/components/SchedulePdfViewer";
import {
  getPersonSchedulePdf, getSchedulePdf, type PlanChange, type WorkPlan,
} from "@/services/pcm";

const GENERAL_DOCUMENT_ID = "general";

function normalizeSearch(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
}

function describeFailure(failure: unknown) {
  return failure instanceof Error ? failure.message : "Não foi possível carregar o documento.";
}

export default function PlanningDocumentsCenter({
  plan, snapshot, pdfReady, busy, onDownload, onGeneratePdf, onPublishPeople,
}: {
  plan: WorkPlan;
  snapshot: PlanChange;
  pdfReady: boolean;
  busy: boolean;
  onDownload: (executante?: string) => Promise<void>;
  onGeneratePdf: () => void;
  onPublishPeople: (executantes: string[]) => Promise<void>;
}) {
  const [selectedDocumentId, setSelectedDocumentId] = useState(GENERAL_DOCUMENT_ID);
  const [search, setSearch] = useState("");
  const [file, setFile] = useState<Blob | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const [mobileListOpen, setMobileListOpen] = useState(false);
  const [selectedEmailPeople, setSelectedEmailPeople] = useState<string[]>([]);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  useEffect(() => {
    setSelectedDocumentId(GENERAL_DOCUMENT_ID);
    setSearch("");
    setFile(null);
    setLoadError("");
    setSelectedEmailPeople([]);
  }, [plan.id, plan.revisao]);

  const selectedPerson = plan.pessoas.find((person) => person.id === selectedDocumentId);
  const activeDocumentId = selectedDocumentId === GENERAL_DOCUMENT_ID || selectedPerson
    ? selectedDocumentId : GENERAL_DOCUMENT_ID;
  const activePerson = activeDocumentId === GENERAL_DOCUMENT_ID ? undefined : selectedPerson;
  const documentName = activePerson ? `Cronograma · ${activePerson.nome}` : "Cronograma Geral";
  const normalizedSearch = normalizeSearch(search.trim());
  const showGeneral = !normalizedSearch || normalizeSearch("PDF Geral Cronograma Geral Planejamento completo da carteira").includes(normalizedSearch);
  const scheduledPersonIds = new Set(plan.blocos.flatMap((block) => block.executantes));
  const scheduledPeople = plan.pessoas.filter((person) => scheduledPersonIds.has(person.id));
  const filteredPeople = scheduledPeople.filter((person) => !normalizedSearch
    || normalizeSearch(`${person.nome} ${person.funcao_descricao} ${person.funcao} ${person.matricula}`).includes(normalizedSearch));
  const availableDocumentCount = 1 + scheduledPeople.length;
  const allFilteredEmailPeopleSelected = filteredPeople.length > 0
    && filteredPeople.every((person) => selectedEmailPeople.includes(person.id));

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setLoadError("");
    const request = activeDocumentId === GENERAL_DOCUMENT_ID
      ? getSchedulePdf(plan.id, plan.revisao, controller.signal)
      : getPersonSchedulePdf(plan.id, plan.revisao, activeDocumentId, snapshotRef.current, controller.signal);
    void request.then((loadedFile) => {
      if (active) setFile(loadedFile);
    }).catch((failure: unknown) => {
      if (!active || controller.signal.aborted) return;
      setFile(null);
      setLoadError(describeFailure(failure));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [activeDocumentId, plan.id, plan.revisao, retryCount]);

  function selectDocument(documentId: string) {
    setSelectedDocumentId(documentId);
    setMobileListOpen(false);
  }

  function download(executante?: string) {
    void onDownload(executante);
  }

  function retry() {
    setRetryCount((value) => value + 1);
  }

  function toggleEmailPerson(personId: string, checked: boolean) {
    setSelectedEmailPeople((current) => checked
      ? [...new Set([...current, personId])]
      : current.filter((id) => id !== personId));
  }

  function toggleFilteredEmailPeople(checked: boolean) {
    const filteredIds = new Set(filteredPeople.map((person) => person.id));
    setSelectedEmailPeople((current) => checked
      ? [...new Set([...current, ...filteredIds])]
      : current.filter((id) => !filteredIds.has(id)));
  }

  function publishPeople(executantes: string[]) {
    void onPublishPeople(executantes);
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {pdfReady && <div role="status" className="flex shrink-0 items-center gap-2 rounded-lg border border-emerald-300/50 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
        <CheckCircle2 size={16} aria-hidden="true" /> PDF geral da revisão {plan.revisao} baixado, com as atividades programadas.
      </div>}
      <div className="flex shrink-0 items-center justify-between gap-2 md:hidden">
        <button type="button" className="pcm-small-button min-h-10" aria-expanded={mobileListOpen}
          aria-controls="planning-document-list" onClick={() => setMobileListOpen((open) => !open)}>
          {mobileListOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          {mobileListOpen ? "Ocultar documentos" : `Documentos (${availableDocumentCount})`}
        </button>
        {!mobileListOpen && <span className="min-w-0 truncate text-xs font-semibold text-muted-foreground">{documentName}</span>}
      </div>
      <div className={`grid min-h-0 flex-1 grid-cols-1 gap-2 md:grid-cols-[minmax(220px,1fr)_minmax(0,3fr)] md:grid-rows-1 ${mobileListOpen ? "grid-rows-[minmax(160px,0.42fr)_minmax(220px,0.58fr)]" : "grid-rows-[minmax(0,1fr)]"}`}>
        <aside id="planning-document-list" aria-label="Documentos do Planejamento"
          className={`min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-surface-elevated ${mobileListOpen ? "flex" : "hidden"} md:flex`}>
          <header className="shrink-0 border-b border-border px-3 py-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-foreground">Documentos do Planejamento</h2>
                <p className="mt-1 text-xs text-muted-foreground">{availableDocumentCount} documentos disponíveis</p>
              </div>
              <FileText size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
            </div>
            <label className="relative mt-3 block">
              <span className="sr-only">Pesquisar documentos ou colaboradores</span>
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
                placeholder="Pesquisar documentos ou colaboradores"
                className="min-h-10 w-full rounded-md border border-border bg-background py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20" />
            </label>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            <section aria-labelledby="general-documents-title">
              <h3 id="general-documents-title" className="px-2 py-2 text-[11px] font-bold uppercase text-muted-foreground">PDF geral <span className="ml-1 tabular-nums">{showGeneral ? 1 : 0}</span></h3>
              {showGeneral && <div className={`flex items-center gap-1 rounded-md border px-1.5 py-1 ${activeDocumentId === GENERAL_DOCUMENT_ID ? "border-primary/40 bg-primary/10" : "border-transparent hover:bg-muted/70"}`}>
                <button type="button" aria-pressed={activeDocumentId === GENERAL_DOCUMENT_ID} onClick={() => selectDocument(GENERAL_DOCUMENT_ID)}
                  className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded px-1.5 py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                  <FileText size={18} className="shrink-0 text-rose-600" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-foreground">Cronograma Geral</span>
                    <span className="block truncate text-[11px] text-muted-foreground">Planejamento completo da carteira</span>
                  </span>
                  {activeDocumentId === GENERAL_DOCUMENT_ID && loading && <Loader2 size={15} className="shrink-0 animate-spin text-primary" aria-label="Carregando" />}
                </button>
                <button type="button" aria-label="Baixar PDF geral" title="Baixar PDF geral" disabled={busy}
                  onClick={(event) => { event.stopPropagation(); download(); }}
                  className="grid size-9 shrink-0 place-items-center rounded text-primary hover:bg-primary/10 disabled:opacity-40">
                  <Download size={16} aria-hidden="true" />
                </button>
              </div>}
            </section>
            <section aria-labelledby="individual-documents-title" className="mt-3 border-t border-border pt-1">
              <h3 id="individual-documents-title" className="flex items-center justify-between gap-2 px-2 py-2 text-[11px] font-bold uppercase text-muted-foreground">
                <span>PDFs individuais</span><span className="tabular-nums">{scheduledPeople.length}</span>
              </h3>
              {!!scheduledPeople.length && <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-2">
                <div className="inline-flex min-h-8 items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
                  <button type="button" role="checkbox" aria-checked={allFilteredEmailPeopleSelected}
                    aria-label="Selecionar todos os PDFs filtrados para envio por e-mail" title="Selecionar PDFs filtrados"
                    disabled={busy || !filteredPeople.length} onClick={() => toggleFilteredEmailPeople(!allFilteredEmailPeopleSelected)}
                    className={`grid size-5 place-items-center rounded border disabled:opacity-40 ${allFilteredEmailPeopleSelected ? "border-primary bg-primary text-white" : "border-border bg-background text-primary"}`}>
                    {allFilteredEmailPeopleSelected && <Check size={13} aria-hidden="true" />}
                  </button>
                  <span>Selecionar filtrados</span>
                </div>
                {selectedEmailPeople.length > 0 && <button type="button" className="pcm-small-button min-h-8 gap-1 px-2 text-[10px]"
                  disabled={busy} onClick={() => publishPeople(selectedEmailPeople)}>
                  <Send size={13} /> Enviar selecionados ({selectedEmailPeople.length})
                </button>}
              </div>}
              {!scheduledPeople.length && <p className="px-2 py-3 text-xs text-muted-foreground">Nenhum PDF individual disponível: não há executantes com atividades programadas.</p>}
              {!!scheduledPeople.length && !filteredPeople.length && <p className="px-2 py-3 text-xs text-muted-foreground">Nenhum documento corresponde à busca.</p>}
              <ul className="space-y-1">
                {filteredPeople.map((person) => {
                  const selected = activeDocumentId === person.id;
                  const selectedForEmail = selectedEmailPeople.includes(person.id);
                  const role = person.funcao_descricao || person.funcao;
                  const details = [role, person.matricula].filter(Boolean).join(" · ");
                  return <li key={person.id} className={`flex items-center gap-1 rounded-md border px-1.5 py-1 ${selected ? "border-primary/40 bg-primary/10" : "border-transparent hover:bg-muted/70"}`}>
                    <button type="button" role="checkbox" aria-checked={selectedForEmail}
                      aria-label={`Selecionar ${person.nome} para envio por e-mail`} title={`Selecionar ${person.nome} para envio por e-mail`}
                      disabled={busy} onClick={(event) => { event.stopPropagation(); toggleEmailPerson(person.id, !selectedForEmail); }}
                      className={`grid size-5 shrink-0 place-items-center rounded border disabled:opacity-40 ${selectedForEmail ? "border-primary bg-primary text-white" : "border-border bg-background text-primary"}`}>
                      {selectedForEmail && <Check size={13} aria-hidden="true" />}
                    </button>
                    <button type="button" aria-pressed={selected} onClick={() => selectDocument(person.id)}
                      className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded px-1.5 py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                      <UsersRound size={17} className="shrink-0 text-primary" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-foreground">{person.nome}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">{details || "Cronograma individual"}</span>
                      </span>
                      {selected && loading && <Loader2 size={15} className="shrink-0 animate-spin text-primary" aria-label="Carregando" />}
                    </button>
                    <button type="button" aria-label={`Baixar PDF de ${person.nome}`} title={`Baixar PDF de ${person.nome}`} disabled={busy}
                      onClick={(event) => { event.stopPropagation(); download(person.id); }}
                      className="grid size-9 shrink-0 place-items-center rounded text-primary hover:bg-primary/10 disabled:opacity-40">
                      <Download size={16} aria-hidden="true" />
                    </button>
                    <button type="button" aria-label={`Enviar PDF de ${person.nome} por e-mail`} title={`Publicar o PDF de ${person.nome} para envio por e-mail`}
                      disabled={busy} onClick={(event) => { event.stopPropagation(); publishPeople([person.id]); }}
                      className="grid size-9 shrink-0 place-items-center rounded text-primary hover:bg-primary/10 disabled:opacity-40">
                      <Send size={16} aria-hidden="true" />
                    </button>
                  </li>;
                })}
              </ul>
            </section>
          </div>
        </aside>
        <section aria-label={`Visualizador de ${documentName}`} className="min-h-0 overflow-hidden rounded-lg border border-border bg-surface-elevated">
          <SchedulePdfViewer file={file} documentName={documentName} loading={loading} error={loadError}
            downloading={busy} onRetry={retry} onDownload={() => onDownload(activePerson?.id)}
            onGeneratePdf={activeDocumentId === GENERAL_DOCUMENT_ID && loadError ? onGeneratePdf : undefined} />
        </section>
      </div>
    </div>
  );
}