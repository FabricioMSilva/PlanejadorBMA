import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, Clock3, Link2, Search, Users, X } from "lucide-react";
import type { ConferenciaNf } from "@/services/api";
import { chaveExecutante, uniquePendingSharePointEmployees, type Profissional } from "@/utils/laborPlanning";
import { normalize } from "@/utils/orderFilters";

type PendingRow = ConferenciaNf["pendentes"][number];
type LinkedRow = ConferenciaNf["vinculados"][number];
type ConferenceRow = { kind: "pending"; row: PendingRow } | { kind: "linked"; row: LinkedRow };
type Props = {
  conference: ConferenciaNf | null;
  loading: boolean;
  disabled: boolean;
  onConfirm: (row: PendingRow, person: Profissional) => void;
  onReplace: (row: LinkedRow, person: Profissional) => void;
};

const similarity = (left: string, right: string) => {
  const ignored = new Set(["de", "da", "do", "dos", "das", "e"]);
  const leftTokens = new Set(normalize(left).split(" ").filter((token) => token && !ignored.has(token)));
  const rightTokens = new Set(normalize(right).split(" ").filter((token) => token && !ignored.has(token)));
  if (!leftTokens.size || !rightTokens.size) return 0;
  const intersection = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  return Math.round((2 * intersection / (leftTokens.size + rightTokens.size)) * 100);
};

const searchable = (person: Profissional) => normalize([
  person.nome, person.matricula, person.setor, person.local_trabalho,
].join(" "));
const matchQuery = (text: string, query: string) => {
  const tokens = normalize(query).split(" ").filter(Boolean);
  const value = normalize(text);
  return tokens.every((token) => value.includes(token));
};

export default function NfAssetConference({ conference, loading, disabled, onConfirm, onReplace }: Props) {
  const [tab, setTab] = useState<"pending" | "linked" | "all">("pending");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [choices, setChoices] = useState<Record<number, string>>({});
  const [candidateQueries, setCandidateQueries] = useState<Record<number, string>>({});
  const [openRowId, setOpenRowId] = useState<number | null>(null);
  const [editingLinkedId, setEditingLinkedId] = useState<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const candidatePickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openRowId === null) return;
    function closeOnOutsidePointer(event: PointerEvent) {
      if (event.target instanceof Node && !candidatePickerRef.current?.contains(event.target)) setOpenRowId(null);
    }
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [openRowId]);

  const pending = conference ? uniquePendingSharePointEmployees(conference.pendentes, conference.vinculados) : [];
  const candidates = conference?.candidatos ?? [];
  const linked = conference?.vinculados ?? [];
  const normalizedQuery = normalize(query);
  const pendingRows: ConferenceRow[] = pending.filter((row) => !normalizedQuery
    || matchQuery(`${row.nome} ${row.motivo}`, normalizedQuery))
    .map((row) => ({ kind: "pending", row }));
  const linkedRows: ConferenceRow[] = linked.filter((row) => !normalizedQuery || (() => {
    const person = candidates.find((candidate) => candidate.orgid === row.orgid && candidate.matricula === row.matricula_bma);
    return matchQuery(`${row.nome} ${person ? searchable(person) : `${row.orgid} ${row.matricula_bma}`}`, normalizedQuery);
  })()).map((row) => ({ kind: "linked", row }));
  const rows = tab === "pending" ? pendingRows : tab === "linked" ? linkedRows : [...pendingRows, ...linkedRows];
  const pageCount = Math.max(1, Math.ceil(rows.length / 10));
  const visibleRows = rows.slice((page - 1) * 10, page * 10);

  function rankedCandidates(row: Pick<PendingRow, "id" | "nome">) {
    const localQuery = candidateQueries[row.id] ?? "";
    return candidates.map((person) => ({ person, score: similarity(row.nome, person.nome) }))
      .filter(({ person }) => (!normalizedQuery || matchQuery(searchable(person), normalizedQuery))
        && (!localQuery || matchQuery(searchable(person), localQuery)))
      .sort((left, right) => right.score - left.score || left.person.nome.localeCompare(right.person.nome, "pt-BR"))
      .slice(0, 30);
  }

  function choose(rowId: number, person: Profissional) {
    setChoices((current) => ({ ...current, [rowId]: chaveExecutante(person) }));
    setCandidateQueries((current) => ({ ...current, [rowId]: person.nome }));
    setOpenRowId(null);
  }

  return <section className="overflow-hidden rounded-lg border border-border bg-card" aria-label="Conferência de ativos NF">
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-surface-sunken px-4 py-3">
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground"><Users size={16} className="text-primary" />Conferência de ativos NF</h3>
        <p className="mt-1 text-xs text-muted-foreground">Pessoas pendentes não entram no efetivo até a confirmação explícita do vínculo com o BMA.</p>
      </div>
      {conference?.sincronizado_em && <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Clock3 size={13} />
        {new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(conference.sincronizado_em))}
      </span>}
    </header>

    <div className="grid grid-cols-2 gap-px border-b border-border bg-border sm:grid-cols-4">
      <article className="bg-card px-4 py-3"><strong className="block text-xl font-semibold text-foreground">{pending.length}</strong><span className="text-xs text-muted-foreground">Nomes pendentes</span></article>
      <article className="bg-card px-4 py-3"><strong className="block text-xl font-semibold text-success">{linked.length}</strong><span className="text-xs text-muted-foreground">Vínculos confirmados</span></article>
      <article className="bg-card px-4 py-3"><strong className="block text-xl font-semibold text-primary">{candidates.length}</strong><span className="text-xs text-muted-foreground">Candidatos ativos BMA</span></article>
      <article className="bg-card px-4 py-3"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${conference?.verificada ? "bg-success/10 text-success" : "bg-warning/10 text-warning"}`}>
        {conference?.verificada ? <CheckCircle2 size={13} /> : <Clock3 size={13} />}{conference?.verificada ? "Conferência atualizada" : "Atualização necessária"}
      </span><span className="mt-1 block text-xs text-muted-foreground">Estado da lista SharePoint</span></article>
    </div>

    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
      <div role="tablist" aria-label="Filtrar ativos" className="flex flex-wrap gap-1">
        {([ ["pending", `Pendentes (${pending.length})`], ["linked", `Vinculados (${linked.length})`], ["all", "Todos"] ] as const).map(([value, label]) =>
          <button key={value} type="button" role="tab" aria-selected={tab === value}
            onClick={() => { setTab(value); setPage(1); }}
            className={`min-h-9 rounded-md px-3 text-xs font-medium transition-colors ${tab === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
            {label}
          </button>)}
      </div>
      <label className="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded-md border border-input bg-surface px-3 text-muted-foreground focus-within:ring-2 focus-within:ring-ring sm:max-w-sm">
        <Search size={15} aria-hidden="true" /><span className="sr-only">Buscar nomes, matrícula, setor ou local nos ativos e candidatos</span>
        <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }}
          placeholder="Buscar pessoa, matrícula, setor ou local..." className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" />
        {query && <button type="button" aria-label="Limpar busca" onClick={() => { setQuery(""); setPage(1); }} className="grid size-7 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"><X size={14} /></button>}
      </label>
    </div>

    {!conference && <div role={loading ? "status" : "alert"} className="px-4 py-8 text-center text-sm text-muted-foreground">{loading ? "Carregando conferência do SharePoint..." : "A conferência ainda não foi carregada. Atualize a mão de obra para tentar novamente."}</div>}
    {conference && !conference.verificada && <p role="status" className="border-b border-warning/20 bg-warning/5 px-4 py-3 text-xs text-warning">Atualize a mão de obra para consultar a lista SharePoint antes de confirmar vínculos.</p>}
    {conference && <>
      <div className="max-h-[52vh] overflow-auto">
        <div className="hidden grid-cols-[minmax(190px,1fr)_minmax(300px,1.5fr)_minmax(150px,.65fr)_auto] gap-3 border-b border-border bg-surface-sunken px-4 py-2 text-[10px] font-semibold uppercase text-muted-foreground lg:grid">
          <span>Pessoa na lista</span><span>Correspondência BMA</span><span>Estado</span><span className="text-right">Ação</span>
        </div>
        <div className="divide-y divide-border">
          {visibleRows.map((entry) => {
            if (entry.kind === "linked") {
              const person = candidates.find((candidate) => candidate.orgid === entry.row.orgid && candidate.matricula === entry.row.matricula_bma);
              const row = entry.row;
              const choice = choices[row.id] ?? "";
              const replacement = candidates.find((candidate) => chaveExecutante(candidate) === choice);
              const replacementQuery = candidateQueries[row.id] ?? "";
              const options = rankedCandidates(row);
              const listId = `nf-replacement-${row.id}`;
              const editing = editingLinkedId === row.id;
              return <article key={`linked-${entry.row.id}`} className="grid gap-3 px-4 py-3 lg:grid-cols-[minmax(190px,1fr)_minmax(300px,1.5fr)_minmax(150px,.65fr)_auto] lg:items-center">
                <div><span className="text-[10px] font-medium uppercase text-muted-foreground lg:hidden">Pessoa na lista</span><strong className="block text-sm text-foreground">{entry.row.nome}</strong><span className="text-xs text-muted-foreground">SharePoint #{entry.row.id}</span></div>
                <div ref={openRowId === row.id ? candidatePickerRef : undefined} className="relative min-w-0">
                  {!editing && <><span className="text-[10px] font-medium uppercase text-muted-foreground lg:hidden">Vinculado ao BMA</span><strong className="block text-sm text-foreground">{person?.nome ?? row.nome}</strong><span className="text-xs text-muted-foreground">Matrícula {row.matricula_bma} · {person?.setor ?? row.orgid}{person?.local_trabalho ? ` · ${person.local_trabalho}` : ""}</span></>}
                  {editing && <>
                    <span className="mb-1 block text-[10px] font-medium uppercase text-muted-foreground">Escolha o funcionário BMA correto</span>
                    <div className="flex min-w-0 items-center gap-2 rounded-md border border-input bg-surface px-3 focus-within:ring-2 focus-within:ring-ring">
                      <Search size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                      <input type="search" role="combobox" aria-label={`Buscar novo funcionário BMA para ${row.nome}`} aria-autocomplete="list"
                        aria-expanded={openRowId === row.id} aria-controls={listId}
                        aria-activedescendant={openRowId === row.id && options[activeIndex] ? `${listId}-option-${activeIndex}` : undefined}
                        value={replacementQuery} disabled={disabled || !conference.verificada}
                        placeholder="Buscar nome ou matrícula..."
                        onFocus={() => setOpenRowId(row.id)}
                        onChange={(event) => { setCandidateQueries((current) => ({ ...current, [row.id]: event.target.value })); setChoices((current) => ({ ...current, [row.id]: "" })); setActiveIndex(0); setOpenRowId(row.id); }}
                        onKeyDown={(event) => {
                          if (event.key === "ArrowDown") { event.preventDefault(); setOpenRowId(row.id); setActiveIndex((index) => Math.min(index + 1, options.length - 1)); }
                          else if (event.key === "ArrowUp") { event.preventDefault(); setActiveIndex((index) => Math.max(index - 1, 0)); }
                          else if (event.key === "Enter" && openRowId === row.id && options[activeIndex]) { event.preventDefault(); choose(row.id, options[activeIndex].person); }
                          else if (event.key === "Escape") setOpenRowId(null);
                        }}
                        className="h-10 min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" />
                      {replacementQuery && <button type="button" aria-label="Limpar funcionário" onClick={() => { setCandidateQueries((current) => ({ ...current, [row.id]: "" })); setChoices((current) => ({ ...current, [row.id]: "" })); setActiveIndex(0); }} className="grid size-7 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted"><X size={14} /></button>}
                    </div>
                    {openRowId === row.id && !disabled && conference.verificada && <ul id={listId} role="listbox" className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-border bg-card p-1 shadow-x2">
                      {options.length ? options.map(({ person: candidate, score }, index) => <li key={chaveExecutante(candidate)} id={`${listId}-option-${index}`} role="option" aria-selected={replacement ? chaveExecutante(candidate) === chaveExecutante(replacement) : false}>
                        <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => choose(row.id, candidate)}
                          className={`flex w-full items-start justify-between gap-3 rounded px-2.5 py-2 text-left hover:bg-muted ${index === activeIndex ? "bg-muted" : ""}`}>
                          <span className="min-w-0"><strong className="block break-words text-xs text-foreground">{candidate.nome}</strong><span className="block text-[10px] text-muted-foreground">Matrícula {candidate.matricula} · {candidate.setor} · {candidate.local_trabalho}</span></span>
                          <span className="shrink-0 rounded px-1.5 py-1 text-[10px] font-semibold text-muted-foreground">{score}% nome</span>
                        </button>
                      </li>) : <li className="px-3 py-4 text-center text-xs text-muted-foreground">Nenhum candidato corresponde à busca.</li>}
                    </ul>}
                    {replacement && <span className="mt-1 block text-xs text-primary">Novo vínculo: {replacement.nome} · Matrícula {replacement.matricula}</span>}
                  </>}
                </div>
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-1 text-xs font-medium text-success"><CheckCircle2 size={13} />Vinculado</span>
                <button type="button" className="pcm-small-button min-h-9 lg:justify-self-end" disabled={disabled || (editing && !replacement)}
                  onClick={() => {
                    if (!editing) {
                      setEditingLinkedId(row.id);
                      setCandidateQueries((current) => ({ ...current, [row.id]: "" }));
                      setChoices((current) => ({ ...current, [row.id]: "" }));
                      setOpenRowId(row.id);
                      setActiveIndex(0);
                    } else if (replacement) {
                      setEditingLinkedId(null);
                      setOpenRowId(null);
                      onReplace(row, replacement);
                    }
                  }}>{editing ? "Confirmar troca" : "Trocar vínculo"}</button>
              </article>;
            }
            const row = entry.row;
            const choice = choices[row.id] ?? "";
            const selected = candidates.find((person) => chaveExecutante(person) === choice);
            const candidateQuery = candidateQueries[row.id] ?? selected?.nome ?? "";
            const options = rankedCandidates(row);
            const listId = `nf-candidates-${row.id}`;
            return <article key={`pending-${row.id}`} className="grid gap-3 px-4 py-3 lg:grid-cols-[minmax(190px,1fr)_minmax(300px,1.5fr)_minmax(150px,.65fr)_auto] lg:items-start">
              <div className="min-w-0"><span className="text-[10px] font-medium uppercase text-muted-foreground lg:hidden">Pessoa na lista</span><strong className="block break-words text-sm text-foreground">{row.nome}</strong><span className="text-xs text-warning">{row.motivo || "Sem vínculo, não incluído"}</span></div>
              <div ref={openRowId === row.id ? candidatePickerRef : undefined} className="relative min-w-0">
                <span className="mb-1 block text-[10px] font-medium uppercase text-muted-foreground lg:hidden">Selecionar candidato BMA</span>
                <div className="flex min-w-0 items-center gap-2 rounded-md border border-input bg-surface px-3 focus-within:ring-2 focus-within:ring-ring">
                  <Search size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                  <input type="search" role="combobox" aria-label={`Buscar candidato BMA para ${row.nome}`} aria-autocomplete="list"
                    aria-expanded={openRowId === row.id} aria-controls={listId}
                    aria-activedescendant={openRowId === row.id && options[activeIndex] ? `${listId}-option-${activeIndex}` : undefined}
                    value={candidateQuery} disabled={disabled || !conference.verificada}
                    placeholder="Buscar nome, matrícula, setor ou local..."
                    onFocus={() => setOpenRowId(row.id)}
                    onChange={(event) => { setCandidateQueries((current) => ({ ...current, [row.id]: event.target.value })); setChoices((current) => ({ ...current, [row.id]: "" })); setActiveIndex(0); setOpenRowId(row.id); }}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowDown") { event.preventDefault(); setOpenRowId(row.id); setActiveIndex((index) => Math.min(index + 1, options.length - 1)); }
                      else if (event.key === "ArrowUp") { event.preventDefault(); setActiveIndex((index) => Math.max(index - 1, 0)); }
                      else if (event.key === "Enter" && openRowId === row.id && options[activeIndex]) { event.preventDefault(); choose(row.id, options[activeIndex].person); }
                      else if (event.key === "Escape") setOpenRowId(null);
                    }}
                    className="h-10 min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" />
                  {candidateQuery && <button type="button" aria-label="Limpar candidato" onClick={() => { setCandidateQueries((current) => ({ ...current, [row.id]: "" })); setChoices((current) => ({ ...current, [row.id]: "" })); setActiveIndex(0); }} className="grid size-7 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted"><X size={14} /></button>}
                </div>
                {openRowId === row.id && !disabled && conference.verificada && <ul id={listId} role="listbox" className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-border bg-card p-1 shadow-x2">
                  {options.length ? options.map(({ person, score }, index) => <li key={chaveExecutante(person)} id={`${listId}-option-${index}`} role="option" aria-selected={selected ? chaveExecutante(person) === chaveExecutante(selected) : false}>
                    <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => choose(row.id, person)}
                      className={`flex w-full items-start justify-between gap-3 rounded px-2.5 py-2 text-left hover:bg-muted ${index === activeIndex ? "bg-muted" : ""}`}>
                      <span className="min-w-0"><strong className="block break-words text-xs text-foreground">{person.nome}</strong><span className="block text-[10px] text-muted-foreground">Matrícula {person.matricula} · {person.setor} · {person.local_trabalho}</span></span>
                      <span title="Similaridade de nome, apenas indicativa" className={`shrink-0 rounded px-1.5 py-1 text-[10px] font-semibold ${score >= 70 ? "bg-success/10 text-success" : score >= 35 ? "bg-warning/10 text-warning" : "bg-muted text-muted-foreground"}`}>{score}% nome</span>
                    </button>
                  </li>) : <li className="px-3 py-4 text-center text-xs text-muted-foreground">Nenhum candidato corresponde à busca.</li>}
                  {options.length === 30 && <li className="px-3 py-2 text-[10px] text-muted-foreground">Refine a busca para ver outros candidatos.</li>}
                </ul>}
                {selected && <div className="mt-2 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs">
                  <span className="font-medium text-foreground">Selecionado: {selected.nome}</span>
                  <span className="block text-muted-foreground">Matrícula {selected.matricula} · {selected.setor} · {selected.local_trabalho}</span>
                  <span className="mt-1 block text-[10px] text-muted-foreground">A similaridade é apenas uma sugestão visual. Confirme se a identidade corresponde antes de vincular.</span>
                </div>}
              </div>
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning"><Clock3 size={13} />Pendente</span>
              <button type="button" className="pcm-primary-button min-h-9 lg:justify-self-end" disabled={disabled || !conference.verificada || !selected}
                onClick={() => { if (selected) { setPage(1); onConfirm(row, selected); } }}><Link2 size={14} />Vincular</button>
            </article>;
          })}
          {!visibleRows.length && <p className="px-4 py-10 text-center text-sm text-muted-foreground">Nenhuma pessoa corresponde à busca nesta aba.</p>}
        </div>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-sunken px-4 py-2.5 text-xs text-muted-foreground">
        <span>{rows.length ? `${(page - 1) * 10 + 1}–${Math.min(page * 10, rows.length)} de ${rows.length} pessoas` : "0 pessoas"}</span>
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Página anterior" className="pcm-small-button min-h-8 px-2" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft size={15} /></button>
          <span aria-live="polite">Página {page} de {pageCount}</span>
          <button type="button" aria-label="Próxima página" className="pcm-small-button min-h-8 px-2" disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}><ChevronRight size={15} /></button>
        </div>
      </footer>
    </>}
  </section>;
}

type NfAssetLinkDialogProps = {
  conference: ConferenciaNf | null;
  loading: boolean;
  disabled: boolean;
  pendingId: number;
  onClose: () => void;
  onConfirm: (row: PendingRow, person: Profissional) => void;
};

export function NfAssetLinkDialog({ conference, loading, disabled, pendingId, onClose, onConfirm }: NfAssetLinkDialogProps) {
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState("");
  const pendingRows = conference ? uniquePendingSharePointEmployees(conference.pendentes, conference.vinculados) : [];
  const row = pendingRows.find((candidate) => candidate.id === pendingId);
  const candidates = conference?.candidatos ?? [];
  const selected = candidates.find((candidate) => chaveExecutante(candidate) === selectedKey);
  const options = row ? candidates.map((person) => ({ person, score: similarity(row.nome, person.nome) }))
    .filter(({ person }) => !query.trim() || matchQuery(searchable(person), query))
    .sort((left, right) => right.score - left.score || left.person.nome.localeCompare(right.person.nome, "pt-BR"))
    .slice(0, 12) : [];

  return <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/50 p-3" onMouseDown={(event) => {
    if (event.target === event.currentTarget && !disabled) onClose();
  }} onKeyDown={(event) => { if (event.key === "Escape" && !disabled) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="nf-link-title"
      className="flex max-h-[min(90vh,720px)] w-full max-w-xl flex-col overflow-hidden rounded-md border border-border bg-surface-elevated text-foreground shadow-2xl">
      <header className="flex items-start justify-between gap-3 border-b border-border p-4">
        <div><p className="text-[10px] font-semibold uppercase text-primary">Conferência de ativos NF</p><h2 id="nf-link-title" className="mt-1 text-lg font-semibold">Associar funcionário ao BMA</h2></div>
        <button type="button" aria-label="Fechar associação" disabled={disabled} onClick={onClose} className="grid size-8 shrink-0 place-items-center rounded border border-border text-muted-foreground hover:bg-muted disabled:opacity-40"><X size={15} /></button>
      </header>
      {!row ? <p role="status" className="p-5 text-sm text-muted-foreground">{loading ? "Carregando conferência..." : "Esta pessoa já não está pendente de vínculo."}</p> : <>
        <div className="border-b border-border bg-surface-sunken px-4 py-3">
          <strong className="block text-sm">{row.nome}</strong><p className="mt-1 text-xs text-muted-foreground">{row.motivo || "Pessoa da lista NF sem vínculo confirmado no BMA."}</p>
        </div>
        {!conference?.verificada && <p role="status" className="border-b border-warning/20 bg-warning/5 px-4 py-3 text-xs text-warning">Atualize a mão de obra para verificar os ativos antes de confirmar o vínculo.</p>}
        <div className="border-b border-border p-4">
          <label htmlFor="nf-link-search" className="mb-1 block text-xs font-medium">Buscar candidato no BMA</label>
          <div className="flex h-10 items-center gap-2 rounded border border-input bg-surface px-3 text-muted-foreground focus-within:ring-2 focus-within:ring-ring"><Search size={15} /><input id="nf-link-search" autoFocus type="search" value={query} onChange={(event) => { setQuery(event.target.value); setSelectedKey(""); }} placeholder="Nome, matrícula, setor ou local..." className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" /></div>
          <span className="mt-2 block text-[10px] text-muted-foreground">{options.length} candidato(s) exibido(s) · selecione a identidade correta</span>
        </div>
        <ul role="listbox" aria-label="Candidatos ativos do BMA" className="min-h-24 flex-1 divide-y divide-border overflow-y-auto">
          {loading ? <li className="p-4 text-sm text-muted-foreground">Carregando candidatos...</li> : options.map(({ person, score }) => {
            const key = chaveExecutante(person);
            const isSelected = key === selectedKey;
            return <li key={key} role="option" aria-selected={isSelected}>
              <button type="button" disabled={disabled || !conference?.verificada} onClick={() => setSelectedKey(key)} className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-muted ${isSelected ? "bg-primary/5" : ""}`}>
                <span className="min-w-0"><strong className="block break-words text-sm">{person.nome}</strong><span className="mt-0.5 block text-[11px] text-muted-foreground">Matrícula {person.matricula} · {person.setor} · {person.local_trabalho}</span></span>
                <span className="shrink-0 rounded px-1.5 py-1 text-[10px] font-semibold text-muted-foreground">{score}% nome</span>
              </button>
            </li>;
          })}
          {!loading && !options.length && <li className="p-5 text-center text-sm text-muted-foreground">Nenhum candidato corresponde à busca.</li>}
        </ul>
        {selected && <p className="border-t border-warning/20 bg-warning/5 px-4 py-2 text-[11px] text-warning">Selecionado: {selected.nome}, matrícula {selected.matricula}. Similaridade é apenas uma sugestão; confirme a identidade antes de associar.</p>}
        <footer className="flex items-center justify-between gap-3 border-t border-border p-4">
          <button type="button" disabled={disabled} onClick={onClose} className="pcm-small-button min-h-9">Cancelar</button>
          <button type="button" disabled={disabled || !conference?.verificada || !row || !selected} onClick={() => { if (row && selected) onConfirm(row, selected); }} className="pcm-primary-button min-h-9"><Link2 size={14} />Associar ao BMA</button>
        </footer>
      </>}
    </section>
  </div>;
}
